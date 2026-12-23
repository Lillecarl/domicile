//! A running recording pipeline.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use gstreamer as gst;
use gstreamer::prelude::*;

use crate::pipeline::{Encoder, FRAMES, MICROPHONE, SOUND};
use crate::stamps::Stamps;
use crate::timeline::Timeline;

/// How long a pipeline may take to start, or to finish its file.
const WITHIN: Duration = Duration::from_secs(10);

/// A recording that is running or paused. Dropping it without
/// [`Recording::stop`] leaves the file unfinished.
pub struct Recording {
    pipeline: gst::Element,
    timeline: Arc<Mutex<Timeline>>,
    held: Held,
}

/// The last video frame left out while paused, which shows from the resume.
type Held = Arc<Mutex<Option<gst::Buffer>>>;

/// Why a recording failed.
#[derive(Debug, thiserror::Error)]
pub enum Failed {
    #[error("GStreamer could not start: {0}")]
    Init(gst::glib::Error),
    #[error("the pipeline is not valid: {0}")]
    Pipeline(gst::glib::Error),
    #[error("the pipeline could not change state: {0}")]
    State(#[from] gst::StateChangeError),
    #[error("{element} failed: {message}")]
    Element { element: String, message: String },
    #[error("the pipeline did not {doing} within {WITHIN:?}")]
    TimedOut { doing: &'static str },
}

impl Recording {
    /// Runs the pipeline `description` until it plays, on the clock it
    /// picks.
    pub fn start(description: &str) -> Result<Recording, Failed> {
        gst::init().map_err(Failed::Init)?;
        Recording::launched(gst::parse::launch(description).map_err(Failed::Pipeline)?)
    }

    /// [`Recording::start`] on `clock`.
    pub fn start_on(description: &str, clock: &gst::Clock) -> Result<Recording, Failed> {
        gst::init().map_err(Failed::Init)?;
        let pipeline = gst::parse::launch(description).map_err(Failed::Pipeline)?;
        pipeline
            .downcast_ref::<gst::Pipeline>()
            .expect("a launched description is a pipeline")
            .use_clock(Some(clock));
        Recording::launched(pipeline)
    }

    fn launched(pipeline: gst::Element) -> Result<Recording, Failed> {
        let timeline = Arc::new(Mutex::new(Timeline::default()));
        let held = Held::default();
        place_frames(&pipeline, Arc::clone(&timeline), Arc::clone(&held));
        place_sound(&pipeline, SOUND, Arc::clone(&timeline));
        place_sound(&pipeline, MICROPHONE, Arc::clone(&timeline));
        let recording = Recording {
            pipeline,
            timeline,
            held,
        };
        // On a thread of its own: a source can hold its start forever, as a
        // PipeWire stream does until the session manager links it. Its
        // state change then holds the pipeline's state lock, so a timed-out
        // start leaves the pipeline as it is, for the process to exit.
        let playing = recording.pipeline.clone();
        let (changed, change) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = changed.send(playing.set_state(gst::State::Playing));
        });
        let deadline = std::time::Instant::now() + WITHIN;
        // An error an element posted while the start was held says why
        // better than the time out.
        change.recv_timeout(WITHIN).map_err(|_| {
            recording
                .failure()
                .unwrap_or(Failed::TimedOut { doing: "start" })
        })??;
        recording.until_by(deadline, "start", |message| match message.view() {
            gst::MessageView::StateChanged(changed) => {
                message.src() == Some(recording.pipeline.upcast_ref())
                    && changed.current() == gst::State::Playing
            }
            _ => false,
        })?;
        Ok(recording)
    }

    /// Leaves the frames and sound from now on out of the file. See
    /// [`crate::timeline`].
    pub fn pause(&self) {
        self.timeline().pause(self.running_time());
    }

    /// Records frames and sound again, right after those before the pause.
    ///
    /// The last frame left out goes in first: a cast sends no other until its
    /// source changes.
    #[expect(
        clippy::print_stderr,
        reason = "domicile-recorder has no log levels; the pipeline refused a frame"
    )]
    pub fn resume(&self) {
        let frames = element(&self.pipeline, FRAMES);
        // Keeps the source's next frame behind the one held.
        let sink = frames.static_pad("sink").expect("an identity has a sink");
        let _source_waits = sink.stream_lock();
        self.timeline().resume(self.running_time());
        let held = self
            .held
            .lock()
            .expect("a probe does not panic holding the frame")
            .take();
        if let Some(frame) = held {
            if let Err(why) = src(&frames).push(frame) {
                eprintln!("domicile-recorder: the frame at the resume was not recorded: {why}");
            }
        }
    }

    fn timeline(&self) -> std::sync::MutexGuard<'_, Timeline> {
        self.timeline
            .lock()
            .expect("a probe does not panic holding the timeline")
    }

    fn running_time(&self) -> u64 {
        self.pipeline
            .current_running_time()
            .expect("a playing pipeline has a running time")
            .nseconds()
    }

    /// The error the pipeline posted since it was last asked, if any: a
    /// source that went away, a full disk.
    pub fn failure(&self) -> Option<Failed> {
        let bus = self.pipeline.bus().expect("a pipeline has a bus");
        bus.pop_filtered(&[gst::MessageType::Error])
            .map(|message| failed(&message))
    }

    /// Finishes the file and stops the pipeline.
    pub fn stop(self) -> Result<(), Failed> {
        self.pipeline.send_event(gst::event::Eos::new());
        let ended = self.until("finish its file", |message| {
            matches!(message.view(), gst::MessageView::Eos(_))
        });
        self.pipeline.set_state(gst::State::Null)?;
        ended
    }

    /// Waits for the bus message `wanted` for `doing`, failing on the first
    /// error the pipeline posts.
    fn until(
        &self,
        doing: &'static str,
        wanted: impl Fn(&gst::Message) -> bool,
    ) -> Result<(), Failed> {
        self.until_by(std::time::Instant::now() + WITHIN, doing, wanted)
    }

    /// [`Recording::until`], by `deadline`.
    fn until_by(
        &self,
        deadline: std::time::Instant,
        doing: &'static str,
        wanted: impl Fn(&gst::Message) -> bool,
    ) -> Result<(), Failed> {
        let bus = self.pipeline.bus().expect("a pipeline has a bus");
        loop {
            let left = deadline.saturating_duration_since(std::time::Instant::now());
            let Some(message) = bus.timed_pop(gst::ClockTime::from_nseconds(
                u64::try_from(left.as_nanos()).unwrap_or(u64::MAX),
            )) else {
                self.pipeline.set_state(gst::State::Null)?;
                return Err(Failed::TimedOut { doing });
            };
            if let gst::MessageView::Error(_) = message.view() {
                self.pipeline.set_state(gst::State::Null)?;
                return Err(failed(&message));
            }
            if wanted(&message) {
                return Ok(());
            }
        }
    }
}

/// Places each video frame on `timeline` on the way out of [`FRAMES`], and
/// moves its timestamp after the last one's. See [`crate::stamps`]. The last
/// one left out while paused is `held`.
#[expect(
    clippy::print_stderr,
    reason = "domicile-recorder has no log levels; a frame out of order is a pipeline error"
)]
fn place_frames(pipeline: &gst::Element, timeline: Arc<Mutex<Timeline>>, held: Held) {
    let stamps = Mutex::new(Stamps::default());
    on_each_buffer(pipeline, FRAMES, move |buffer| {
        // An unstamped frame takes its place by the muxer's rules.
        let Some(pts) = buffer.pts() else {
            return gst::PadProbeReturn::Ok;
        };
        let placed = timeline
            .lock()
            .expect("a probe does not panic holding the timeline")
            .place_picture(pts.nseconds());
        let Some(placed) = placed else {
            *held
                .lock()
                .expect("resuming does not panic holding the frame") = Some(buffer.clone());
            return gst::PadProbeReturn::Drop;
        };
        let next = stamps
            .lock()
            .expect("a probe does not panic holding the stamps")
            .next(placed);
        if next != placed {
            eprintln!(
                "domicile-recorder: a frame was stamped {pts}, no later than the last; moved to {next} ns"
            );
        }
        if next != pts.nseconds() {
            restamp(buffer, next);
        }
        gst::PadProbeReturn::Ok
    });
}

/// Places the sound that leaves the element `name`, when there is one, on
/// `timeline`: [`SOUND`], or [`MICROPHONE`] on its own track.
fn place_sound(pipeline: &gst::Element, name: &str, timeline: Arc<Mutex<Timeline>>) {
    if pipeline
        .downcast_ref::<gst::Bin>()
        .expect("a pipeline is a bin")
        .by_name(name)
        .is_none()
    {
        return;
    }
    on_each_buffer(pipeline, name, move |buffer| {
        let Some(pts) = buffer.pts() else {
            return gst::PadProbeReturn::Ok;
        };
        match place(&timeline, pts) {
            None => gst::PadProbeReturn::Drop,
            Some(placed) => {
                if placed != pts.nseconds() {
                    restamp(buffer, placed);
                }
                gst::PadProbeReturn::Ok
            }
        }
    });
}

/// Where `pts` goes on `timeline`.
fn place(timeline: &Mutex<Timeline>, pts: gst::ClockTime) -> Option<u64> {
    timeline
        .lock()
        .expect("a probe does not panic holding the timeline")
        .place(pts.nseconds())
}

/// Runs `each` on each buffer that leaves the element `name`.
fn on_each_buffer(
    pipeline: &gst::Element,
    name: &str,
    each: impl Fn(&mut gst::Buffer) -> gst::PadProbeReturn + Send + Sync + 'static,
) {
    src(&element(pipeline, name)).add_probe(gst::PadProbeType::BUFFER, move |_, info| {
        let Some(gst::PadProbeData::Buffer(buffer)) = info.data.as_mut() else {
            unreachable!("a buffer probe sees buffers");
        };
        each(buffer)
    });
}

/// The element `name` of `pipeline`.
fn element(pipeline: &gst::Element, name: &str) -> gst::Element {
    pipeline
        .downcast_ref::<gst::Bin>()
        .and_then(|bin| bin.by_name(name))
        .unwrap_or_else(|| panic!("the pipeline has its {name} element"))
}

/// The pad `identity`'s buffers leave by.
fn src(identity: &gst::Element) -> gst::Pad {
    identity
        .static_pad("src")
        .expect("an identity has a src pad")
}

/// Moves `buffer` to `at` nanoseconds.
fn restamp(buffer: &mut gst::Buffer, at: u64) {
    let buffer = buffer.make_mut();
    buffer.set_pts(gst::ClockTime::from_nseconds(at));
    buffer.set_dts(gst::ClockTime::from_nseconds(at));
}

/// The best encoder this machine has.
pub fn encoder() -> Result<Encoder, Failed> {
    gst::init().map_err(Failed::Init)?;
    Ok(Encoder::first(|element| {
        gst::ElementFactory::find(element).is_some()
    }))
}

/// The failure an error message names.
fn failed(message: &gst::Message) -> Failed {
    match message.view() {
        gst::MessageView::Error(error) => Failed::Element {
            element: message.src().map_or_else(
                || "the pipeline".to_string(),
                |src| src.path_string().to_string(),
            ),
            message: match error.debug() {
                Some(debug) => format!("{} ({debug})", error.error()),
                None => error.error().to_string(),
            },
        },
        _ => unreachable!("only error messages are read as failures"),
    }
}

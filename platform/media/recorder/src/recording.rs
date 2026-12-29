//! A running recording pipeline.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use gstreamer as gst;
use gstreamer::prelude::*;

use crate::pipeline::{Encoder, FRAMES, MICROPHONE, SIZE, SOUND};
use crate::stamps::Stamps;
use crate::timeline::Timeline;

/// How long a pipeline may take to start, or to finish its file.
const WITHIN: Duration = Duration::from_secs(10);

/// How often a pipeline finishing its file is checked for stopped sources.
const SOURCES_CHECKED: Duration = Duration::from_millis(100);

/// A recording that is running or paused. Dropping it without
/// [`Recording::stop`] leaves the file unfinished.
pub struct Recording {
    pipeline: gst::Element,
    timeline: Arc<Mutex<Timeline>>,
    held: Held,
}

/// The last video frame left out while paused, which shows from the resume, or
/// the last one recorded, which shows to the end.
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
    /// Runs the pipeline `description` until it plays, on the system's clock.
    /// PipeWire's sources offer clocks of their own, which stop with a stream
    /// that never runs, such as a microphone's.
    pub fn start(description: &str) -> Result<Recording, Failed> {
        gst::init().map_err(Failed::Init)?;
        Recording::start_on(description, &gst::SystemClock::obtain())
    }

    /// [`Recording::start`] on `clock`.
    pub fn start_on(description: &str, clock: &gst::Clock) -> Result<Recording, Failed> {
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
        let shown = Held::default();
        place_frames(
            &pipeline,
            Arc::clone(&timeline),
            Arc::clone(&held),
            Arc::clone(&shown),
        );
        show_to_the_end(&pipeline, Arc::clone(&timeline), shown);
        keep_the_first_size(&pipeline);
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

    /// The error the pipeline posted since it was last asked, if any.
    fn failure(&self) -> Option<Failed> {
        self.bus()
            .pop_filtered(&[gst::MessageType::Error])
            .map(|message| failed(&message))
    }

    /// Whether the recording is over by itself: its sources all ended, or
    /// something failed, such as a full disk. A source that fails only ends;
    /// see [`over`].
    pub fn over(&self) -> Option<Result<(), Failed>> {
        let bus = self.bus();
        // The message that ends it stays for `stop` to find.
        while let Some(message) = bus.peek() {
            if let Some(over) = over(&message) {
                return Some(over);
            }
            bus.pop();
        }
        None
    }

    /// Finishes the file and stops the pipeline.
    pub fn stop(self) -> Result<(), Failed> {
        self.pipeline.send_event(gst::event::Eos::new());
        let deadline = std::time::Instant::now() + WITHIN;
        let ended = loop {
            self.end_stopped_sources();
            let now = std::time::Instant::now();
            match self.next_message(deadline.min(now + SOURCES_CHECKED)) {
                Some(message) => {
                    if let Some(over) = over(&message) {
                        break over;
                    }
                }
                None if now < deadline => {}
                None => {
                    break Err(Failed::TimedOut {
                        doing: "finish its file",
                    })
                }
            }
        };
        self.pipeline.set_state(gst::State::Null)?;
        ended
    }

    /// Ends each source whose thread has stopped. `pipewiresrc` stops without
    /// an end of stream when PipeWire itself goes.
    fn end_stopped_sources(&self) {
        let sources = self
            .pipeline
            .downcast_ref::<gst::Bin>()
            .expect("a pipeline is a bin")
            .iterate_sources();
        for source in sources {
            let source = source.expect("nothing changes the pipeline");
            let stopped = |pad: &gst::Pad| pad.task_state() != gst::TaskState::Started;
            if source.src_pads().iter().all(stopped) {
                end(&source);
            }
        }
    }

    fn bus(&self) -> gst::Bus {
        self.pipeline.bus().expect("a pipeline has a bus")
    }

    /// The next message on the bus, waited for until `deadline`.
    fn next_message(&self, deadline: std::time::Instant) -> Option<gst::Message> {
        let left = deadline.saturating_duration_since(std::time::Instant::now());
        self.bus().timed_pop(gst::ClockTime::from_nseconds(
            u64::try_from(left.as_nanos()).unwrap_or(u64::MAX),
        ))
    }

    /// Waits for the bus message `wanted` for `doing` until `deadline`,
    /// failing on the first error the pipeline posts.
    fn until_by(
        &self,
        deadline: std::time::Instant,
        doing: &'static str,
        wanted: impl Fn(&gst::Message) -> bool,
    ) -> Result<(), Failed> {
        loop {
            let Some(message) = self.next_message(deadline) else {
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
/// one left out while paused is `held`, and the last one recorded `shown`.
#[expect(
    clippy::print_stderr,
    reason = "domicile-recorder has no log levels; a frame out of order is a pipeline error"
)]
fn place_frames(pipeline: &gst::Element, timeline: Arc<Mutex<Timeline>>, held: Held, shown: Held) {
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
        *shown
            .lock()
            .expect("a probe does not panic holding the frame") = Some(buffer.clone());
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

/// How long the picture may be still at the end of a recording before its last
/// frame is recorded again there.
const STILL: Duration = Duration::from_millis(100);

/// Records the last frame again at the end of the stream. A cast sends a frame
/// only when its source changes, and a file without sound ends at its last
/// frame, so a recording of something still would end when it last changed.
#[expect(
    clippy::print_stderr,
    reason = "domicile-recorder has no log levels; the pipeline refused a frame"
)]
fn show_to_the_end(pipeline: &gst::Element, timeline: Arc<Mutex<Timeline>>, shown: Held) {
    let frames = element(pipeline, FRAMES);
    let src = src(&frames);
    let pipeline = pipeline.downgrade();
    let sink = frames.static_pad("sink").expect("an identity has a sink");
    sink.add_probe(gst::PadProbeType::EVENT_DOWNSTREAM, move |_, info| {
        let Some(gst::PadProbeData::Event(event)) = &info.data else {
            unreachable!("an event probe sees events");
        };
        if event.type_() == gst::EventType::Eos {
            let last = shown
                .lock()
                .expect("a probe does not panic holding the frame")
                .take();
            let now = pipeline
                .upgrade()
                .and_then(|pipeline| pipeline.current_running_time());
            if let (Some(mut frame), Some(now)) = (last, now) {
                let end = timeline
                    .lock()
                    .expect("a probe does not panic holding the timeline")
                    .last(now.nseconds());
                let at = frame.pts().expect("a frame placed is stamped").nseconds();
                if u128::from(end.saturating_sub(at)) > STILL.as_nanos() {
                    restamp(&mut frame, end);
                    if let Err(why) = src.push(frame) {
                        eprintln!("domicile-recorder: the last frame was not recorded: {why}");
                    }
                }
            }
        }
        gst::PadProbeReturn::Ok
    });
}

/// Holds the video to the first frame's size and colors, which WebM cannot
/// change: later frames are scaled into it, with black at their sides when
/// their shape differs.
fn keep_the_first_size(pipeline: &gst::Element) {
    let Some(size) = find(pipeline, SIZE) else {
        return;
    };
    let filter = size.downgrade();
    src(&size).add_probe(gst::PadProbeType::EVENT_DOWNSTREAM, move |_, info| {
        let Some(gst::PadProbeData::Event(event)) = &info.data else {
            unreachable!("an event probe sees events");
        };
        let gst::EventView::Caps(first) = event.view() else {
            return gst::PadProbeReturn::Ok;
        };
        let filter = filter.upgrade().expect("its own pad runs this");
        let mut kept = filter.property::<gst::Caps>("caps");
        let first = first
            .caps()
            .structure(0)
            .expect("negotiated caps are fixed");
        let kept_format = kept
            .make_mut()
            .structure_mut(0)
            .expect("the filter names a format");
        // A stream that doesn't say has square pixels, as PipeWire's. Unheld, a
        // later frame would change their shape to fit instead of getting black
        // at its sides, and WebM cannot change that either.
        kept_format.set("pixel-aspect-ratio", gst::Fraction::new(1, 1));
        for field in KEPT {
            if let Ok(value) = first.value(field) {
                kept_format.set_value(field, value.clone());
            }
        }
        filter.set_property("caps", kept);
        gst::PadProbeReturn::Remove
    });
    // The new caps ask the source to negotiate again. PipeWire's would drop
    // its stream and connect anew.
    src(&element(pipeline, FRAMES)).add_probe(gst::PadProbeType::EVENT_UPSTREAM, |_, info| {
        match &info.data {
            Some(gst::PadProbeData::Event(event))
                if event.type_() == gst::EventType::Reconfigure =>
            {
                // Not `Drop`, for which the binding frees the event twice.
                gst::PadProbeReturn::Handled
            }
            _ => gst::PadProbeReturn::Ok,
        }
    });
}

/// What of its first frame's caps a video keeps.
const KEPT: [&str; 5] = [
    "width",
    "height",
    "pixel-aspect-ratio",
    "colorimetry",
    "chroma-site",
];

/// Places the sound that leaves the element `name`, when there is one, on
/// `timeline`: [`SOUND`], or [`MICROPHONE`] on its own track.
fn place_sound(pipeline: &gst::Element, name: &str, timeline: Arc<Mutex<Timeline>>) {
    if find(pipeline, name).is_none() {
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

/// The element `name` of `pipeline`, when there is one.
fn find(pipeline: &gst::Element, name: &str) -> Option<gst::Element> {
    pipeline
        .downcast_ref::<gst::Bin>()
        .expect("a pipeline is a bin")
        .by_name(name)
}

/// The element `name` of `pipeline`.
fn element(pipeline: &gst::Element, name: &str) -> gst::Element {
    find(pipeline, name).unwrap_or_else(|| panic!("the pipeline has its {name} element"))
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

/// How `message` ends a recording that runs, if it does.
///
/// A source that failed has ended, and the rest goes on without it: a window
/// that closes takes its PipeWire node, which WirePlumber 0.4 reports as an
/// error. `pipewiresrc` then sends nothing more, not always an end of stream,
/// so it is sent here. The muxer waits for each source's.
fn over(message: &gst::Message) -> Option<Result<(), Failed>> {
    match message.view() {
        gst::MessageView::Eos(_) => Some(Ok(())),
        gst::MessageView::Error(_) => match source(message) {
            Some(source) => {
                end(source);
                None
            }
            None => Some(Err(failed(message))),
        },
        _ => None,
    }
}

/// Sends on the end of the stream of `source`, which sends nothing more.
fn end(source: &gst::Element) {
    for pad in source.src_pads() {
        // Refused by one that ended already.
        pad.push_event(gst::event::Eos::new());
    }
}

/// The source `message` is from, if it is from one.
fn source(message: &gst::Message) -> Option<&gst::Element> {
    message
        .src()
        .and_then(|src| src.downcast_ref::<gst::Element>())
        .filter(|element| element.element_flags().contains(gst::ElementFlags::SOURCE))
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pipeline::{description, Sources};

    /// A recording of a test pattern into `file`.
    fn recording(file: &std::path::Path) -> Recording {
        let sources = Sources {
            video: "videotestsrc is-live=true ! video/x-raw,width=64,height=48".into(),
            sound: None,
            microphone: None,
        };
        Recording::start(&description(&sources, Encoder::Cpu, file)).expect("it starts")
    }

    /// The first of `elements`.
    fn first(mut elements: gst::Iterator<gst::Element>) -> gst::Element {
        elements
            .next()
            .expect("nothing changes the pipeline")
            .expect("it has one")
    }

    /// How `recording` is over, once it is.
    fn until_over(recording: &Recording) -> Result<(), Failed> {
        let by = std::time::Instant::now() + WITHIN;
        loop {
            match recording.over() {
                Some(over) => return over,
                None => assert!(std::time::Instant::now() < by, "it never ended"),
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    fn fails(element: &gst::Element) {
        gst::element_error!(element, gst::ResourceError::Failed, ["target not found"]);
    }

    fn bin(recording: &Recording) -> &gst::Bin {
        recording.pipeline.downcast_ref().expect("it is a bin")
    }

    /// WirePlumber 0.4 fails a stream whose node goes, however it is told to
    /// linger, and a window that closes takes its node.
    #[test]
    fn a_source_that_fails_leaves_a_finished_file() {
        let directory = tempfile::tempdir().expect("a directory");
        let file = directory.path().join("a.webm");
        let recording = recording(&file);

        // Its thread waits, as `pipewiresrc`'s does.
        let source = first(bin(&recording).iterate_sources());
        let pad = source.static_pad("src").expect("a source has a src pad");
        pad.pause_task().expect("it sends from a task");
        fails(&source);

        until_over(&recording).expect("it ended well");
        recording.stop().expect("the file is finished");
        assert!(std::fs::metadata(&file).expect("it is there").len() > 0);
    }

    /// The pipeline says so once, and stopping waits to hear it.
    #[test]
    fn a_recording_whose_sources_ended_is_over_and_stops() {
        let directory = tempfile::tempdir().expect("a directory");
        let recording = recording(&directory.path().join("a.webm"));

        first(bin(&recording).iterate_sources()).send_event(gst::event::Eos::new());

        until_over(&recording).expect("it ended well");
        recording.stop().expect("the file is finished");
    }

    #[test]
    fn a_file_that_fails_is_a_failure() {
        let directory = tempfile::tempdir().expect("a directory");
        let recording = recording(&directory.path().join("a.webm"));

        fails(&first(bin(&recording).iterate_sinks()));

        assert!(matches!(
            recording.over(),
            Some(Err(Failed::Element { .. }))
        ));
        assert!(matches!(recording.stop(), Err(Failed::Element { .. })));
    }
}

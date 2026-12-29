//! Recordings of test sources on a test clock that each test moves on
//! itself: the file is finished, and leaves out the time paused.
//!
//! Each source is a test pattern held to the clock by a `clocksync`, as a
//! capture is held to the screen's rate, and ends after a set number of
//! frames. A source has sent everything before a time once its `clocksync`
//! waits for that time or later. The sources wait at frame times, a frame's
//! sound each; the muxer waits too, between them, for the encoders' latency,
//! and a mixer for its own.

use std::cell::Cell;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, LazyLock, Mutex};

use domicile_recorder::pipeline::{description, Encoder, Microphone, Sources};
use domicile_recorder::recording::Recording;
use gstreamer as gst;
use gstreamer::glib;
use gstreamer::prelude::*;
use gstreamer::subclass::prelude::*;
use gstreamer_check as gst_check;

/// The test sources' frame rate.
const FPS: u64 = 30;

/// How many of the test sources' frames a still window shows each of its own
/// for.
const STILL: u64 = 15;

/// Whether a [`Lost`] was asked for its clock.
static ASKED: AtomicBool = AtomicBool::new(false);

glib::wrapper! {
    /// A source as `pipewiresrc` is once PipeWire has gone. It offers a clock
    /// and sends nothing. Told to end, its thread stops a moment later without
    /// an end of stream.
    struct Lost(ObjectSubclass<LostClass>) @extends gst::Element, gst::Object;
}

impl Lost {
    /// Makes `lost` an element a description can name.
    fn register() {
        gst::init().expect("GStreamer starts");
        gst::Element::register(None, "lost", gst::Rank::NONE, Lost::static_type())
            .expect("the element registers");
    }
}

/// [`Lost`]'s own part: what tells its thread to end.
#[derive(Default)]
struct LostClass(Mutex<Option<mpsc::Sender<()>>>);

#[glib::object_subclass]
impl ObjectSubclass for LostClass {
    const NAME: &'static str = "Lost";
    type Type = Lost;
    type ParentType = gst::Element;
}

impl ObjectImpl for LostClass {
    fn constructed(&self) {
        self.parent_constructed();
        let lost = self.obj();
        lost.set_element_flags(gst::ElementFlags::PROVIDE_CLOCK | gst::ElementFlags::SOURCE);
        lost.add_pad(
            &gst::Pad::builder(gst::PadDirection::Src)
                .name("src")
                .build(),
        )
        .expect("it has no pad yet");
    }
}

impl GstObjectImpl for LostClass {}

impl ElementImpl for LostClass {
    fn metadata() -> Option<&'static gst::subclass::ElementMetadata> {
        static METADATA: LazyLock<gst::subclass::ElementMetadata> = LazyLock::new(|| {
            gst::subclass::ElementMetadata::new("Lost", "Source", "Sends nothing", "Tests")
        });
        Some(&METADATA)
    }

    fn change_state(
        &self,
        change: gst::StateChange,
    ) -> Result<gst::StateChangeSuccess, gst::StateChangeError> {
        let changed = self.parent_change_state(change)?;
        let pad = self.obj().static_pad("src").expect("it has a pad");
        match change {
            gst::StateChange::ReadyToPaused => {
                let (tell, told) = mpsc::channel();
                *self.0.lock().expect("nothing panics holding it") = Some(tell);
                pad.push_event(gst::event::StreamStart::new("lost"));
                pad.push_event(gst::event::Segment::new(&gst::FormattedSegment::<
                    gst::ClockTime,
                >::new()));
                let sender = pad.clone();
                pad.start_task(move || {
                    // Told to end, or stopped.
                    let _ = told.recv();
                    std::thread::sleep(std::time::Duration::from_millis(50));
                    let _ = sender.pause_task();
                })
                .expect("its thread starts");
            }
            gst::StateChange::PausedToReady => {
                self.0.lock().expect("nothing panics holding it").take();
                pad.stop_task().expect("its thread stops");
            }
            _ => {}
        }
        Ok(changed)
    }

    fn send_event(&self, _event: gst::Event) -> bool {
        if let Some(tell) = &*self.0.lock().expect("nothing panics holding it") {
            tell.send(()).expect("its thread runs until told");
        }
        true
    }

    fn provide_clock(&self) -> Option<gst::Clock> {
        ASKED.store(true, Ordering::SeqCst);
        Some(gst::SystemClock::obtain())
    }
}

/// A recording of a test pattern beside a [`Lost`].
const BESIDE_A_LOST_ONE: &str = "videotestsrc is-live=true ! identity name=frames ! fakesink \
                                 lost ! fakesink async=false";

/// A test recording's sources, `frames` frames long, and how many of them
/// wait on its clock. `microphone` is whether there is one on its own track.
fn test_sources(sound: bool, microphone: Option<bool>, frames: u64) -> (Sources, usize) {
    let sound_source = |wave: &str| {
        format!(
            "audiotestsrc wave={wave} num-buffers={frames} samplesperbuffer={} ! \
             audio/x-raw,rate=44100 ! clocksync",
            44100 / FPS
        )
    };
    let sources = Sources {
        video: format!(
            "videotestsrc num-buffers={frames} ! \
             video/x-raw,width=64,height=48,framerate={FPS}/1 ! clocksync"
        ),
        // A frame's sound each.
        sound: sound.then(|| sound_source("sine")),
        microphone: microphone.map(|own_track| Microphone {
            source: sound_source("pink-noise"),
            own_track,
        }),
    };
    (
        sources,
        1 + usize::from(sound) + usize::from(microphone.is_some()),
    )
}

/// A recording of the test sources into `file`, on a test clock.
struct Test {
    recording: Recording,
    clock: gst_check::TestClock,
    sources: usize,
    /// How many times the sources wait on the clock: once a frame each.
    waits: u64,
    /// How many of the sources' waits the clock has released.
    released: Cell<u64>,
    /// When the sources wait for their last frame.
    last: gst::ClockTime,
    /// How many sources have been released from their last wait, and so
    /// have ended.
    ended: Cell<usize>,
}

impl Test {
    fn started(file: &Path, sound: bool, frames: u64) -> Test {
        Test::with_microphone(file, sound, None, frames)
    }

    /// [`Test::started`], with a microphone on its own track or not.
    fn with_microphone(file: &Path, sound: bool, microphone: Option<bool>, frames: u64) -> Test {
        gst::init().expect("GStreamer starts");
        let clock = gst_check::TestClock::new();
        let (sources, count) = test_sources(sound, microphone, frames);
        let recording = Recording::start_on(
            &description(&sources, Encoder::Cpu, file),
            clock.upcast_ref(),
        )
        .expect("the recording starts");
        Test {
            recording,
            clock,
            sources: count,
            waits: frames * count as u64,
            released: Cell::new(0),
            last: frame_time(frames - 1),
            ended: Cell::new(0),
        }
    }

    /// A recording without sound of a still window: `frames` frames, a new
    /// one every [`STILL`] of the test sources' frames.
    fn of_a_still_window(file: &Path, frames: u64) -> Test {
        gst::init().expect("GStreamer starts");
        let clock = gst_check::TestClock::new();
        let sources = Sources {
            video: format!(
                "videotestsrc num-buffers={frames} ! \
                 video/x-raw,width=64,height=48,framerate={}/1 ! clocksync",
                FPS / STILL
            ),
            sound: None,
            microphone: None,
        };
        let recording = Recording::start_on(
            &description(&sources, Encoder::Cpu, file),
            clock.upcast_ref(),
        )
        .expect("the recording starts");
        Test {
            recording,
            clock,
            sources: 1,
            waits: frames,
            released: Cell::new(0),
            last: frame_time((frames - 1) * STILL),
            ended: Cell::new(0),
        }
    }

    /// A recording without sound of a window that changes size, colors and
    /// all, a second in, and goes on for another.
    fn of_a_window_that_changes_size(file: &Path) -> Test {
        gst::init().expect("GStreamer starts");
        let clock = gst_check::TestClock::new();
        let part = |size: &str, from: gst::ClockTime| {
            format!(
                "videotestsrc num-buffers={FPS} timestamp-offset={} ! \
                 video/x-raw,format=BGRx,{size},framerate={FPS}/1 ! \
                 capssetter replace=true \
                 caps=\"video/x-raw,format=BGRx,{size},framerate={FPS}/1\" ! concat.",
                from.nseconds()
            )
        };
        let sources = Sources {
            // GStreamer takes the taller sizes to be in another color space
            // than the last. PipeWire's caps don't give the shape of a pixel.
            video: format!(
                "{} {} {} concat name=concat adjust-base=false ! clocksync",
                part("width=926,height=605", gst::ClockTime::ZERO),
                part("width=1024,height=702", gst::ClockTime::SECOND),
                part("width=128,height=48", 2 * gst::ClockTime::SECOND),
            ),
            sound: None,
            microphone: None,
        };
        let recording = Recording::start_on(
            &description(&sources, Encoder::Cpu, file),
            clock.upcast_ref(),
        )
        .expect("the recording starts");
        Test {
            recording,
            clock,
            sources: 1,
            waits: 3 * FPS,
            released: Cell::new(0),
            last: frame_time(3 * FPS - 1),
            ended: Cell::new(0),
        }
    }

    /// Moves the clock on by `frames` frames' time, once every source has
    /// sent what it captured before then.
    fn pass(&self, frames: u64) -> gst::ClockTime {
        let until = self.clock.time() + frame() * frames;
        loop {
            let (next, sources) = self.next_wait();
            if sources.iter().all(|time| *time >= until) {
                self.clock.set_time(until);
                return until;
            }
            self.release(&next);
        }
    }

    /// The earliest wait on the clock, once every source still running
    /// waits, and when each of those sources waits. Until then a source is
    /// still sending what it captured before its next wait: releasing a
    /// mixer's or muxer's wait sooner times it out with that still on its
    /// way, and it fills the gap with silence of its own.
    fn next_wait(&self) -> (gst::ClockId, Vec<gst::ClockTime>) {
        let running = self.sources - self.ended.get();
        let mut expected = running.max(1);
        loop {
            let waiting = self.waiting(expected);
            let sources: Vec<_> = waiting
                .iter()
                .map(gst::ClockId::time)
                .filter(|time| is_frame_time(*time))
                .collect();
            if sources.len() >= running {
                let next = waiting
                    .into_iter()
                    .min_by_key(gst::ClockId::time)
                    .expect("one wait at least");
                return (next, sources);
            }
            // A source is still on its way to its next wait.
            expected = waiting.len() + 1;
        }
    }

    /// The waits on the clock, once there are at least `count`.
    fn waiting(&self, count: usize) -> Vec<gst::ClockId> {
        let (_, waiting) = self
            .clock
            .timed_wait_for_multiple_pending_ids(count as u32, 10_000);
        assert!(
            waiting.len() >= count,
            "the sources still send frames and sound: {} of {count} waits",
            waiting.len()
        );
        waiting
    }

    /// Releases `wait`, moving the clock on to it. The muxer withdraws a
    /// wait of its own once what it waited for arrives.
    fn release(&self, wait: &gst::ClockId) {
        if wait.time() > self.clock.time() {
            self.clock.set_time(wait.time());
        }
        // Not `process_id`: its binding passes an id the call takes.
        let released = self.clock.process_id_list(&[wait]) == 1;
        if is_frame_time(wait.time()) {
            assert!(released, "a source's wait stays until it is released");
            self.released.set(self.released.get() + 1);
            if wait.time() == self.last {
                self.ended.set(self.ended.get() + 1);
            }
        }
    }

    /// Lets the sources run to their end, and stops the recording.
    fn stop(self) {
        while self.released.get() < self.waits {
            let (next, _) = self.next_wait();
            self.release(&next);
        }
        self.recording.stop().expect("the recording finishes");
    }
}

fn frame() -> gst::ClockTime {
    gst::ClockTime::SECOND / FPS
}

/// When the sources wait for frame `index`.
fn frame_time(index: u64) -> gst::ClockTime {
    gst::ClockTime::SECOND
        .mul_div_floor(index, FPS)
        .expect("a test's frames fit the clock")
}

/// Whether a wait at `time` is a source's: a frame's time.
fn is_frame_time(time: gst::ClockTime) -> bool {
    let frames = time.nseconds() * FPS / gst::ClockTime::SECOND.nseconds();
    [frames, frames + 1]
        .into_iter()
        .any(|frames| gst::ClockTime::SECOND.mul_div_floor(frames, FPS) == Some(time))
}

/// The video frames' timestamps in the finished WebM at `file`, read back
/// the way a player reads it.
fn frames_in(file: &Path) -> Vec<gst::ClockTime> {
    let pipeline = gst::parse::launch(&format!(
        "filesrc location={} ! matroskademux name=demux \
         demux.video_0 ! fakesink name=video sync=false",
        file.display()
    ))
    .expect("the read-back pipeline parses")
    .downcast::<gst::Pipeline>()
    .expect("a launched description is a pipeline");
    let frames = Arc::new(Mutex::new(Vec::new()));
    pipeline
        .by_name("video")
        .and_then(|sink| sink.static_pad("sink"))
        .expect("the video sink has a sink pad")
        .add_probe(gst::PadProbeType::BUFFER, {
            let frames = Arc::clone(&frames);
            move |_, info| {
                let Some(gst::PadProbeData::Buffer(buffer)) = &info.data else {
                    unreachable!("a buffer probe sees buffers");
                };
                frames
                    .lock()
                    .unwrap()
                    .push(buffer.pts().expect("a recorded frame is stamped"));
                gst::PadProbeReturn::Ok
            }
        });
    pipeline
        .set_state(gst::State::Paused)
        .expect("the file starts to play");
    let (changed, _, _) = pipeline.state(gst::ClockTime::from_seconds(5));
    changed.expect("the file prerolls");
    pipeline
        .query_duration::<gst::ClockTime>()
        .expect("a finished WebM knows its length");
    pipeline
        .set_state(gst::State::Playing)
        .expect("the file plays");
    let bus = pipeline.bus().expect("a pipeline has a bus");
    let ended = bus
        .timed_pop_filtered(
            gst::ClockTime::from_seconds(10),
            &[gst::MessageType::Eos, gst::MessageType::Error],
        )
        .expect("the file plays to its end");
    assert!(
        matches!(ended.view(), gst::MessageView::Eos(_)),
        "the file plays without an error: {ended:?}"
    );
    pipeline
        .set_state(gst::State::Null)
        .expect("the file closes");
    let frames = frames.lock().unwrap().clone();
    frames
}

/// How long each of the `count` sound tracks of the finished WebM at `file`
/// is, read back the way a player reads it. A track more than `count` is
/// left unlinked, which fails the read. Each track has a queue: the demuxer
/// pushes them all from one thread, which a prerolling sink would block.
fn sound_tracks_in(file: &Path, count: usize) -> Vec<gst::ClockTime> {
    let tracks: String = (0..count)
        .map(|track| {
            format!(" demux.audio_{track} ! queue ! fakesink name=sound{track} sync=false")
        })
        .collect();
    let pipeline = gst::parse::launch(&format!(
        "filesrc location={} ! matroskademux name=demux \
         demux.video_0 ! queue ! fakesink sync=false{tracks}",
        file.display()
    ))
    .expect("the read-back pipeline parses")
    .downcast::<gst::Pipeline>()
    .expect("a launched description is a pipeline");
    let ends = Arc::new(Mutex::new(vec![gst::ClockTime::ZERO; count]));
    for track in 0..count {
        let ends = Arc::clone(&ends);
        pipeline
            .by_name(&format!("sound{track}"))
            .and_then(|sink| sink.static_pad("sink"))
            .expect("each sound sink has a sink pad")
            .add_probe(gst::PadProbeType::BUFFER, move |_, info| {
                let Some(gst::PadProbeData::Buffer(buffer)) = &info.data else {
                    unreachable!("a buffer probe sees buffers");
                };
                let end = buffer.pts().expect("recorded sound is stamped")
                    + buffer.duration().unwrap_or(gst::ClockTime::ZERO);
                let mut ends = ends.lock().unwrap();
                ends[track] = ends[track].max(end);
                gst::PadProbeReturn::Ok
            });
    }
    pipeline
        .set_state(gst::State::Playing)
        .expect("the file plays");
    let bus = pipeline.bus().expect("a pipeline has a bus");
    let ended = bus
        .timed_pop_filtered(
            gst::ClockTime::from_seconds(10),
            &[gst::MessageType::Eos, gst::MessageType::Error],
        )
        .expect("the file plays to its end");
    pipeline
        .set_state(gst::State::Null)
        .expect("the file closes");
    assert!(
        matches!(ended.view(), gst::MessageView::Eos(_)),
        "the file plays without an error: {ended:?}"
    );
    let ends = ends.lock().unwrap().clone();
    ends
}

/// Each of `tracks` is `length` long, give or take a frame's sound, which
/// an Opus packet's length rounds to.
fn assert_sound(tracks: &[gst::ClockTime], length: gst::ClockTime) {
    for track in tracks {
        assert!(
            track.nseconds().abs_diff(length.nseconds()) <= frame().nseconds(),
            "a sound track is {track} long, not {length}"
        );
    }
}

/// The finished WebM at `file` has `length` of frames, from its start and
/// without a gap, and the last frame left out before each of its `resumes`.
fn assert_recorded(file: &Path, length: gst::ClockTime, resumes: u64) {
    let frames = frames_in(file);
    let gaps: Vec<_> = frames
        .windows(2)
        // WebM keeps milliseconds: a frame is 33 or 34 ms on.
        .filter(|pair| pair[1] - pair[0] > frame() * 3 / 2)
        .collect();
    assert!(gaps.is_empty(), "the file has gaps: {gaps:?}");
    let expected = length.nseconds() / frame().nseconds() + resumes;
    assert_eq!(
        frames.len() as u64,
        expected,
        "{length} was recorded, and the file has {} frames",
        frames.len()
    );
    assert_eq!(
        frames.first(),
        Some(&gst::ClockTime::ZERO),
        "the file starts at its start"
    );
}

#[test]
fn a_resumed_recording_records_on_and_leaves_the_pause_out() {
    let dir = tempfile::tempdir().expect("a temporary directory");
    let file = dir.path().join("recording.webm");
    let test = Test::started(&file, true, 10 + 3 * FPS + 10);

    let paused_at = test.pass(10);
    test.recording.pause();
    test.pass(3 * FPS);
    test.recording.resume();
    test.stop();

    assert_recorded(&file, paused_at + frame() * 10, 1);
}

/// A cast sends a frame only when its window changes, so what changed while
/// paused shows from the resume, not from the window's next change.
#[test]
fn a_resumed_recording_shows_what_changed_while_it_was_paused() {
    let dir = tempfile::tempdir().expect("a temporary directory");
    let file = dir.path().join("recording.webm");
    let test = Test::of_a_still_window(&file, 5);

    let paused_at = test.pass(10);
    test.recording.pause();
    // The frames at 15 and 30 are left out.
    test.pass(25);
    test.recording.resume();
    test.stop();

    // The frame at 0, the last left out at the resume, then those at 45 and
    // 60, 25 earlier.
    let shown: Vec<_> = frames_in(&file)
        .into_iter()
        .map(gst::ClockTime::mseconds)
        .collect();
    assert_eq!(
        shown,
        [gst::ClockTime::ZERO, paused_at, frame() * 20, frame() * 35]
            .map(|at| (at + gst::ClockTime::from_useconds(500)).mseconds())
    );
}

#[test]
fn a_recording_stopped_while_paused_is_finished() {
    let dir = tempfile::tempdir().expect("a temporary directory");
    let file = dir.path().join("recording.webm");
    let test = Test::started(&file, true, 10 + FPS);

    let paused_at = test.pass(10);
    test.recording.pause();
    test.stop();

    assert_recorded(&file, paused_at, 0);
}

/// A cast of something still sends one frame, and no more until it draws.
#[test]
fn a_recording_of_something_still_is_as_long_as_it_ran() {
    gst::init().expect("GStreamer starts");
    let dir = tempfile::tempdir().expect("a temporary directory");
    let file = dir.path().join("recording.webm");
    let clock = gst_check::TestClock::new();
    let draws_again = 10 * gst::ClockTime::SECOND;
    let sources = Sources {
        video: "videotestsrc is-live=true ! video/x-raw,width=64,height=48,framerate=1/10"
            .to_string(),
        sound: None,
        microphone: None,
    };
    let recording = Recording::start_on(
        &description(&sources, Encoder::Cpu, &file),
        clock.upcast_ref(),
    )
    .expect("the recording starts");
    while clock.wait_for_next_pending_id().time() < draws_again {
        clock.crank();
    }
    clock.set_time(2 * gst::ClockTime::SECOND);

    recording.stop().expect("the recording finishes");

    assert_eq!(
        frames_in(&file),
        [gst::ClockTime::ZERO, 2 * gst::ClockTime::SECOND]
    );
}

/// WebM holds one size of video.
#[test]
fn a_window_that_changes_size_is_recorded_to_the_end() {
    let dir = tempfile::tempdir().expect("a temporary directory");
    let file = dir.path().join("recording.webm");
    let test = Test::of_a_window_that_changes_size(&file);

    test.stop();

    assert_recorded(&file, frame() * 3 * FPS, 0);
}

#[test]
fn a_recording_without_sound_is_video_alone() {
    let dir = tempfile::tempdir().expect("a temporary directory");
    let file = dir.path().join("recording.webm");
    let test = Test::started(&file, false, 10);

    test.stop();

    assert_recorded(&file, frame() * 10, 0);
}

#[test]
fn a_microphone_is_mixed_into_the_sound_and_leaves_the_pause_out() {
    let dir = tempfile::tempdir().expect("a temporary directory");
    let file = dir.path().join("recording.webm");
    let test = Test::with_microphone(&file, true, Some(false), 10 + FPS + 10);

    let paused_at = test.pass(10);
    test.recording.pause();
    test.pass(FPS);
    test.recording.resume();
    test.stop();

    assert_recorded(&file, paused_at + frame() * 10, 1);
    assert_sound(&sound_tracks_in(&file, 1), paused_at + frame() * 10);
}

#[test]
fn a_microphone_on_its_own_track_is_a_second_sound_track() {
    let dir = tempfile::tempdir().expect("a temporary directory");
    let file = dir.path().join("recording.webm");
    let test = Test::with_microphone(&file, true, Some(true), 10 + FPS + 10);

    let paused_at = test.pass(10);
    test.recording.pause();
    test.pass(FPS);
    test.recording.resume();
    test.stop();

    assert_recorded(&file, paused_at + frame() * 10, 1);
    assert_sound(&sound_tracks_in(&file, 2), paused_at + frame() * 10);
}

/// A stream that never runs would stop the recording with its clock.
#[test]
fn a_recording_runs_on_no_sources_clock() {
    Lost::register();

    let recording = Recording::start(BESIDE_A_LOST_ONE).expect("the recording starts");

    assert!(!ASKED.load(Ordering::SeqCst));
    recording.stop().expect("the recording stops");
}

/// The file has no length until every source has ended.
#[test]
fn a_recording_ends_when_a_source_stops_without_an_end() {
    Lost::register();
    let recording = Recording::start(BESIDE_A_LOST_ONE).expect("the recording starts");

    recording.stop().expect("the recording stops");
}

/// A source that never finishes starting, as a PipeWire stream no session
/// manager links (a microphone gone since it was picked), fails the start in
/// time rather than holding it forever.
#[test]
fn a_source_that_never_starts_fails_the_start_in_time() {
    let dir = tempfile::tempdir().expect("a temporary directory");
    let fifo = dir.path().join("never");
    let made = std::process::Command::new("mkfifo")
        .arg(&fifo)
        .status()
        .expect("mkfifo runs");
    assert!(made.success(), "the fifo is made");

    // `filesrc` opens its file as it starts, which a fifo no one writes
    // holds up.
    let started = Recording::start(&format!(
        "filesrc location={} ! identity name=frames ! fakesink",
        fifo.display()
    ));

    assert!(matches!(
        started,
        Err(domicile_recorder::recording::Failed::TimedOut { doing: "start" })
    ));
    // Lets the held start go, so the test's thread ends.
    drop(std::fs::OpenOptions::new().write(true).open(&fifo));
}

#[test]
fn a_pipeline_that_cannot_run_fails_to_start() {
    let dir = tempfile::tempdir().expect("a temporary directory");
    let sources = Sources {
        video: "pipewiresrc path=4294967294".to_string(),
        sound: None,
        microphone: None,
    };
    let started = Recording::start(&description(
        &sources,
        Encoder::Cpu,
        &dir.path().join("none.webm"),
    ));

    assert!(started.is_err());
}

//! Recordings of test sources on a test clock that each test moves on
//! itself: the file is finished, and leaves out the time paused.
//!
//! Each source is a test pattern held to the clock by a `clocksync`, as a
//! capture is held to the screen's rate, and ends after a set number of
//! frames. A source has sent everything before a time once its `clocksync`
//! waits for that time or later. The sources wait at frame times, a frame's
//! sound each; the muxer waits too, between them, for the encoders' latency.

use std::cell::Cell;
use std::path::Path;
use std::sync::{Arc, Mutex};

use domicile_recorder::pipeline::{description, Encoder, Sources};
use domicile_recorder::recording::Recording;
use gstreamer as gst;
use gstreamer::prelude::*;
use gstreamer_check as gst_check;

/// The test sources' frame rate.
const FPS: u64 = 30;

/// A test recording's sources, `frames` frames long, and how many of them
/// wait on its clock.
fn test_sources(sound: bool, frames: u64) -> (Sources, usize) {
    let sources = Sources {
        video: format!(
            "videotestsrc num-buffers={frames} ! \
             video/x-raw,width=64,height=48,framerate={FPS}/1 ! clocksync"
        ),
        // A frame's sound each.
        sound: sound.then(|| {
            format!(
                "audiotestsrc num-buffers={frames} samplesperbuffer={} ! \
                 audio/x-raw,rate=44100 ! clocksync",
                44100 / FPS
            )
        }),
    };
    (sources, if sound { 2 } else { 1 })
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
}

impl Test {
    fn started(file: &Path, sound: bool, frames: u64) -> Test {
        gst::init().expect("GStreamer starts");
        let clock = gst_check::TestClock::new();
        let (sources, count) = test_sources(sound, frames);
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
        }
    }

    /// Moves the clock on by `frames` frames' time, once every source has
    /// sent what it captured before then.
    fn pass(&self, frames: u64) -> gst::ClockTime {
        let until = self.clock.time() + frame() * frames;
        let mut expected = self.sources;
        loop {
            let waiting = self.waiting(expected);
            let sources: Vec<_> = waiting
                .iter()
                .filter(|id| is_frame_time(id.time()))
                .collect();
            if sources.len() == self.sources && sources.iter().all(|id| id.time() >= until) {
                self.clock.set_time(until);
                return until;
            }
            match waiting
                .into_iter()
                .filter(|id| id.time() < until)
                .min_by_key(gst::ClockId::time)
            {
                Some(next) => {
                    self.release(&next);
                    expected = self.sources;
                }
                // A source is still on its way to its next wait.
                None => expected += 1,
            }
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
        }
    }

    /// Lets the sources run to their end, and stops the recording.
    fn stop(self) {
        while self.released.get() < self.waits {
            let next = self
                .waiting(1)
                .into_iter()
                .min_by_key(gst::ClockId::time)
                .expect("one wait at least");
            self.release(&next);
        }
        self.recording.stop().expect("the recording finishes");
    }
}

fn frame() -> gst::ClockTime {
    gst::ClockTime::SECOND / FPS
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

/// The finished WebM at `file` has `length` of frames, from its start and
/// without a gap.
fn assert_recorded(file: &Path, length: gst::ClockTime) {
    let frames = frames_in(file);
    let gaps: Vec<_> = frames
        .windows(2)
        // WebM keeps milliseconds: a frame is 33 or 34 ms on.
        .filter(|pair| pair[1] - pair[0] > frame() * 3 / 2)
        .collect();
    assert!(gaps.is_empty(), "the file has gaps: {gaps:?}");
    let expected = length.nseconds() / frame().nseconds();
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

    assert_recorded(&file, paused_at + frame() * 10);
}

#[test]
fn a_recording_stopped_while_paused_is_finished() {
    let dir = tempfile::tempdir().expect("a temporary directory");
    let file = dir.path().join("recording.webm");
    let test = Test::started(&file, true, 10 + FPS);

    let paused_at = test.pass(10);
    test.recording.pause();
    test.stop();

    assert_recorded(&file, paused_at);
}

#[test]
fn a_recording_without_sound_is_video_alone() {
    let dir = tempfile::tempdir().expect("a temporary directory");
    let file = dir.path().join("recording.webm");
    let test = Test::started(&file, false, 10);

    test.stop();

    assert_recorded(&file, frame() * 10);
}

#[test]
fn a_pipeline_that_cannot_run_fails_to_start() {
    let dir = tempfile::tempdir().expect("a temporary directory");
    let sources = Sources {
        video: "pipewiresrc path=4294967294".to_string(),
        sound: None,
    };
    let started = Recording::start(&description(
        &sources,
        Encoder::Cpu,
        &dir.path().join("none.webm"),
    ));

    assert!(started.is_err());
}

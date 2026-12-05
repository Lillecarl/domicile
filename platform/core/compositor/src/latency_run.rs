//! Temporary, part of the spike. The keystroke-to-pixel run that
//! `DOMICILE_SPIKE_LATENCY` starts. Measurements are `crate::latency`'s.

use std::time::{Duration, Instant};

use smithay::utils::SERIAL_COUNTER;
use tracing::warn;

use crate::dev_switches::dev_switch;
use crate::frame_publishing::Published;
use crate::latency;
use crate::latency::{Latency, Step as LatencyStep};
use crate::spike_probes::parse_point;
use crate::DomicileCompositor;

/// Temporary, part of the spike. The key the latency run presses.
///
/// Enter, since a line-buffered program in a terminal reliably redraws on it.
const LATENCY_KEY: u32 = 28;

/// Temporary, part of the spike. Where the latency run watches for the client's
/// answer, from `DOMICILE_SPIKE_LATENCY`.
///
/// - `center`: the middle of the browser window, over the client on a
///   one-`<app>` page, so guards need no coordinates. `guard-client-window.sh`
///   does the same.
/// - `x,y`: a point, when the center is not over the client.
///
/// Unset means no run. The run presses keys into whatever has focus.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LatencyPoint {
    Center,
    At(i32, i32),
}

/// Temporary, part of the spike. The keystroke-to-pixel run and what it has
/// seen.
#[derive(Default)]
pub struct LatencyRun {
    /// The measurement. `None` unless `DOMICILE_SPIKE_LATENCY` names a point
    /// and a run started.
    run: Option<Latency>,
    /// The app being measured: the first to commit.
    app: Option<String>,
    /// Whether the report was logged. Logged once, though the client keeps
    /// drawing.
    reported: bool,
    /// The display frame viz last reported, for a run that starts after it.
    frame: Option<Duration>,
    /// When the measured app committed the frame waiting to go up, if one is.
    waiting: Option<Instant>,
}

impl LatencyRun {
    /// Record a commit for the keystroke-to-pixel run, if one is going.
    ///
    /// Called on the commit path because a round ends with the client's
    /// answering commit, which only arrives here. See `latency.rs` for the
    /// measurements. Off unless `DOMICILE_SPIKE_LATENCY` is set.
    ///
    /// `published` is how the engine took the frame. A frame that waits (for
    /// its buffer's import, say) counts once it goes up; see
    /// [`LatencyRun::waited_frame_taken`].
    pub fn drive(&mut self, app_id: &str, committed: Instant, published: Published) {
        let (Some(_), Some(budget)) = (spike_latency_point(), spike_latency_budget()) else {
            return;
        };
        self.commit(budget, app_id, committed, published);
    }

    /// [`LatencyRun::drive`] with the run's `budget`, so a test needs no
    /// environment.
    fn commit(
        &mut self,
        budget: latency::Budget,
        app_id: &str,
        committed: Instant,
        published: Published,
    ) {
        let label = match published {
            Published::Held => "held",
            Published::Copied { .. } => "copied",
            Published::Waiting { .. } => "waiting",
            Published::NotShown => "not shown",
        };
        // Start only once the engine has taken a frame. Before that the probe
        // refuses instantly, and the floor would spend its budget in one
        // callback and end as `ProbeWentDark`.
        if !matches!(published, Published::Held | Published::Copied { .. }) {
            // A frame the engine has not taken yet answers a key only once it
            // goes up. The round shows it, since its import holds the answer
            // back.
            if let Some(run) = self.run.as_mut() {
                if takes_part(self.app.as_deref(), app_id) {
                    run.noted(
                        Instant::now(),
                        format!(
                            "a commit {label} by the engine after {:.2}",
                            committed.elapsed().as_secs_f64() * 1000.0
                        ),
                    );
                    // The newest waiting frame is the one that goes up.
                    if matches!(published, Published::Waiting { .. }) {
                        self.waiting = Some(committed);
                    }
                }
            }
            return;
        }
        // Measure only the first app to commit, so a second window does not add
        // commits to rounds its keys did not cause.
        if !takes_part(self.app.as_deref(), app_id) {
            return;
        }
        self.app = Some(app_id.to_string());
        // This commit's frame replaced any that waited.
        self.waiting = None;
        // Taken out and put back; a dropped run restarts from an empty floor.
        let mut run = self.run.take().unwrap_or_else(|| self.new_run(budget));
        // Use the caller's timestamp from before `publish_frame`, so the import
        // and submit count in `commit_to_pixel`, not the client's time.
        run.committed(committed);
        run.noted(
            Instant::now(),
            format!(
                "{label} by the engine after {:.2}",
                committed.elapsed().as_secs_f64() * 1000.0
            ),
        );
        self.run = Some(run);
        // Sampling happens in `step_the_latency`, not here.
    }

    /// Count a frame of `app_id` that waited and has now gone up as committed
    /// when its client committed it, so its import counts as ours.
    ///
    /// Without this, a key answered by a buffer the engine had not imported
    /// yet changes the probe point with no commit in the round, and the round
    /// is dropped as moved before the answer.
    pub fn waited_frame_taken(&mut self, app_id: &str) {
        if !takes_part(self.app.as_deref(), app_id) {
            return;
        }
        let (Some(run), Some(committed)) = (self.run.as_mut(), self.waiting.take()) else {
            return;
        };
        run.committed(committed);
        run.noted(
            Instant::now(),
            format!(
                "the waiting commit went up after {:.2}",
                committed.elapsed().as_secs_f64() * 1000.0
            ),
        );
    }

    /// Start the keystroke-to-pixel run when the engine takes a frame of
    /// `app_id`, if one is configured and none runs.
    ///
    /// A frame committed before the engine embedded the window is taken when
    /// the window is embedded, with no commit then. A still client, like the
    /// guard's terminal, commits nothing more until the run's first key, so a
    /// run started only on a commit would never press one.
    pub fn frame_taken(&mut self, app_id: &str) {
        let (Some(_), Some(budget)) = (spike_latency_point(), spike_latency_budget()) else {
            return;
        };
        self.start(budget, app_id);
    }

    /// [`LatencyRun::frame_taken`] with the run's `budget`.
    fn start(&mut self, budget: latency::Budget, app_id: &str) {
        if !takes_part(self.app.as_deref(), app_id) || self.run.is_some() {
            return;
        }
        self.app = Some(app_id.to_string());
        self.run = Some(self.new_run(budget));
    }

    fn new_run(&self, budget: latency::Budget) -> Latency {
        let mut run = Latency::new(budget).staggered();
        // The window's first frame may be shown before the run starts, and a
        // still client draws no other.
        if let Some(frame) = self.frame.or_else(spike_latency_frame) {
            run.refreshes_every(frame);
        }
        run
    }

    /// Give the latency run a presented frame of `app_id`: viz's display
    /// frame, and how long after its commit the frame was shown, started
    /// drawing and swapped, when known.
    pub fn presented(
        &mut self,
        app_id: &str,
        refresh: Option<Duration>,
        took: Option<Duration>,
        drew: Option<Duration>,
        swapped: Option<Duration>,
    ) {
        // From any window: the measured one's first frame can be shown before
        // the run picks it.
        if let Some(refresh) = refresh {
            // Logged once, so a run stuck before its first round shows why.
            if self.frame.is_none() {
                tracing::info!(
                    target: "domicile::engine::spike",
                    "latency: viz reports a display frame of {:.2} ms",
                    refresh.as_secs_f64() * 1000.0
                );
            }
            self.frame = Some(refresh);
        }
        if self.app.as_deref() != Some(app_id) {
            return;
        }
        let Some(run) = self.run.as_mut() else {
            return;
        };
        if let Some(refresh) = refresh {
            run.refreshes_every(refresh);
        }
        if let Some(took) = took {
            run.presented(took, drew, swapped);
        }
    }

    /// Log the run's results once, in the format the guard reads.
    fn report(&mut self) {
        if self.reported {
            return;
        }
        let Some(report) = self.run.as_ref().and_then(Latency::report) else {
            return;
        };
        self.reported = true;
        // Zero makes `Spread::line` print `?` frames.
        let interval = report.frame.unwrap_or_default();
        // Text comes from `Spread::line`, tested there because the guard greps
        // it.
        let say = |what: &str, spread: Option<&latency::Spread>| match spread {
            Some(spread) => tracing::info!(
                target: "domicile::engine::spike",
                "{}", spread.line(what, interval)
            ),
            // Log missing data explicitly, so it cannot be mistaken for a fast
            // result.
            None => tracing::info!(
                target: "domicile::engine::spike",
                "latency {what}: nothing measured"
            ),
        };
        match report.frame {
            Some(frame) => tracing::info!(
                target: "domicile::engine::spike",
                "latency: the display frame is {:.2} ms",
                frame.as_secs_f64() * 1000.0
            ),
            None => tracing::info!(
                target: "domicile::engine::spike",
                "latency: viz never reported its display frame"
            ),
        }
        say("floor", report.floor.as_ref());
        say("key to commit", report.key_to_commit.as_ref());
        say("commit to pixel", report.commit_to_pixel.as_ref());
        say("commit to present", report.commit_to_present.as_ref());
        say("commit to draw", report.commit_to_draw.as_ref());
        say("commit to swap", report.commit_to_swap.as_ref());
        say("key to pixel", report.key_to_pixel.as_ref());
        // Separate from how the run ended: a run that never settled has no
        // rounds, and "0 abandoned" alone would look clean.
        tracing::info!(
            target: "domicile::engine::spike",
            "latency: {} round(s) abandoned by the client",
            report.abandoned
        );
        // Rounds discarded because the probe pixel changed before the client
        // answered: an older frame reached the screen. Always logged, since the
        // median excludes them.
        tracing::info!(
            target: "domicile::engine::spike",
            "latency: {} round(s) whose pixel moved before the client answered",
            report.moved_before_commit
        );
        // Rounds where the commit came too long after the key to be its answer.
        // Always logged.
        tracing::info!(
            target: "domicile::engine::spike",
            "latency: {} round(s) whose commit came too late to be the key's answer",
            report.answered_too_late
        );
        // Commits too soon after the key to answer it (a frame already in
        // flight). The round keeps waiting, so these count commits, not rounds.
        // Always logged.
        tracing::info!(
            target: "domicile::engine::spike",
            "latency: {} commit(s) passed over for coming too soon to be the key's answer",
            report.answered_too_soon
        );
        // Rounds answered by a commit that came too soon to count on its own,
        // credited because the pixel changed after it with no commit since.
        // Always logged.
        tracing::info!(
            target: "domicile::engine::spike",
            "latency: {} round(s) answered by a commit that came sooner than expected",
            report.answered_soon
        );
        // Rounds the client answered with more than one frame. `commit to
        // pixel` is timed from the first, so a high count means some of the
        // client's own redraw is counted as ours. Always logged.
        tracing::info!(
            target: "domicile::engine::spike",
            "latency: {} round(s) where the client drew again while polling",
            report.redrew_while_polling
        );
        // Keys held back for a frame still on its way. Without the wait, such a
        // frame changes the probe point first and the round is dropped.
        tracing::info!(
            target: "domicile::engine::spike",
            "latency: {} key(s) waited for a frame still on its way",
            report.waited_for_a_frame
        );
        // Keys we failed to deliver. Kept separate from client failures so the
        // fault is attributed correctly.
        tracing::info!(
            target: "domicile::engine::spike",
            "latency: {} round(s) whose key was never delivered",
            report.undelivered
        );
        for (round, timeline) in report.timelines.iter().enumerate() {
            tracing::info!(
                target: "domicile::engine::spike",
                "latency round {}, in ms after its key: {timeline}",
                round + 1
            );
        }
        match report.ended {
            latency::Ended::Completed => tracing::info!(
                target: "domicile::engine::spike",
                "latency: the run completed"
            ),
            latency::Ended::NeverSettled => tracing::info!(
                target: "domicile::engine::spike",
                "latency: the run gave up — the screen at the probe point never held \
                 still, so the probe could not be priced against it"
            ),
            latency::Ended::ProbeWentDark => tracing::info!(
                target: "domicile::engine::spike",
                "latency: the run gave up — the probe stopped answering"
            ),
        }
    }
}

impl DomicileCompositor {
    /// Run one step of the latency run, then return to the event loop.
    ///
    /// Must not loop. Everything runs on one calloop thread, so a polling loop
    /// here would block engine releases and frame callbacks, and a client that
    /// needs a second commit could never answer. The round would be wrongly
    /// blamed on the client. A timer in `run` calls this again.
    ///
    /// Each `Sample` step blocks this thread for one `CopyOutputRequest`
    /// readback. It cannot deadlock: `SamplePixel` waits while the engine's
    /// thread runs a nested loop.
    ///
    /// The probe point must not repaint by itself (e.g. a blinking cursor), or
    /// the floor never settles and the run ends `NeverSettled`.
    ///
    /// Returns whether the run wants another step immediately.
    pub fn step_the_latency(&mut self) -> bool {
        let (Some(point), Some(_)) = (spike_latency_point(), spike_latency_budget()) else {
            return false;
        };
        let Some(mut run) = self.latency_run.run.take() else {
            return false;
        };
        let app_id = self.latency_run.app.clone();
        let wants_more = match run.next(Instant::now()) {
            LatencyStep::Sample => {
                match self.engine.as_mut().and_then(|engine| match point {
                    LatencyPoint::Center => engine.spike_window_center(),
                    LatencyPoint::At(x, y) => engine.spike_pixel(x, y),
                }) {
                    Some(argb) => run.sampled(Instant::now(), argb),
                    None => run.unreadable(),
                }
                true
            }
            LatencyStep::Press => {
                // Focus every round, in case something else moved the keyboard.
                match app_id
                    .as_deref()
                    .and_then(|app_id| self.surface_for(app_id))
                {
                    Some(surface) => {
                        let keyboard = self.seat.get_keyboard().unwrap();
                        let serial = SERIAL_COUNTER.next_serial();
                        keyboard.set_focus(self, Some(surface), serial);
                        self.inject_key(LATENCY_KEY, true);
                        self.inject_key(LATENCY_KEY, false);
                    }
                    // `next` already started this round, and only a commit
                    // answering the key can end it. Give the round up instead
                    // of waiting forever with no report.
                    None => {
                        warn!(
                            ?app_id,
                            "the latency run has no surface to press a key into; \
                             giving the round up"
                        );
                        run.press_went_nowhere();
                    }
                }
                // Return so the client can redraw.
                false
            }
            LatencyStep::Wait => false,
        };
        self.latency_run.run = Some(run);
        self.latency_run.report();
        wants_more
    }
}

/// Whether `app_id` is the app the latency run measures: the first one the
/// run saw, `measured`, or any while it has seen none.
fn takes_part(measured: Option<&str>, app_id: &str) -> bool {
    measured.is_none_or(|measured| measured == app_id)
}

pub fn spike_latency_point() -> Option<LatencyPoint> {
    static POINT: std::sync::OnceLock<Option<LatencyPoint>> = std::sync::OnceLock::new();
    *POINT.get_or_init(|| {
        let raw = dev_switch(|| std::env::var("DOMICILE_SPIKE_LATENCY").ok())?;
        let raw = raw.trim();
        if raw.eq_ignore_ascii_case("center") {
            return Some(LatencyPoint::Center);
        }
        match parse_point(raw) {
            Some((x, y)) => Some(LatencyPoint::At(x, y)),
            None => {
                warn!(
                    raw,
                    "DOMICILE_SPIKE_LATENCY: not `center` or an `x,y` point; no latency run"
                );
                None
            }
        }
    })
}

/// Temporary, part of the spike. The display frame from
/// `DOMICILE_SPIKE_LATENCY_FRAME_MS`, for a display that presents nothing (a
/// headless output), so viz reports no interval. Viz's interval wins when it
/// reports one.
///
/// # Panics
///
/// On a value that is not a positive number of milliseconds. Only harness
/// scripts set it.
fn spike_latency_frame() -> Option<Duration> {
    static FRAME: std::sync::OnceLock<Option<Duration>> = std::sync::OnceLock::new();
    *FRAME.get_or_init(|| {
        let raw = dev_switch(|| std::env::var("DOMICILE_SPIKE_LATENCY_FRAME_MS").ok())?;
        let raw = raw.trim();
        if raw.is_empty() {
            return None;
        }
        Some(latency::frame_from_ms(raw).unwrap_or_else(|| {
            panic!("DOMICILE_SPIKE_LATENCY_FRAME_MS={raw:?} is not a positive number of ms")
        }))
    })
}

/// Temporary, part of the spike. The latency run's budget, from
/// `DOMICILE_SPIKE_LATENCY_BUDGET` as `rounds,floor_samples,max_polls`.
///
/// Unset uses the real measurement's defaults. Negative controls set it small,
/// since each abandoned round spends its whole poll budget. Clients stay served
/// throughout; see `step_the_latency`.
///
/// An unusable value logs a warning and disables the run instead of clamping;
/// see `Budget::parse`.
fn spike_latency_budget() -> Option<latency::Budget> {
    static BUDGET: std::sync::OnceLock<Option<latency::Budget>> = std::sync::OnceLock::new();
    *BUDGET.get_or_init(|| {
        let Some(raw) = dev_switch(|| std::env::var("DOMICILE_SPIKE_LATENCY_BUDGET").ok()) else {
            return Some(latency::Budget::default());
        };
        let parsed = latency::Budget::parse(raw.trim());
        if parsed.is_none() {
            warn!(
                raw,
                "DOMICILE_SPIKE_LATENCY_BUDGET: not `rounds,floor,polls`, or nothing \
                 a run could measure with; no latency run"
            );
        }
        parsed
    })
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, Instant};

    use super::{takes_part, LatencyRun};
    use crate::frame_publishing::Published;
    use crate::latency::{Budget, Step};

    #[test]
    fn a_commit_that_waited_for_its_import_answers_the_key() {
        let frame = Duration::from_micros(16_667);
        let mut run = LatencyRun::default();
        run.presented("app-1", Some(frame), None, None, None);
        run.start(Budget::parse("1,2,40").unwrap(), "app-1");
        let latency = run.run.as_mut().unwrap();
        let mut now = Instant::now();
        // The floor, at one color, until the round's key.
        loop {
            match latency.next(now) {
                Step::Sample => latency.sampled(now + frame, 1),
                Step::Wait => {}
                Step::Press => break,
            }
            now += Duration::from_millis(1);
        }
        let committed = now + Duration::from_millis(1);
        run.commit(
            Budget::parse("1,2,40").unwrap(),
            "app-1",
            committed,
            Published::Waiting { held: true },
        );
        // The import finishes and the frame goes up; then the probe sees it.
        run.waited_frame_taken("app-1");
        let latency = run.run.as_mut().unwrap();
        now += Duration::from_millis(30);
        assert_eq!(latency.next(now), Step::Sample);
        latency.sampled(now + frame, 2);
        let report = latency.report().unwrap();
        assert_eq!(report.moved_before_commit, 0);
        assert!(report.commit_to_pixel.is_some());
    }

    #[test]
    fn a_frame_the_engine_takes_starts_the_run_without_a_commit() {
        assert!(takes_part(None, "app-1"));
    }

    #[test]
    fn the_measured_app_keeps_taking_part() {
        assert!(takes_part(Some("app-1"), "app-1"));
    }

    #[test]
    fn a_second_app_does_not() {
        assert!(!takes_part(Some("app-1"), "app-2"));
    }
}

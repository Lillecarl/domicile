//! When clients hear their frames were shown: frame callbacks, presentation
//! feedback, and the frames held for hidden windows. See `crate::frame_callbacks`
//! and `crate::held_frames`.

use std::time::Duration;

use domicile_protocol::HostMessage;
use smithay::reexports::{
    calloop::timer::{TimeoutAction, Timer},
    wayland_protocols::wp::presentation_time::server::wp_presentation_feedback::Kind as PresentedKind,
    wayland_protocols::xdg::shell::server::xdg_toplevel,
    wayland_server::protocol::wl_callback::WlCallback,
};
use smithay::utils::{Clock, Monotonic};
use smithay::wayland::presentation::{PresentationFeedbackCallback, Refresh};
use smithay::wayland::shell::xdg::ToplevelSurface;
use tracing::debug;

use crate::engine;
use crate::engine_session::EngineSession;
use crate::frame_callbacks::{FrameCallbacks, Presented, Unreported};
use crate::held_frames::{BEAT, TRICKLE};
use crate::{refresh, CalloopData, DomicileCompositor};

/// Frame callbacks and presentation feedback waiting for the engine to
/// report their frame, the deadline that answers them anyway, and the clock
/// presentation times use.
pub struct FramePacing {
    /// Frame callbacks and presentation feedback waiting for the engine to
    /// report their frame. See [`crate::frame_callbacks`].
    pub callbacks: FrameCallbacks<WlCallback, PresentationFeedbackCallback>,
    /// Whether the timer that answers frames past
    /// [`crate::frame_callbacks::DEADLINE`] is armed.
    pub deadline_armed: bool,
    /// Frame callbacks no engine report answers, waiting for the next refresh.
    /// Its timer runs while there are any. See [`crate::refresh`].
    pub undrawn: Vec<WlCallback>,
    /// `wp_presentation`'s clock, which the engine's presentation times use.
    pub clock: Clock<Monotonic>,
}

/// What a commit's frame callbacks wait for. See [`crate::frame_callbacks`].
pub enum Paced {
    /// The engine reports the app's frame by this number.
    Submitted(String, u64),
    /// The session holds the app's frame back for an import or an embed.
    Held(String),
}

impl DomicileCompositor {
    /// Sends a commit's frame callbacks once the engine reports its frame, and
    /// its presentation feedback once the frame reaches the screen. A held
    /// frame waits until it goes up. Without a frame the engine reports, sends
    /// the callbacks at the next refresh and discards the feedback now. See
    /// [`crate::frame_callbacks`].
    pub fn answer_when_shown(
        &mut self,
        shown: Option<Paced>,
        callbacks: Vec<WlCallback>,
        feedback: Vec<PresentationFeedbackCallback>,
    ) {
        let reported = self
            .engine
            .as_ref()
            .is_some_and(EngineSession::reports_frames);
        let now = self.monotonic();
        match shown.filter(|_| reported) {
            Some(paced) => {
                let replaced = match paced {
                    Paced::Submitted(app_id, frame) => self
                        .frame_pacing
                        .callbacks
                        .wait(&app_id, frame, callbacks, feedback, now),
                    Paced::Held(app_id) => self
                        .frame_pacing
                        .callbacks
                        .hold(&app_id, callbacks, feedback, now),
                };
                self.answer_unreported(replaced);
                self.watch_the_frame_deadline();
            }
            None => {
                self.answer_at_the_next_refresh(callbacks);
                for feedback in feedback {
                    feedback.discarded();
                }
            }
        }
    }

    /// Sends `callbacks` at the next refresh of the fastest screen. See
    /// [`crate::refresh`].
    pub fn answer_at_the_next_refresh(&mut self, callbacks: Vec<WlCallback>) {
        if callbacks.is_empty() {
            return;
        }
        let waiting = !self.frame_pacing.undrawn.is_empty();
        self.frame_pacing.undrawn.extend(callbacks);
        if waiting {
            return;
        }
        let rates = self
            .outputs
            .iter()
            .filter_map(|live| live.output.current_mode())
            .map(|mode| mode.refresh);
        let wait = refresh::until_the_next(self.monotonic(), refresh::shortest(rates));
        self.loop_handle
            .insert_source(
                Timer::from_duration(wait),
                |_, _, data: &mut CalloopData| {
                    let undrawn = std::mem::take(&mut data.state.frame_pacing.undrawn);
                    data.state.send_frames(undrawn);
                    TimeoutAction::Drop
                },
            )
            // Timers register nothing with the kernel, so inserting cannot
            // fail.
            .expect("the compositor's own loop takes a timer");
    }

    /// Answers frames the engine will not report.
    pub fn answer_unreported(
        &self,
        unreported: Unreported<WlCallback, PresentationFeedbackCallback>,
    ) {
        self.send_frames(unreported.callbacks);
        for feedback in unreported.discarded {
            feedback.discarded();
        }
    }

    /// `CLOCK_MONOTONIC`, as `wp_presentation` and the engine read it.
    pub fn monotonic(&self) -> Duration {
        self.frame_pacing.clock.now().into()
    }

    /// Arms the timer that answers frames the engine has not reported by
    /// [`crate::frame_callbacks::DEADLINE`], unless it is armed or nothing
    /// waits.
    fn watch_the_frame_deadline(&mut self) {
        let Some(deadline) = self.frame_pacing.callbacks.next_deadline() else {
            return;
        };
        if self.frame_pacing.deadline_armed {
            return;
        }
        self.frame_pacing.deadline_armed = true;
        self.loop_handle
            .insert_source(
                Timer::from_duration(deadline.saturating_sub(self.monotonic())),
                |_, _, data: &mut CalloopData| data.state.answer_overdue_frames(),
            )
            // Timers register nothing with the kernel, so inserting cannot
            // fail.
            .expect("the compositor's own loop takes a timer");
    }

    /// Answers frames past the deadline, and rearms for the next.
    fn answer_overdue_frames(&mut self) -> TimeoutAction {
        let overdue = self.frame_pacing.callbacks.overdue(self.monotonic());
        if !overdue.callbacks.is_empty() || !overdue.discarded.is_empty() {
            debug!(
                callbacks = overdue.callbacks.len(),
                feedback = overdue.discarded.len(),
                "the engine did not report these frames in time; answering them anyway"
            );
        }
        self.answer_unreported(overdue);
        match self.frame_pacing.callbacks.next_deadline() {
            Some(deadline) => TimeoutAction::ToDuration(deadline.saturating_sub(self.monotonic())),
            None => {
                self.frame_pacing.deadline_armed = false;
                TimeoutAction::Drop
            }
        }
    }

    /// Sends a presented frame's feedback, synced to the output most of its
    /// window is on, or discards it if it was never shown.
    pub fn present(
        &self,
        app_id: &str,
        presented: Presented<PresentationFeedbackCallback>,
        shown: Option<engine::Shown>,
    ) {
        let bounds = self
            .by_surface
            .iter()
            .find(|(_, (id, _))| id == app_id)
            .and_then(|(surface, _)| self.bounds_around(surface));
        let output = self
            .outputs
            .get(self.screens.synced_to(bounds))
            .map(|live| &live.output);
        match (shown, output) {
            (Some(shown), Some(output)) => {
                self.hub
                    .timings
                    .lock()
                    .unwrap()
                    .present
                    .record(shown.time.saturating_sub(presented.committed));
                let refresh = shown.refresh.map_or(Refresh::Unknown, Refresh::fixed);
                for feedback in presented.feedback {
                    // Viz reports no vblank count, so `seq` is zero.
                    feedback.presented(
                        output,
                        shown.time,
                        refresh,
                        0,
                        PresentedKind::from_bits_truncate(shown.kind),
                    );
                }
            }
            (None, _) | (_, None) => {
                for feedback in presented.feedback {
                    feedback.discarded();
                }
            }
        }
    }

    pub fn send_frames(&self, callbacks: Vec<WlCallback>) {
        let time = self.now_ms();
        for callback in callbacks {
            callback.done(time);
        }
    }

    /// Stop the window `app_id` drawing: the page hid it. See
    /// [`crate::held_frames`].
    ///
    /// A hidden window's idle inhibitor stops holding; see
    /// [`DomicileCompositor::surfaces_on_the_desktop`].
    pub fn hide(&mut self, app_id: &str, toplevel: &ToplevelSurface) {
        let was_hidden = self.held_frames.is_hidden(app_id);
        if self.held_frames.hide(app_id) {
            debug!(%app_id, "hidden: frames held");
            self.suspend(app_id, toplevel, true);
            if self.held_frames.start_trickling() {
                self.start_trickling();
            }
        }
        self.beat_if_cast_held();
        if !was_hidden {
            self.the_windows_changed("a window was hidden");
        }
    }

    /// Let the window `app_id` draw again, starting with the frames it was
    /// held at.
    pub fn show(&mut self, app_id: &str, toplevel: &ToplevelSurface) {
        let was_hidden = self.held_frames.is_hidden(app_id);
        if let Some(held) = self.held_frames.show(app_id) {
            debug!(%app_id, held = held.len(), "shown: frames released");
            self.suspend(app_id, toplevel, false);
            self.send_frames(held);
        }
        if was_hidden {
            self.the_windows_changed("a window was shown");
        }
    }

    /// Send hidden windows' held callbacks every [`TRICKLE`], so a client
    /// blocked on one wakes, until no window is hidden. See
    /// [`crate::held_frames`].
    pub fn start_trickling(&self) {
        self.loop_handle
            .insert_source(
                Timer::from_duration(TRICKLE),
                |_, _, data: &mut CalloopData| match data.state.held_frames.trickle() {
                    Some(held) => {
                        data.state.send_frames(held);
                        TimeoutAction::ToDuration(TRICKLE)
                    }
                    None => TimeoutAction::Drop,
                },
            )
            // Timers register nothing with the kernel, so inserting cannot
            // fail.
            .expect("the compositor's own loop takes a timer");
    }

    /// Send the callbacks of windows a cast shows every [`BEAT`], while one is
    /// hidden or every screen is dark. See [`crate::held_frames`].
    pub fn beat_if_cast_held(&mut self) {
        if !self.held_frames.start_beating() {
            return;
        }
        self.loop_handle
            .insert_source(
                Timer::from_duration(BEAT),
                |_, _, data: &mut CalloopData| match data.state.held_frames.beat() {
                    Some(held) => {
                        data.state.send_frames(held);
                        TimeoutAction::ToDuration(BEAT)
                    }
                    None => TimeoutAction::Drop,
                },
            )
            // Timers register nothing with the kernel, so inserting cannot
            // fail.
            .expect("the compositor's own loop takes a timer");
    }

    /// Send `app_id`'s held callbacks before closing it, so a client blocked
    /// on one reads the close.
    pub fn release_before_closing(&mut self, app_id: &str) {
        let held = self.held_frames.take(app_id);
        self.send_frames(held);
    }

    /// Show every hidden window: a new page has reported no boxes, and may
    /// never.
    pub fn show_every_window(&mut self) {
        let shown = self.held_frames.show_all();
        let any = !shown.is_empty();
        for (app_id, held) in shown {
            self.suspend(&app_id, &self.hidden_toplevel(&app_id), false);
            self.send_frames(held);
        }
        if any {
            self.the_windows_changed("every window was shown");
        }
    }

    /// Set or clear `app_id`'s `suspended` state, and tell the chromes when
    /// that changes it.
    pub fn suspend(&mut self, app_id: &str, toplevel: &ToplevelSurface, suspended: bool) {
        set_suspended(toplevel, suspended);
        let changed = if suspended {
            self.suspended.insert(app_id.to_string())
        } else {
            self.suspended.remove(app_id)
        };
        if changed {
            self.hub.broadcast(HostMessage::AppSuspended {
                app_id: app_id.to_string(),
                suspended,
            });
        }
    }
}

/// Set or clear `xdg_toplevel`'s `suspended` state. Smithay leaves it out for
/// clients older than version 6.
fn set_suspended(toplevel: &ToplevelSurface, suspended: bool) {
    toplevel.with_pending_state(|state| {
        if suspended {
            state.states.set(xdg_toplevel::State::Suspended);
        } else {
            state.states.unset(xdg_toplevel::State::Suspended);
        }
    });
    // Before the first configure, that configure carries it.
    if toplevel.is_initial_configure_sent() {
        toplevel.send_pending_configure();
    }
}

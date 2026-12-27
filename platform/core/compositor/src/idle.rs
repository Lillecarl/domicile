//! Decides when the desktop is idle: when its screens should blank, and when
//! it should lock.
//!
//! This module is pure logic over the current time and the surfaces with
//! windows, so it can be tested without a clock, a display or Wayland.
//! `blanking.rs` applies the result. See `docs/IDLE.md`.
//!
//! - Methods report only edges, since each change costs a modeset. Ask
//!   [`Idle::dark`] for the state.
//! - The shell's own idle watches run on the same clock and inhibitors,
//!   even on a desk with no timeout. See [`Idle::unheld_for`] and
//!   `domicile_host::idle_watches`.
//! - A `zwp_idle_inhibit_manager_v1` inhibitor vetoes blanking while its client
//!   is alive and its surface has a window. See [`holds`].
//! - An idle inhibitor from the Inhibit portal, or a hold through
//!   `org.freedesktop.ScreenSaver`, vetoes blanking while held. See
//!   [`Idle::held_by_applications`].
//! - An agent using the desktop vetoes blanking until the last one leaves,
//!   which starts the clock over. See [`Idle::held_by_agents`].
//! - The shell gets the state, not the edge, since a reloaded page missed
//!   earlier edges. See [`announced`].
//! - `idle.lock_after_seconds` runs a second clock from the same input and
//!   inhibitors. [`Idle::lock_due`] reports its edge, and the compositor
//!   engages [`crate::lock`]. Blanking itself does not block input.

use std::time::{Duration, Instant};

use domicile_host::system::DisplayPower;
use domicile_protocol::{ActivityKind, DisplayTransform, HostMessage};

use crate::client_requests::ClientRequest;
use crate::engine::{Connector, Display};
use crate::lock::LOCK_SCREEN_DRAWS_WITHIN;
use domicile_config::IdleConfig;

/// A change in whether the screens should be lit.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Blanking {
    /// The timeout passed with no input: turn the connectors off.
    GoDark,
    /// Input resumed or an inhibitor started holding: light the connectors.
    ComeBack,
}

/// Where the desktop stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Stage {
    Lit,
    Dark,
}

/// Whether an inhibitor's client is still alive.
///
/// A crashed client sends no destroy, and Smithay does not report it, so a dead
/// client's inhibitor would block blanking forever. The compositor implements
/// this with `WlSurface::is_alive`.
pub trait StillThere {
    fn still_there(&self) -> bool;
}

/// The idle timer and the inhibitors holding it off.
///
/// Without a blank or lock timeout the screens never blank and the desktop
/// locks only when its shell asks, but the clock still runs for the shell's
/// idle watches. See [`Idle::times_out`].
pub struct Idle<S> {
    /// `None` for screens that never blank.
    blank_after: Option<Duration>,
    /// `None` for a desktop that locks only when its shell asks.
    lock_after: Option<Duration>,
    /// Whether pointer motion is no sign of somebody here.
    ignore_pointer_motion: bool,
    /// When [`Idle::lock_due`] fired, if it has since the last input.
    locked_at: Option<Instant>,
    /// The last input, or creation time if there has been none.
    stirred_at: Instant,
    stage: Stage,
    /// What holds the desktop awake.
    holds: Holds<S>,
}

/// What holds the desktop awake: the inhibitors clients took, whether an
/// application holds it through the portal or the screen saver, and whether an
/// agent is using it.
struct Holds<S> {
    /// Active inhibitors.
    ///
    /// A list, not a set: a surface can carry several inhibitors and a destroy
    /// names only the surface, so each destroy removes one entry.
    inhibitors: Vec<S>,
    /// Whether an application holds the desktop awake through the portal or
    /// the screen saver.
    by_applications: bool,
    /// Whether an agent is using the desktop.
    by_agents: bool,
}

impl<S> Default for Holds<S> {
    fn default() -> Self {
        Holds {
            inhibitors: Vec::new(),
            by_applications: false,
            by_agents: false,
        }
    }
}

impl<S: StillThere + PartialEq> Holds<S> {
    /// Removes one inhibitor on `inhibitor`'s surface. Whether one was held.
    fn release(&mut self, inhibitor: &S) -> bool {
        match self.inhibitors.iter().position(|held| held == inhibitor) {
            Some(one) => {
                self.inhibitors.remove(one);
                true
            }
            None => false,
        }
    }

    /// Removes inhibitors whose clients are gone. Whether any was.
    fn let_go_of_the_dead(&mut self) -> bool {
        let held = self.inhibitors.len();
        self.inhibitors.retain(StillThere::still_there);
        self.inhibitors.len() != held
    }

    /// The inhibitors holding the desktop awake. See [`holds`].
    fn holding<'a>(&'a self, on_the_desktop: &'a [S]) -> impl Iterator<Item = &'a S> {
        self.inhibitors
            .iter()
            .filter(|inhibitor| holds(*inhibitor, on_the_desktop))
    }

    /// Whether anything holds the desktop awake.
    fn held(&self, on_the_desktop: &[S]) -> bool {
        self.by_applications || self.by_agents || self.holding(on_the_desktop).next().is_some()
    }
}

impl<S: StillThere + PartialEq> Idle<S> {
    pub fn after(idle: &IdleConfig, now: Instant) -> Idle<S> {
        Idle {
            blank_after: idle.blank_after(),
            lock_after: idle.lock_after(),
            ignore_pointer_motion: idle.ignore_pointer_motion,
            locked_at: None,
            stirred_at: now,
            stage: Stage::Lit,
            holds: Holds::default(),
        }
    }

    /// Whether the desktop blanks or locks on its own, and so needs its
    /// timer. See [`Idle::next_check`].
    pub fn times_out(&self) -> bool {
        self.blank_after.is_some() || self.lock_after.is_some()
    }

    /// Whether pointer motion does not count as input. See [`somebody_is_here`].
    pub fn ignores_pointer_motion(&self) -> bool {
        self.ignore_pointer_motion
    }

    /// How long the desk has gone without input as of `now`, or `None` while
    /// an inhibitor holds it awake. What the shell's idle watches go by.
    pub fn unheld_for(&self, now: Instant, on_the_desktop: &[S]) -> Option<Duration> {
        (!self.held(on_the_desktop)).then(|| self.still_for(now))
    }

    /// How long the desk goes without input before the screens blank, or
    /// `None` for never.
    pub fn blank_after(&self) -> Option<Duration> {
        self.blank_after
    }

    /// How long the desk has gone without input as of `now`.
    pub fn still_for(&self, now: Instant) -> Duration {
        now.duration_since(self.stirred_at)
    }

    /// Whether input after `still` is worth a log line: the desk sat still
    /// at least half its shortest timeout, so the input held off a blank or
    /// lock that was getting close.
    pub fn worth_noting(&self, still: Duration) -> bool {
        [self.blank_after, self.lock_after]
            .into_iter()
            .flatten()
            .min()
            .is_some_and(|soonest| still >= soonest / 2)
    }

    /// Records input. `Some` only when this lights a dark desktop.
    pub fn stirred(&mut self, now: Instant) -> Option<Blanking> {
        self.stirred_at = now;
        self.locked_at = None;
        let was = self.stage;
        self.stage = Stage::Lit;
        match was {
            Stage::Lit => None,
            Stage::Dark => Some(Blanking::ComeBack),
        }
    }

    /// Handles the timer firing. `Some` only when this darkens the desktop.
    ///
    /// It never relights: only [`Idle::stirred`] and the inhibitor methods do.
    pub fn elapsed(&mut self, now: Instant, on_the_desktop: &[S]) -> Option<Blanking> {
        if self.stage == Stage::Dark {
            None
        } else {
            self.settle(now, on_the_desktop)
        }
    }

    /// Whether the desktop should lock now: `true` once for each spell
    /// without input that outlasts `idle.lock_after_seconds`.
    ///
    /// Inhibitors hold it off as they hold off blanking, and releasing the
    /// last one after the timeout locks at once. Called after every client
    /// dispatch, so it lists the desktop only once the timeout has passed.
    pub fn lock_due(&mut self, now: Instant, on_the_desktop: impl FnOnce() -> Vec<S>) -> bool {
        let due = self.lock_to_come(now) && !self.held(&on_the_desktop());
        if due {
            self.locked_at = Some(now);
        }
        due
    }

    /// Whether the lock timeout has passed and [`Idle::lock_due`] has not
    /// fired since the last input.
    fn lock_to_come(&self, now: Instant) -> bool {
        self.locked_at.is_none()
            && self
                .lock_after
                .is_some_and(|lock_after| now.duration_since(self.stirred_at) >= lock_after)
    }

    /// Adds an inhibitor. `Some` only when this lights a dark desktop.
    pub fn inhibited_by(
        &mut self,
        inhibitor: S,
        now: Instant,
        on_the_desktop: &[S],
    ) -> Option<Blanking> {
        self.holds.inhibitors.push(inhibitor);
        self.settle(now, on_the_desktop)
    }

    /// Removes one inhibitor on `inhibitor`'s surface. `Some` only when this
    /// darkens the desktop, which a lock to come puts off. See [`Idle::due`].
    ///
    /// An unknown inhibitor (taken while no timeout was set) changes nothing.
    pub fn uninhibited_by(
        &mut self,
        inhibitor: &S,
        now: Instant,
        on_the_desktop: &[S],
    ) -> Option<Blanking> {
        if self.holds.release(inhibitor) {
            self.settle(now, on_the_desktop)
        } else {
            None
        }
    }

    /// Whether applications hold the desktop awake, through the portal or the
    /// screen saver, after that or the windows changed. `Some` only on an
    /// edge.
    ///
    /// These name no surface, so they hold with no window showing. A window
    /// mapping or closing can also start or stop an inhibitor holding, with
    /// no inhibitor request. See `holds`.
    pub fn held_by_applications(
        &mut self,
        held: bool,
        now: Instant,
        on_the_desktop: &[S],
    ) -> Option<Blanking> {
        self.holds.by_applications = held;
        self.settle(now, on_the_desktop)
    }

    /// Whether an agent is using the desktop, after that changed. `Some` only
    /// on an edge.
    ///
    /// The clock starts over when the last one leaves, unlike for the other
    /// holds. An agent leaves whenever it waits on something else, and a
    /// desktop that locked at once would refuse it when it came back.
    pub fn held_by_agents(
        &mut self,
        held: bool,
        now: Instant,
        on_the_desktop: &[S],
    ) -> Option<Blanking> {
        if self.holds.by_agents && !held {
            self.stirred_at = now;
        }
        self.holds.by_agents = held;
        self.settle(now, on_the_desktop)
    }

    /// Removes inhibitors whose clients are gone.
    ///
    /// Called after every client dispatch, so it returns `None` when nothing
    /// was removed, and lists the desktop only when something was.
    pub fn the_dead_let_go(
        &mut self,
        now: Instant,
        on_the_desktop: impl FnOnce() -> Vec<S>,
    ) -> Option<Blanking> {
        if self.holds.let_go_of_the_dead() {
            self.settle(now, &on_the_desktop())
        } else {
            None
        }
    }

    /// Moves the inhibitors from `previous` into this timer.
    ///
    /// Used when a config reload replaces the timer. Clients do not resend
    /// inhibitors, so dropping them would blank the screen mid-video.
    pub fn takes_over_from(mut self, previous: &mut Idle<S>) -> Idle<S> {
        self.holds = std::mem::take(&mut previous.holds);
        self
    }

    /// Whether the screens ever blank. A desktop that only locks says nothing
    /// to the shell about idleness.
    pub fn blanks(&self) -> bool {
        self.blank_after.is_some()
    }

    /// Whether the screens are off.
    ///
    /// Callers that configure connectors for other reasons (hotplug, reload)
    /// check this so the screens stay dark.
    pub fn dark(&self) -> bool {
        self.stage == Stage::Dark
    }

    /// The delay before the timer should fire again.
    ///
    /// The soonest of the blanking and the lock still to come, so an inhibitor
    /// released between them still acts on time. Never longer than the time
    /// from input to its first check: input resets the clock without re-arming
    /// the timer, so the timer must come round before that input's first
    /// deadline. It is never zero, which would spin the event loop.
    pub fn next_check(&self, now: Instant) -> Duration {
        let first_check = [self.blank_after, self.lock_after]
            .into_iter()
            .flatten()
            .min()
            .expect("only a clock that times out is checked");
        let blanking_to_come = match self.stage {
            Stage::Lit => self.darkens_at(),
            Stage::Dark => None,
        };
        let locking_to_come = self
            .lock_after
            .filter(|_| self.locked_at.is_none())
            .map(|after| self.stirred_at + after);
        [blanking_to_come, locking_to_come]
            .into_iter()
            .flatten()
            .filter(|at| *at > now)
            .min()
            .map_or(first_check, |at| (at - now).min(first_check))
    }

    /// Updates the state and returns the edge, if any.
    fn settle(&mut self, now: Instant, on_the_desktop: &[S]) -> Option<Blanking> {
        let was = self.stage;
        self.stage = self.due(now, on_the_desktop);
        match (was, self.stage) {
            (Stage::Lit, Stage::Lit) | (Stage::Dark, Stage::Dark) => None,
            (Stage::Lit, Stage::Dark) => Some(Blanking::GoDark),
            (Stage::Dark, Stage::Lit) => Some(Blanking::ComeBack),
        }
    }

    /// Where the desktop should stand.
    ///
    /// An inhibitor vetoes the result instead of resetting or pausing the
    /// timer. So an inhibitor added while dark relights at once, and removing
    /// the last one after the timeout darkens at once. See
    /// [`holds`].
    ///
    /// A lit desktop whose lock is due stays lit until [`Idle::lock_due`]
    /// fires, so the lock screen is drawn first. A dark one stays dark through
    /// its lock.
    fn due(&self, now: Instant, on_the_desktop: &[S]) -> Stage {
        let timed_out = match self.stage {
            Stage::Dark => true,
            Stage::Lit => !self.lock_to_come(now) && self.darkens_at().is_some_and(|at| now >= at),
        };
        if timed_out && !self.held(on_the_desktop) {
            Stage::Dark
        } else {
            Stage::Lit
        }
    }

    /// When the screens go dark if nothing stirs or holds them, or `None` for
    /// screens that never blank.
    ///
    /// No sooner than [`LOCK_SCREEN_DRAWS_WITHIN`] after the lock, so the shell
    /// has drawn its lock screen. A monitor can show the last frame it drew
    /// when it lights again.
    fn darkens_at(&self) -> Option<Instant> {
        self.blank_after.map(|blank_after| {
            let timeout = self.stirred_at + blank_after;
            self.locked_at.map_or(timeout, |locked_at| {
                timeout.max(locked_at + LOCK_SCREEN_DRAWS_WITHIN)
            })
        })
    }

    /// How many inhibitors are held, whether or not they hold.
    pub fn inhibitors(&self) -> usize {
        self.holds.inhibitors.len()
    }

    /// The inhibitors holding the desktop awake. See [`holds`].
    ///
    /// Portal inhibitors are not among them: the portal reports those itself.
    pub fn holding<'a>(&'a self, on_the_desktop: &'a [S]) -> impl Iterator<Item = &'a S> {
        self.holds.holding(on_the_desktop)
    }

    /// Whether anything holds the desktop awake.
    fn held(&self, on_the_desktop: &[S]) -> bool {
        self.holds.held(on_the_desktop)
    }
}

/// Whether an inhibitor blocks blanking.
///
/// Its client must be alive ([`StillThere`]) and its surface must have a
/// window in `on_the_desktop`. The protocol leaves unmapped surfaces to the
/// compositor, and an invisible inhibitor would keep screens on with no
/// visible cause.
fn holds<S: StillThere + PartialEq>(inhibitor: &S, on_the_desktop: &[S]) -> bool {
    inhibitor.still_there() && on_the_desktop.contains(inhibitor)
}

/// Whether `request` is input the engine read from this computer's own
/// devices. Emulated input takes other requests, except on a headless desk,
/// where the engine reads it too.
pub fn from_this_computer(request: &ClientRequest, engine_takes_input: bool) -> bool {
    matches!(request, ClientRequest::Activity { .. }) && !engine_takes_input
}

/// The input this request is, named for the log, or `None` for a request
/// that is not user input. Input resets the idle timer.
///
/// The chrome forwards all input, so every user action arrives here. The match
/// is exhaustive so each new request gets an explicit decision.
///
/// `PointerLeave` does not count: a window moving under a still pointer sends
/// it too, and a real hand also sends motion. Nor does motion that did not
/// move: see [`ClientRequest::PointerMotion`]'s `moved`. Requests the shell makes on its
/// own behalf do not count either, or a repainting clock would keep the
/// screens on.
///
/// With `ignore_pointer_motion` (`idle.ignore_pointer_motion`) pointer motion
/// does not count either. Nor does browser input that may be motion, as from an
/// engine that names no kind.
pub fn somebody_is_here(
    request: &ClientRequest,
    ignore_pointer_motion: bool,
) -> Option<&'static str> {
    let motion = |named| (!ignore_pointer_motion).then_some(named);
    match request {
        ClientRequest::Key { .. } => Some("a key"),
        // The browser's own input.
        ClientRequest::Activity { kind, .. } => {
            const NAMED: &str = "input the browser saw";
            match kind {
                Some(ActivityKind::Key | ActivityKind::Pointer | ActivityKind::Touch) => {
                    Some(NAMED)
                }
                Some(ActivityKind::PointerMotion | ActivityKind::Other) | None => motion(NAMED),
            }
        }
        ClientRequest::PointerButton { .. } => Some("a click"),
        ClientRequest::PointerAxis { .. } => Some("a scroll"),
        ClientRequest::PointerPinch { .. } => Some("a pinch"),
        ClientRequest::PointerSwipe { .. } => Some("a swipe"),
        ClientRequest::PointerHold { .. } => Some("a hold"),
        ClientRequest::Touch { .. } => Some("a touch"),
        ClientRequest::Drag { .. } => Some("a drag"),
        ClientRequest::PointerLeave
        | ClientRequest::GestureOwnerGone { .. }
        | ClientRequest::TouchOwnerGone { .. }
        | ClientRequest::DragContents { .. }
        | ClientRequest::DragOwnerGone
        | ClientRequest::KeyboardFocus { .. }
        | ClientRequest::SetOutputScale { .. }
        | ClientRequest::SetOutputSize { .. }
        | ClientRequest::SetAppBounds { .. }
        | ClientRequest::SetWindowStates { .. }
        | ClientRequest::AddVirtualMonitor { .. }
        | ClientRequest::RemoveVirtualMonitor { .. }
        | ClientRequest::ResizeVirtualMonitor { .. }
        // A command, maybe a script's, not a hand.
        | ClientRequest::ConfigureDisplay { .. }
        | ClientRequest::ChangeConfig { .. }
        // A key or a click, which already counted.
        | ClientRequest::SelectKeymap { .. }
        // The touch on the keyboard, which already counted.
        | ClientRequest::ClaimScreenKeyboard { .. }
        | ClientRequest::TypeOnScreen { .. }
        | ClientRequest::SwitchShortcutsInhibitor { .. }
        | ClientRequest::SetWhitePoint { .. }
        // Turning the screens off is not a hand stirring.
        | ClientRequest::PowerDisplays {
            power: DisplayPower::Asleep,
            ..
        }
        | ClientRequest::CloseApp { .. }
        | ClientRequest::Spawn { .. }
        | ClientRequest::ChromeHello { .. }
        // Clients can copy without input, and a real Ctrl+C was already
        // counted as a `Key`. Clipboard history picks, like the other shell
        // actions below, come from clicks on the shell's own page, which do
        // not pass through here.
        | ClientRequest::ClipboardCopied { .. }
        | ClientRequest::CopyClipboardEntry { .. }
        | ClientRequest::RemoveClipboardEntry { .. }
        | ClientRequest::ActivateTrayItem { .. }
        | ClientRequest::TrayMenuClicked { .. }
        | ClientRequest::DismissNotifications { .. }
        | ClientRequest::InvokeNotificationAction { .. }
        | ClientRequest::ReplyToNotification { .. }
        | ClientRequest::AnswerPortalRequest { .. }
        // The browser sends `Activity` for the same input.
        | ClientRequest::DeskPointer { .. }
        | ClientRequest::TextInput { .. }
        | ClientRequest::KeyForInputMethod { .. }
        | ClientRequest::ScreenReaderKey { .. }
        // A page's pointer changing under a still hand, or the same input.
        | ClientRequest::DeskCursor { .. }
        // An application, not a person.
        | ClientRequest::HeldAwakeByThePortal { .. }
        // An agent, on its own seat.
        | ClientRequest::AgentInput { .. }
        | ClientRequest::AgentPageReached { .. }
        | ClientRequest::AgentsAreIn { .. }
        | ClientRequest::AgentGone { .. }
        | ClientRequest::AskForWindow { .. }
        | ClientRequest::AskUnanswered { .. }
        // The browser saw the person's input, and sent `Activity` for it.
        | ClientRequest::PersonInAgentsWindow { .. }
        // The shell's, on a button the person pressed, which the engine
        // already counted.
        | ClientRequest::TakeOver { .. }
        | ClientRequest::GiveBack { .. }
        | ClientRequest::AnswerAgent { .. }
        | ClientRequest::HeldAwakeByTheScreenSaver { .. }
        // The lock chord landed on the shell, and locking must not light the
        // screens.
        | ClientRequest::Lock
        // A page, not a hand.
        | ClientRequest::IdleWatched => None,
        // The browser restates a still pointer after a window changes, and
        // turning the screens off changes them.
        ClientRequest::PointerMotion { moved: false, .. } => None,
        ClientRequest::PointerMotion { moved: true, .. } => motion("the pointer moving"),
        // Sent only for a hand on the mouse, never for a still pointer.
        ClientRequest::PointerRelative { .. } => motion("the pointer moving"),
        // The page answering a game's ask, not a hand.
        ClientRequest::PointerConstrained { .. } => None,
        // The lock screen's own field forwards no `Key`s, so an unlock attempt
        // is the only sign someone is typing. Lighting on any attempt lets the
        // user see a rejection.
        ClientRequest::Unlock { .. } => Some("an unlock attempt"),
        // Somebody asked for the screens, as a key would light them.
        ClientRequest::PowerDisplays {
            power: DisplayPower::Awake,
            ..
        } => Some("a wake"),
        // A theme change is the shell redrawing itself.
        ClientRequest::TurnTheWindows { .. } | ClientRequest::ThemeCaptured { .. } => None,
    }
}

/// Whether a report of `displays`, after one of `before`, may bring a lit
/// monitor.
///
/// Turning a connector off makes the engine report its monitors again,
/// unchanged.
pub fn arrives_lit(before: &[Display], displays: &[Display]) -> bool {
    before != displays
}

/// The connector list that turns every display off.
///
/// - Built from the engine's `displays`, not `scanout`, which omits monitors no
///   profile names; an omitted connector stays lit.
/// - Keeps the engine's origins, so nothing moves.
/// - Keeps each connector's transform and scale from `scanout`, so the page is
///   not laid out again on blank and wake.
/// - Must not be sent when empty: the engine reads an empty list as "light
///   what the hardware reports". See
///   [`Engine::configure_displays`](crate::engine::Engine::configure_displays).
///   `displays` is empty only in a nested run, whose screens belong to the
///   host.
pub fn darkened(displays: &[Display], scanout: &[Connector]) -> Vec<Connector> {
    displays
        .iter()
        .map(|display| {
            let drawn = scanout.iter().find(|connector| connector.id == display.id);
            Connector {
                id: display.id,
                enabled: false,
                origin: display.position,
                transform: drawn.map_or(DisplayTransform::Normal, |connector| connector.transform),
                scale: drawn.map_or(1.0, |connector| connector.scale),
                // The pointer cannot enter a dark screen.
                desk: None,
                mode: None,
                refresh_mhz: None,
                adaptive_sync: false,
                hdr: false,
                sdr_white: domicile_config::DEFAULT_SDR_WHITE,
            }
        })
        .collect()
}

/// The idle message for the shell.
///
/// Takes the state, not a [`Blanking`] edge, so it also serves a page that
/// reloads while dark. See [`HostMessage::Idle`] for what a shell may do with
/// it.
pub fn announced(nobody_is_here: bool) -> HostMessage {
    HostMessage::Idle {
        idle: nobody_is_here,
    }
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;
    use std::rc::Rc;
    use std::time::{Duration, Instant};

    use domicile_host::system::DisplayPower;
    use domicile_protocol::pinch::Pinch;
    use domicile_protocol::swipe::{Hold, Swipe};
    use domicile_protocol::touch::Touch;
    use domicile_protocol::{
        ActivityKind, DisplayTransform, HostMessage, Passphrase, PortalAnswer, TrayAction,
    };

    use super::{
        announced, arrives_lit, darkened, from_this_computer, somebody_is_here, Blanking, Idle,
        StillThere,
    };
    use crate::client_requests::ClientRequest;
    use crate::engine::{AdaptiveSync, Clipboard, Connector, Display};
    use crate::lock::LOCK_SCREEN_DRAWS_WITHIN;
    use crate::tray::TokenHanded;
    use domicile_config::IdleConfig;

    const AFTER: Duration = Duration::from_secs(600);

    /// A fake inhibitor: a surface and a flag for whether its client is alive.
    #[derive(Clone)]
    struct Inhibitor {
        surface: u32,
        client: Rc<Cell<bool>>,
    }

    impl Inhibitor {
        fn on(surface: u32) -> Inhibitor {
            Inhibitor {
                surface,
                client: Rc::new(Cell::new(true)),
            }
        }

        fn the_client_died(&self) {
            self.client.set(false);
        }
    }

    impl StillThere for Inhibitor {
        fn still_there(&self) -> bool {
            self.client.get()
        }
    }

    /// Inhibitors are equal when they name the same surface, since a destroy
    /// names only the surface.
    impl PartialEq for Inhibitor {
        fn eq(&self, other: &Inhibitor) -> bool {
            self.surface == other.surface
        }
    }

    /// A timer that blanks after [`AFTER`], starting at `start`.
    fn desk(start: Instant) -> Idle<Inhibitor> {
        Idle::after(
            &IdleConfig {
                blank_after_seconds: Some(AFTER.as_secs()),
                ..IdleConfig::default()
            },
            start,
        )
    }

    /// A timer that locks after `lock_after` and blanks after `blank_after`,
    /// if at all, starting at `start`.
    fn locking_desk(
        blank_after: Option<Duration>,
        lock_after: Duration,
        start: Instant,
    ) -> Idle<Inhibitor> {
        Idle::after(
            &IdleConfig {
                blank_after_seconds: blank_after.map(|after| after.as_secs()),
                lock_after_seconds: Some(lock_after.as_secs()),
                ..IdleConfig::default()
            },
            start,
        )
    }

    /// A desktop with a window on `surface`.
    fn showing(surface: u32) -> [Inhibitor; 1] {
        [Inhibitor::on(surface)]
    }

    /// A desktop with no windows on it.
    const SHOWING_NOTHING: &[Inhibitor] = &[];

    fn monitor(id: i64, position: (i32, i32)) -> Display {
        Display {
            id,
            description: String::new(),
            connector: String::new(),
            position,
            size: (1920, 1080),
            physical_mm: (600, 340),
            refresh_mhz: 60_000,
            modes: Vec::new(),
            adaptive_sync: AdaptiveSync::Unsupported,
            hdr: Default::default(),
        }
    }

    #[test]
    fn a_desktop_that_states_no_timeout_keeps_time_only_for_its_shell() {
        // A shell's idle watches need the clock and the inhibitors even on a
        // desk that never blanks or locks on its own.
        let start = Instant::now();
        let mut idle = Idle::<Inhibitor>::after(&IdleConfig::default(), start);
        assert!(!idle.times_out());
        assert_eq!(idle.elapsed(start + AFTER, SHOWING_NOTHING), None);
        assert!(!idle.lock_due(start + AFTER, || SHOWING_NOTHING.to_vec()));
        assert_eq!(idle.unheld_for(start + AFTER, SHOWING_NOTHING), Some(AFTER));
    }

    #[test]
    fn an_inhibitor_holds_the_shells_watches_as_it_holds_blanking() {
        let start = Instant::now();
        let mut idle = Idle::<Inhibitor>::after(&IdleConfig::default(), start);
        idle.inhibited_by(Inhibitor::on(1), start, &showing(1));
        assert_eq!(idle.unheld_for(start + AFTER, &showing(1)), None);

        idle.uninhibited_by(&Inhibitor::on(1), start + AFTER, &showing(1));
        assert_eq!(
            idle.unheld_for(start + AFTER, &showing(1)),
            Some(AFTER),
            "let go after the time: due at once"
        );
    }

    #[test]
    fn input_starts_the_shells_watches_over() {
        let start = Instant::now();
        let mut idle = desk(start);
        idle.stirred(start + AFTER);
        assert_eq!(
            idle.unheld_for(start + AFTER, SHOWING_NOTHING),
            Some(Duration::ZERO)
        );
    }

    #[test]
    fn a_desktop_that_only_locks_has_a_clock_and_never_goes_dark() {
        let start = Instant::now();
        let mut idle = locking_desk(None, AFTER, start);
        assert_eq!(idle.next_check(start), AFTER);
        assert!(!idle.lock_due(start + AFTER / 2, || SHOWING_NOTHING.to_vec()));
        assert!(idle.lock_due(start + AFTER, || SHOWING_NOTHING.to_vec()));
        assert_eq!(idle.elapsed(start + AFTER * 2, SHOWING_NOTHING), None);
        assert!(!idle.dark());
    }

    #[test]
    fn a_desktop_that_only_blanks_never_locks_on_its_own() {
        let start = Instant::now();
        let mut idle = desk(start);
        idle.elapsed(start + AFTER, SHOWING_NOTHING);
        assert!(!idle.lock_due(start + AFTER * 10, || SHOWING_NOTHING.to_vec()));
    }

    #[test]
    fn the_lock_comes_once_for_each_spell_without_input() {
        // Shutting a locked desk again would redraw the lock screen.
        let start = Instant::now();
        let mut idle = locking_desk(None, AFTER, start);
        assert!(idle.lock_due(start + AFTER, || SHOWING_NOTHING.to_vec()));
        assert!(!idle.lock_due(start + AFTER * 2, || SHOWING_NOTHING.to_vec()));

        let back = start + AFTER * 3;
        idle.stirred(back);
        assert!(!idle.lock_due(back + AFTER / 2, || SHOWING_NOTHING.to_vec()));
        assert!(idle.lock_due(back + AFTER, || SHOWING_NOTHING.to_vec()));
    }

    #[test]
    fn a_lock_sooner_than_blanking_locks_a_lit_desktop_then_blanks_it() {
        let start = Instant::now();
        let lock_after = AFTER / 2;
        let mut idle = locking_desk(Some(AFTER), lock_after, start);
        assert_eq!(idle.next_check(start), lock_after);

        assert_eq!(idle.elapsed(start + lock_after, SHOWING_NOTHING), None);
        assert!(idle.lock_due(start + lock_after, || SHOWING_NOTHING.to_vec()));
        assert_eq!(idle.next_check(start + lock_after), AFTER - lock_after);
        assert_eq!(
            idle.elapsed(start + AFTER, SHOWING_NOTHING),
            Some(Blanking::GoDark)
        );
    }

    #[test]
    fn a_lock_at_the_blanking_timeout_is_drawn_before_the_screens_go_dark() {
        // A monitor can show the last frame it drew when it lights again, so
        // that frame must be the lock screen.
        let start = Instant::now();
        let mut idle = locking_desk(Some(AFTER), AFTER, start);
        assert!(idle.lock_due(start + AFTER, || SHOWING_NOTHING.to_vec()));
        assert_eq!(idle.elapsed(start + AFTER, SHOWING_NOTHING), None);
        assert_eq!(idle.next_check(start + AFTER), LOCK_SCREEN_DRAWS_WITHIN);
        assert_eq!(
            idle.elapsed(start + AFTER + LOCK_SCREEN_DRAWS_WITHIN, SHOWING_NOTHING),
            Some(Blanking::GoDark)
        );
    }

    #[test]
    fn a_lock_later_than_blanking_locks_a_dark_desktop() {
        let start = Instant::now();
        let lock_after = AFTER * 2;
        let mut idle = locking_desk(Some(AFTER), lock_after, start);
        assert_eq!(
            idle.elapsed(start + AFTER, SHOWING_NOTHING),
            Some(Blanking::GoDark)
        );
        assert!(!idle.lock_due(start + AFTER, || SHOWING_NOTHING.to_vec()));
        assert_eq!(idle.next_check(start + AFTER), lock_after - AFTER);
        assert!(idle.lock_due(start + lock_after, || SHOWING_NOTHING.to_vec()));
    }

    #[test]
    fn input_after_the_first_timeout_is_checked_on_by_its_own_first_deadline() {
        // Input does not arm the timer again, so a check a whole second
        // timeout away would come long after that input's first deadline.
        let start = Instant::now();
        let sooner = AFTER / 10;

        let mut locks_first = locking_desk(Some(AFTER), sooner, start);
        assert!(locks_first.lock_due(start + sooner, || SHOWING_NOTHING.to_vec()));
        assert_eq!(locks_first.next_check(start + sooner), sooner);

        let mut blanks_first = locking_desk(Some(sooner), AFTER, start);
        assert_eq!(
            blanks_first.elapsed(start + sooner, SHOWING_NOTHING),
            Some(Blanking::GoDark)
        );
        assert_eq!(blanks_first.next_check(start + sooner), sooner);
    }

    #[test]
    fn a_film_holds_the_lock_off_and_its_end_locks_at_once() {
        // The same veto as for blanking: nobody touching a desk playing a
        // video is still watching it.
        let start = Instant::now();
        let mut idle = locking_desk(None, AFTER, start);
        let film = Inhibitor::on(1);
        idle.inhibited_by(film.clone(), start, &showing(1));
        assert!(!idle.lock_due(start + AFTER, || showing(1).to_vec()));

        idle.uninhibited_by(&film, start + AFTER * 2, &showing(1));
        assert!(idle.lock_due(start + AFTER * 2, || showing(1).to_vec()));
    }

    #[test]
    fn a_film_ending_after_both_timeouts_locks_before_the_screens_go_dark() {
        // The lock screen must be drawn before the monitors go off, as when
        // the timer locks.
        let start = Instant::now();
        let mut idle = locking_desk(Some(AFTER), AFTER * 2, start);
        let film = Inhibitor::on(1);
        idle.inhibited_by(film.clone(), start, &showing(1));

        let ended = start + AFTER * 3;
        assert_eq!(idle.uninhibited_by(&film, ended, &showing(1)), None);
        assert!(idle.lock_due(ended, || showing(1).to_vec()));
        assert_eq!(idle.next_check(ended), LOCK_SCREEN_DRAWS_WITHIN);
        assert_eq!(
            idle.elapsed(ended + LOCK_SCREEN_DRAWS_WITHIN, &showing(1)),
            Some(Blanking::GoDark)
        );
    }

    #[test]
    fn a_dark_desktop_stays_dark_as_it_locks() {
        // A window closing settles the screens before and after the lock.
        let start = Instant::now();
        let lock_after = AFTER * 2;
        let mut idle = locking_desk(Some(AFTER), lock_after, start);
        idle.elapsed(start + AFTER, SHOWING_NOTHING);

        let locks = start + lock_after;
        assert_eq!(
            idle.held_by_applications(false, locks, SHOWING_NOTHING),
            None
        );
        assert!(idle.lock_due(locks, || SHOWING_NOTHING.to_vec()));
        assert_eq!(
            idle.held_by_applications(false, locks, SHOWING_NOTHING),
            None
        );
        assert!(idle.dark());
    }

    #[test]
    fn a_desktop_still_inside_its_timeout_stays_lit() {
        let start = Instant::now();
        let mut idle = desk(start);
        assert_eq!(
            idle.elapsed(start + AFTER - Duration::from_millis(1), SHOWING_NOTHING),
            None
        );
        assert!(!idle.dark());
    }

    #[test]
    fn a_desktop_nobody_touched_for_the_whole_timeout_goes_dark() {
        let start = Instant::now();
        let mut idle = desk(start);
        assert_eq!(
            idle.elapsed(start + AFTER, SHOWING_NOTHING),
            Some(Blanking::GoDark)
        );
        assert!(idle.dark());
    }

    #[test]
    fn a_desktop_that_is_already_dark_is_not_darkened_again() {
        // Each edge costs a modeset, so repeats must not be reported.
        let start = Instant::now();
        let mut idle = desk(start);
        idle.elapsed(start + AFTER, SHOWING_NOTHING);
        assert_eq!(idle.elapsed(start + AFTER * 2, SHOWING_NOTHING), None);
        assert!(idle.dark());
    }

    #[test]
    fn a_key_at_the_last_moment_puts_the_timeout_back() {
        let start = Instant::now();
        let mut idle = desk(start);
        let stirred = start + AFTER - Duration::from_millis(1);
        assert_eq!(idle.stirred(stirred), None);
        assert_eq!(
            idle.elapsed(start + AFTER, SHOWING_NOTHING),
            None,
            "the deadline moved with the key"
        );
        assert_eq!(
            idle.elapsed(stirred + AFTER, SHOWING_NOTHING),
            Some(Blanking::GoDark)
        );
    }

    #[test]
    fn the_next_input_lights_a_dark_desktop_back_up() {
        let start = Instant::now();
        let mut idle = desk(start);
        idle.elapsed(start + AFTER, SHOWING_NOTHING);
        assert_eq!(idle.stirred(start + AFTER * 2), Some(Blanking::ComeBack));
        assert!(!idle.dark());
    }

    #[test]
    fn a_desktop_somebody_is_already_at_is_not_relit_on_every_keystroke() {
        // Otherwise every key would cost a modeset.
        let start = Instant::now();
        let mut idle = desk(start);
        assert_eq!(idle.stirred(start + Duration::from_secs(1)), None);
        assert_eq!(idle.stirred(start + Duration::from_secs(2)), None);
    }

    #[test]
    fn a_lit_desktop_is_asked_again_when_its_timeout_would_be_up() {
        let start = Instant::now();
        let idle = desk(start);
        assert_eq!(
            idle.next_check(start + Duration::from_secs(60)),
            AFTER - Duration::from_secs(60)
        );
    }

    #[test]
    fn a_dark_desktop_is_asked_no_more_often_than_a_timeout() {
        // Only input can relight a dark desktop, so the timer just stays
        // armed at one wake per timeout.
        let start = Instant::now();
        let mut idle = desk(start);
        idle.elapsed(start + AFTER, SHOWING_NOTHING);
        assert_eq!(idle.next_check(start + AFTER), AFTER);
    }

    #[test]
    fn a_film_playing_holds_a_desktop_nobody_is_touching_awake() {
        // Watching a video produces no input.
        let start = Instant::now();
        let mut idle = desk(start);
        assert_eq!(
            idle.inhibited_by(Inhibitor::on(1), start, &showing(1)),
            None,
            "a desk somebody is at is already lit"
        );
        assert_eq!(idle.elapsed(start + AFTER, &showing(1)), None);
        assert!(!idle.dark());
    }

    #[test]
    fn a_film_starting_on_a_dark_desk_brings_the_screens_back() {
        // A video started on a dark screen relights it without input.
        let start = Instant::now();
        let mut idle = desk(start);
        idle.elapsed(start + AFTER, &showing(1));
        assert_eq!(
            idle.inhibited_by(Inhibitor::on(1), start + AFTER, &showing(1)),
            Some(Blanking::ComeBack)
        );
        assert!(!idle.dark());
    }

    #[test]
    fn the_desk_goes_dark_when_the_film_ends_rather_than_waiting_for_a_hand() {
        // The desktop was idle throughout, so it darkens now, not a timeout
        // later.
        let start = Instant::now();
        let mut idle = desk(start);
        let film = Inhibitor::on(1);
        idle.inhibited_by(film.clone(), start, &showing(1));
        idle.elapsed(start + AFTER, &showing(1));
        assert_eq!(
            idle.uninhibited_by(&film, start + AFTER * 2, &showing(1)),
            Some(Blanking::GoDark)
        );
        assert!(idle.dark());
    }

    #[test]
    fn an_inhibitor_let_go_inside_the_timeout_leaves_the_clock_where_it_was() {
        // An inhibitor does not reset the timer, or a short sound would keep
        // the screens on for another full timeout.
        let start = Instant::now();
        let mut idle = desk(start);
        let film = Inhibitor::on(1);
        idle.inhibited_by(film.clone(), start, &showing(1));
        assert_eq!(
            idle.uninhibited_by(&film, start + AFTER / 2, &showing(1)),
            None
        );
        assert_eq!(
            idle.elapsed(start + AFTER, &showing(1)),
            Some(Blanking::GoDark)
        );
    }

    #[test]
    fn a_portal_inhibitor_holds_with_no_window_and_survives_a_reload() {
        // The portal names no surface, so nothing on the desk need show.
        let start = Instant::now();
        let mut idle = desk(start);
        idle.elapsed(start + AFTER, SHOWING_NOTHING);

        assert_eq!(
            idle.held_by_applications(true, start + AFTER, SHOWING_NOTHING),
            Some(Blanking::ComeBack)
        );
        let mut reloaded = desk(start).takes_over_from(&mut idle);
        assert_eq!(reloaded.elapsed(start + AFTER, SHOWING_NOTHING), None);
        assert_eq!(
            reloaded.held_by_applications(false, start + AFTER, SHOWING_NOTHING),
            Some(Blanking::GoDark)
        );
    }

    #[test]
    fn an_agent_holds_the_screens_and_the_lock_until_a_timeout_after_it_leaves() {
        let start = Instant::now();
        let mut idle = locking_desk(Some(AFTER), AFTER, start);
        idle.held_by_agents(true, start, SHOWING_NOTHING);
        let leaves = start + AFTER * 3;
        assert!(!idle.lock_due(leaves, Vec::new));
        assert_eq!(idle.elapsed(leaves, SHOWING_NOTHING), None);
        assert_eq!(idle.unheld_for(leaves, SHOWING_NOTHING), None);

        assert_eq!(idle.held_by_agents(false, leaves, SHOWING_NOTHING), None);

        assert!(!idle.lock_due(leaves, Vec::new), "the clock starts over");
        assert_eq!(idle.next_check(leaves), AFTER);
        assert!(idle.lock_due(leaves + AFTER, Vec::new));
    }

    #[test]
    fn an_agent_lights_a_dark_desktop() {
        let start = Instant::now();
        let mut idle = desk(start);
        idle.elapsed(start + AFTER, SHOWING_NOTHING);
        assert_eq!(
            idle.held_by_agents(true, start + AFTER, SHOWING_NOTHING),
            Some(Blanking::ComeBack)
        );
    }

    #[test]
    fn a_surface_carrying_two_inhibitors_is_let_go_of_twice() {
        // A player and its toolkit may each take one, and a destroy names only
        // the surface, so one destroy must remove only one.
        let start = Instant::now();
        let mut idle = desk(start);
        let film = Inhibitor::on(1);
        idle.inhibited_by(film.clone(), start, &showing(1));
        idle.inhibited_by(film.clone(), start, &showing(1));
        assert_eq!(
            idle.uninhibited_by(&film, start + AFTER, &showing(1)),
            None,
            "the other one still holds"
        );
        assert_eq!(
            idle.uninhibited_by(&film, start + AFTER, &showing(1)),
            Some(Blanking::GoDark)
        );
    }

    #[test]
    fn an_inhibitor_whose_client_died_holds_nothing() {
        // A dead client sends no destroy, so its inhibitor must stop counting
        // on its own.
        let start = Instant::now();
        let mut idle = desk(start);
        let film = Inhibitor::on(1);
        idle.inhibited_by(film.clone(), start, &showing(1));
        film.the_client_died();
        assert_eq!(
            idle.elapsed(start + AFTER, &showing(1)),
            Some(Blanking::GoDark)
        );
    }

    #[test]
    fn an_inhibitor_on_a_surface_this_desktop_shows_no_window_for_holds_nothing() {
        // An inhibitor on a surface with no window would keep the screens on
        // with no visible cause.
        let start = Instant::now();
        let mut idle = desk(start);
        idle.inhibited_by(Inhibitor::on(1), start, SHOWING_NOTHING);
        assert_eq!(
            idle.elapsed(start + AFTER, SHOWING_NOTHING),
            Some(Blanking::GoDark)
        );
        assert!(idle.dark());
    }

    #[test]
    fn only_what_the_engine_read_from_this_computers_devices_is_local() {
        let read = ClientRequest::Activity {
            input: None,
            kind: None,
        };
        assert!(from_this_computer(&read, false));
        // A headless desk's engine reads emulated input too.
        assert!(!from_this_computer(&read, true));
        let emulated = ClientRequest::Key {
            keycode: 30,
            pressed: true,
            modifiers: None,
        };
        assert!(!from_this_computer(&emulated, false));
    }

    #[test]
    fn the_desk_has_been_still_since_the_last_input() {
        let start = Instant::now();
        let mut idle = desk(start);
        let typed = start + Duration::from_secs(30);
        assert_eq!(idle.still_for(typed), typed - start);
        idle.stirred(typed);
        assert_eq!(idle.still_for(start + AFTER), start + AFTER - typed);
    }

    #[test]
    fn input_is_worth_noting_once_the_desk_is_halfway_to_its_timeout() {
        let idle = desk(Instant::now());
        assert!(!idle.worth_noting(AFTER / 2 - Duration::from_millis(1)));
        assert!(idle.worth_noting(AFTER / 2));
    }

    #[test]
    fn the_inhibitors_holding_are_the_live_ones_with_a_window() {
        // A shell names what holds the desktop awake, so it must list only
        // what holds.
        let start = Instant::now();
        let mut idle = desk(start);
        let film = Inhibitor::on(1);
        let crashed = Inhibitor::on(2);
        let showing = [Inhibitor::on(1), Inhibitor::on(2)];
        idle.inhibited_by(film.clone(), start, &showing);
        idle.inhibited_by(crashed.clone(), start, &showing);
        idle.inhibited_by(Inhibitor::on(3), start, &showing);
        crashed.the_client_died();
        let holding: Vec<u32> = idle
            .holding(&showing)
            .map(|inhibitor| inhibitor.surface)
            .collect();
        assert_eq!(holding, vec![1]);
    }

    #[test]
    fn a_window_appearing_under_an_inhibitor_brings_a_dark_desk_back() {
        // An inhibitor taken before its window maps starts holding when the
        // window appears.
        let start = Instant::now();
        let mut idle = desk(start);
        idle.inhibited_by(Inhibitor::on(1), start, SHOWING_NOTHING);
        idle.elapsed(start + AFTER, SHOWING_NOTHING);

        assert_eq!(
            idle.held_by_applications(false, start + AFTER, &showing(1)),
            Some(Blanking::ComeBack)
        );
        assert!(!idle.dark());
    }

    #[test]
    fn the_window_an_inhibitor_was_taken_on_closing_lets_the_screens_go() {
        // The client is alive and sent no destroy, but nothing is visible, so
        // the desktop darkens at once.
        let start = Instant::now();
        let mut idle = desk(start);
        idle.inhibited_by(Inhibitor::on(1), start, &showing(1));
        idle.elapsed(start + AFTER, &showing(1));

        assert_eq!(
            idle.held_by_applications(false, start + AFTER, SHOWING_NOTHING),
            Some(Blanking::GoDark)
        );
        assert!(idle.dark());
    }

    #[test]
    fn the_desk_goes_dark_when_the_client_holding_it_awake_dies() {
        // The compositor checks after each client dispatch, so a crash darkens
        // the desktop without waiting for the timer.
        let start = Instant::now();
        let mut idle = desk(start);
        let film = Inhibitor::on(1);
        idle.inhibited_by(film.clone(), start, &showing(1));
        idle.elapsed(start + AFTER, &showing(1));
        film.the_client_died();
        assert_eq!(
            idle.the_dead_let_go(start + AFTER, || showing(1).to_vec()),
            Some(Blanking::GoDark)
        );
        assert!(idle.dark());
    }

    #[test]
    fn nothing_is_decided_by_an_inhibitor_this_desk_never_had() {
        // Only the timer blanks the screens. Neither a no-op dead-client sweep
        // nor destroying an unknown inhibitor may report an edge. The sweep
        // runs after every client dispatch, so it lists the desktop only when
        // an inhibitor went.
        let start = Instant::now();
        let mut idle = desk(start);

        assert_eq!(
            idle.the_dead_let_go(start + AFTER, || unreachable!("nobody died")),
            None
        );
        assert_eq!(
            idle.uninhibited_by(&Inhibitor::on(1), start + AFTER, SHOWING_NOTHING),
            None
        );
        assert!(!idle.dark());
    }

    #[test]
    fn a_reloaded_clock_goes_on_holding_the_film_the_old_one_was() {
        // Clients do not resend inhibitors on a config reload.
        let start = Instant::now();
        let mut old = desk(start);
        old.inhibited_by(Inhibitor::on(1), start, &showing(1));

        let mut reloaded = desk(start).takes_over_from(&mut old);

        assert_eq!(reloaded.elapsed(start + AFTER, &showing(1)), None);
        assert!(!reloaded.dark());
    }

    #[test]
    fn a_desk_held_awake_past_its_deadline_is_not_asked_again_at_once() {
        // Zero would spin the event loop.
        let start = Instant::now();
        let mut idle = desk(start);
        idle.inhibited_by(Inhibitor::on(1), start, &showing(1));
        assert_eq!(idle.next_check(start + AFTER * 2), AFTER);
    }

    /// Darkening a connector makes the engine report its monitors again.
    /// Darkening them for that report too would never end.
    #[test]
    fn only_a_changed_report_brings_a_monitor_that_is_lit() {
        let panel = monitor(1, (0, 0));
        let docked = [panel.clone(), monitor(2, (1920, 0))];

        assert!(arrives_lit(std::slice::from_ref(&panel), &docked));
        assert!(!arrives_lit(&docked, &docked));
    }

    #[test]
    fn a_dark_desktop_asks_for_every_connector_the_engine_reported_turned_off() {
        // Every connector must be listed: the engine reads an empty list as
        // "light what the hardware reports".
        assert_eq!(
            darkened(&[monitor(3, (0, 0)), monitor(7, (1920, 0))], &[]),
            vec![
                Connector {
                    id: 3,
                    enabled: false,
                    origin: (0, 0),
                    transform: DisplayTransform::Normal,
                    scale: 1.0,
                    desk: None,
                    mode: None,
                    refresh_mhz: None,
                    adaptive_sync: false,
                    hdr: false,
                    sdr_white: domicile_config::DEFAULT_SDR_WHITE,
                },
                Connector {
                    id: 7,
                    enabled: false,
                    origin: (1920, 0),
                    transform: DisplayTransform::Normal,
                    scale: 1.0,
                    desk: None,
                    mode: None,
                    refresh_mhz: None,
                    adaptive_sync: false,
                    hdr: false,
                    sdr_white: domicile_config::DEFAULT_SDR_WHITE,
                },
            ]
        );
    }

    #[test]
    fn a_dark_connector_keeps_the_turn_and_scale_its_window_is_drawn_at() {
        // Dropping them would lay the page out again on blank and on wake.
        let lit = Connector {
            id: 7,
            enabled: true,
            origin: (1920, 0),
            transform: DisplayTransform::Rotate270,
            scale: 1.2,
            desk: None,
            mode: None,
            refresh_mhz: None,
            adaptive_sync: false,
            hdr: false,
            sdr_white: domicile_config::DEFAULT_SDR_WHITE,
        };
        assert_eq!(
            darkened(&[monitor(7, (1920, 0))], &[lit]),
            vec![Connector {
                enabled: false,
                ..lit
            }]
        );
    }

    #[test]
    fn a_desktop_with_no_monitors_read_has_nothing_to_turn_off() {
        // A nested run, where the host's compositor owns the screens.
        assert!(darkened(&[], &[]).is_empty());
    }

    #[test]
    fn the_shell_is_told_where_the_desk_stands_rather_than_which_way_it_went() {
        // Check both directions, since an inversion passes either check alone.
        assert_eq!(announced(true), HostMessage::Idle { idle: true });
        assert_eq!(announced(false), HostMessage::Idle { idle: false });
    }

    #[test]
    fn a_hand_on_the_keyboard_or_the_pointer_is_somebody_here() {
        // Each is named, for the log line that says what woke the clock.
        for (what, named, request) in [
            (
                "a key",
                "a key",
                ClientRequest::Key {
                    keycode: 30,
                    pressed: true,
                    modifiers: None,
                },
            ),
            (
                "the pointer moving over a window",
                "the pointer moving",
                ClientRequest::PointerMotion {
                    app_id: "app-1".into(),
                    x: 4.0,
                    y: 8.0,
                    moved: true,
                },
            ),
            (
                "the pointer turning a game's camera",
                "the pointer moving",
                ClientRequest::PointerRelative {
                    app_id: "app-1".into(),
                    dx: 2.0,
                    dy: 1.0,
                    dx_unaccel: 1.0,
                    dy_unaccel: 0.5,
                },
            ),
            (
                "a click",
                "a click",
                ClientRequest::PointerButton {
                    button: 272,
                    pressed: true,
                },
            ),
            (
                "somebody waking the screens from a terminal",
                "a wake",
                ClientRequest::PowerDisplays {
                    power: DisplayPower::Awake,
                    display: None,
                },
            ),
            (
                "a key typed into a browser window",
                "input the browser saw",
                ClientRequest::Activity {
                    input: Some("KeyPressed".into()),
                    kind: None,
                },
            ),
            (
                "the wheel",
                "a scroll",
                ClientRequest::PointerAxis {
                    dx: 0.0,
                    dy: 1.0,
                    v120_x: 0,
                    v120_y: 120,
                    source: domicile_protocol::PointerAxisSource::Wheel,
                    stop_x: false,
                    stop_y: false,
                },
            ),
        ] {
            assert_eq!(
                somebody_is_here(&request, false),
                Some(named),
                "{what} is somebody at the desk"
            );
        }
    }

    /// What the browser saw, with a log string that names another kind, which
    /// must decide nothing.
    fn browser_saw(kind: Option<ActivityKind>) -> ClientRequest {
        ClientRequest::Activity {
            input: Some(
                if kind == Some(ActivityKind::Key) {
                    "MouseMoved from Logitech USB Receiver"
                } else {
                    "KeyPressed"
                }
                .into(),
            ),
            kind,
        }
    }

    #[test]
    fn a_desk_that_ignores_pointer_motion_counts_none() {
        for request in [
            ClientRequest::PointerMotion {
                app_id: "app-1".into(),
                x: 4.0,
                y: 8.0,
                moved: true,
            },
            ClientRequest::PointerRelative {
                app_id: "app-1".into(),
                dx: 2.0,
                dy: 1.0,
                dx_unaccel: 1.0,
                dy_unaccel: 0.5,
            },
            browser_saw(Some(ActivityKind::PointerMotion)),
            browser_saw(Some(ActivityKind::Other)),
            // An engine that names no kind: it may be motion.
            browser_saw(None),
        ] {
            assert_eq!(somebody_is_here(&request, true), None, "{request:?}");
            assert!(
                somebody_is_here(&request, false).is_some(),
                "{request:?} counts where motion does"
            );
        }
    }

    #[test]
    fn a_desk_that_ignores_pointer_motion_counts_everything_else() {
        for request in [
            ClientRequest::Key {
                keycode: 30,
                pressed: true,
                modifiers: None,
            },
            ClientRequest::Touch {
                owner: 1,
                app_id: "app-1".into(),
                touch: Touch::Down {
                    id: 1,
                    time: 1,
                    x: 4.0,
                    y: 8.0,
                },
            },
            ClientRequest::PointerButton {
                button: 272,
                pressed: true,
            },
            ClientRequest::PointerAxis {
                dx: 0.0,
                dy: 1.0,
                v120_x: 0,
                v120_y: 120,
                source: domicile_protocol::PointerAxisSource::Wheel,
                stop_x: false,
                stop_y: false,
            },
            ClientRequest::PointerPinch {
                owner: 1,
                app_id: "app-1".into(),
                pinch: Pinch::Update {
                    device: 1,
                    time: 1,
                    dx: 0.0,
                    dy: 0.0,
                    scale: 1.1,
                    rotation: 0.0,
                },
            },
            ClientRequest::PointerSwipe {
                owner: 1,
                swipe: Swipe::Update { dx: 1.0, dy: 0.0 },
            },
            ClientRequest::PointerHold {
                owner: 1,
                hold: Hold::End { canceled: false },
            },
            browser_saw(Some(ActivityKind::Key)),
            browser_saw(Some(ActivityKind::Pointer)),
            browser_saw(Some(ActivityKind::Touch)),
            // The way back in whichever engine runs.
            ClientRequest::Unlock {
                passphrase: Passphrase::from("friend"),
            },
            ClientRequest::PowerDisplays {
                power: DisplayPower::Awake,
                display: None,
            },
        ] {
            assert!(somebody_is_here(&request, true).is_some(), "{request:?}");
            assert_eq!(
                somebody_is_here(&request, true),
                somebody_is_here(&request, false)
            );
        }
    }

    #[test]
    fn a_reloaded_clock_takes_up_whether_pointer_motion_counts() {
        let start = Instant::now();
        let mut counting = desk(start);
        assert!(!counting.ignores_pointer_motion());
        let ignoring = Idle::after(
            &IdleConfig {
                ignore_pointer_motion: true,
                ..IdleConfig::default()
            },
            start,
        )
        .takes_over_from(&mut counting);
        assert!(ignoring.ignores_pointer_motion());
    }

    #[test]
    fn what_the_desktop_does_to_itself_is_not_somebody_here() {
        for (what, request) in [
            ("the pointer leaving a window", ClientRequest::PointerLeave),
            (
                "the pointer's place on the desk, which comes with activity",
                ClientRequest::DeskPointer {
                    at: Some((4.0, 8.0)),
                    windows: Vec::new(),
                },
            ),
            (
                "the pointer changing shape over a page",
                ClientRequest::DeskCursor { image: None },
            ),
            (
                "the browser restating a still pointer after a window changed",
                ClientRequest::PointerMotion {
                    app_id: "app-1".into(),
                    x: 4.0,
                    y: 8.0,
                    moved: false,
                },
            ),
            (
                "the chrome handing a window the keyboard",
                ClientRequest::KeyboardFocus {
                    app_id: Some("app-1".into()),
                },
            ),
            (
                "the chrome reporting its density",
                ClientRequest::SetOutputScale {
                    ratio: 2.0,
                    scale: 2,
                },
            ),
            (
                "the chrome reporting its size",
                ClientRequest::SetOutputSize {
                    logical: (1920, 1080),
                },
            ),
            (
                "the page reporting where a window is",
                ClientRequest::SetAppBounds {
                    app_id: "app-1".into(),
                    bounds: domicile_scene::Bounds {
                        min: domicile_scene::Point::new(0.0, 0.0),
                        max: domicile_scene::Point::new(800.0, 600.0),
                    },
                },
            ),
            (
                "the page setting a window's states",
                ClientRequest::SetWindowStates {
                    app_id: "app-1".into(),
                    states: vec![domicile_protocol::WindowState::TiledLeft],
                },
            ),
            (
                "the page warming the monitors",
                ClientRequest::SetWhitePoint {
                    output: None,
                    white_point: domicile_host::white_point::white_point(3400),
                },
            ),
            (
                // The screens go dark; nobody's hand stirred.
                "the screens being put to sleep",
                ClientRequest::PowerDisplays {
                    power: DisplayPower::Asleep,
                    display: None,
                },
            ),
            (
                "a window being closed",
                ClientRequest::CloseApp {
                    app_id: "app-1".into(),
                },
            ),
            (
                "a program being started",
                ClientRequest::Spawn {
                    command: vec!["foot".into()],
                    from: None,
                    answer: None,
                    agent: None,
                },
            ),
            (
                "a page saying hello",
                ClientRequest::ChromeHello { served_by: None },
            ),
            (
                "a client putting something on the clipboard",
                ClientRequest::ClipboardCopied {
                    clipboard: Clipboard::Copy,
                    contents: domicile_host::clipboard::Contents::text("what was copied"),
                    replaced: 0,
                },
            ),
            (
                "the shell putting a copy back on the clipboard",
                ClientRequest::CopyClipboardEntry { entry: 1 },
            ),
            (
                "the shell removing a copy from the clipboard history",
                ClientRequest::RemoveClipboardEntry { entry: 1 },
            ),
            (
                "the shell clicking a tray icon",
                ClientRequest::ActivateTrayItem {
                    id: ":1.9/StatusNotifierItem".into(),
                    action: TrayAction::Primary,
                },
            ),
            (
                "the shell clicking a tray menu entry",
                ClientRequest::TrayMenuClicked {
                    bus: ":1.9".into(),
                    handed: TokenHanded::new().0,
                },
            ),
            (
                "the shell clearing notifications",
                ClientRequest::DismissNotifications { ids: vec![7] },
            ),
            (
                "the shell pressing a notification",
                ClientRequest::InvokeNotificationAction {
                    id: 7,
                    action: "default".into(),
                },
            ),
            (
                "the shell replying to a notification",
                ClientRequest::ReplyToNotification {
                    id: 7,
                    text: "On my way".into(),
                },
            ),
            (
                "the shell answering a dialog",
                ClientRequest::AnswerPortalRequest {
                    id: 1,
                    answer: PortalAnswer::Canceled,
                },
            ),
            ("the shell locking the desk", ClientRequest::Lock),
        ] {
            assert_eq!(
                somebody_is_here(&request, false),
                None,
                "{what} would keep every desktop awake forever"
            );
        }
    }
}

//! Chrome requests that run on the Wayland thread, where the seat and surfaces
//! live, and the order the compositor handles each one in.

use std::time::Instant;

use smithay::backend::input::{Axis, AxisSource, ButtonState};
use smithay::input::pointer::{AxisFrame, MotionEvent};
use smithay::reexports::wayland_protocols::xdg::shell::server::xdg_toplevel;
use smithay::utils::SERIAL_COUNTER;
use smithay::wayland::compositor::with_states;
use smithay::wayland::shell::xdg::ToplevelSurface;
use tracing::{debug, warn};

use domicile_eis::{SeatInput, Seen};
use domicile_host::clipboard::{Contents, Removed};
use domicile_host::system::DisplayPower;
use domicile_host::theme_turnover::{Turnover, CAPTURE_WITHIN};
use domicile_host::white_point::WhitePoint;
use domicile_protocol::{
    InhibitorAction, KeyModifiers, KeymapChoice, Passphrase, PointerAxisSource, PortalAnswer,
    Scale, Theme, TrayAction, WindowState,
};

use crate::activation;
use crate::chrome_hub::announce_open_apps;
use crate::engine::{Clipboard, VirtualDisplay};
use crate::lock::Asked;
use crate::locking::say_what_the_lock_refused;
use crate::spawning::spawn_client;
use crate::surface_commit::window_geometry;
use crate::tray::TokenHanded;
use crate::virtual_monitors::Resized;
use crate::DomicileCompositor;

/// A chrome request that must run on the Wayland thread, where the seat and
/// surfaces live.
///
/// Emulated input from [`domicile_eis`] becomes these too, so it takes the same
/// path and the lock refuses it the same way.
#[derive(Debug, PartialEq)]
pub enum ClientRequest {
    /// Every chrome in `chromes` was told `theme`. Switch the windows once
    /// they have captured. See [`chrome_key`](crate::theme_turnover::chrome_key).
    TurnTheWindows {
        theme: Theme,
        chromes: Vec<usize>,
    },
    /// A chrome's old frame is held for `theme`.
    ThemeCaptured {
        chrome: usize,
        theme: Theme,
    },
    PointerMotion {
        app_id: String,
        x: f64,
        y: f64,
        /// Whether the pointer moved on the screen. See
        /// [`ChromeMessage::PointerMotion`](domicile_protocol::ChromeMessage::PointerMotion).
        moved: bool,
    },
    /// See [`ChromeMessage::PointerRelative`](domicile_protocol::ChromeMessage::PointerRelative).
    PointerRelative {
        app_id: String,
        dx: f64,
        dy: f64,
        dx_unaccel: f64,
        dy_unaccel: f64,
    },
    /// See [`ChromeMessage::PointerConstrained`](domicile_protocol::ChromeMessage::PointerConstrained).
    PointerConstrained {
        app_id: String,
        active: bool,
    },
    PointerLeave,
    PointerPinch {
        owner: usize,
        app_id: String,
        pinch: domicile_protocol::pinch::Pinch,
    },
    /// A touchpad swipe the shell did not bind; see [`crate::swipe`].
    PointerSwipe {
        owner: usize,
        swipe: domicile_protocol::swipe::Swipe,
    },
    /// A touchpad hold the shell did not bind; see [`crate::swipe`].
    PointerHold {
        owner: usize,
        hold: domicile_protocol::swipe::Hold,
    },
    /// The connection that sent a pinch, swipe or hold went away.
    GestureOwnerGone {
        owner: usize,
    },
    Touch {
        owner: usize,
        app_id: String,
        touch: domicile_protocol::touch::Touch,
    },
    TouchOwnerGone {
        owner: usize,
    },
    /// What a page's drag carries; see [`crate::page_drag`].
    DragContents {
        items: Vec<domicile_protocol::drag::DragItem>,
    },
    /// A page's drag over a window.
    Drag {
        app_id: String,
        drag: domicile_protocol::drag::Drag,
    },
    /// A connection that sent a page's drag went away.
    DragOwnerGone,
    /// Somebody used the desk; see [`ChromeMessage::Activity`](domicile_protocol::ChromeMessage::Activity).
    Activity {
        input: Option<String>,
        kind: Option<domicile_protocol::ActivityKind>,
    },
    /// Where the pointer is on the desk; see
    /// [`ChromeMessage::DeskPointer`](domicile_protocol::ChromeMessage::DeskPointer).
    DeskPointer {
        at: Option<(f64, f64)>,
        windows: Vec<domicile_protocol::PointerOverWindow>,
    },
    /// The pointer the engine draws; see
    /// [`ChromeMessage::DeskCursor`](domicile_protocol::ChromeMessage::DeskCursor).
    DeskCursor {
        image: Option<domicile_protocol::CursorImage>,
    },
    PointerButton {
        button: u32,
        pressed: bool,
    },
    PointerAxis {
        dx: f64,
        dy: f64,
        v120_x: i32,
        v120_y: i32,
        source: PointerAxisSource,
        stop_x: bool,
        stop_y: bool,
    },
    Key {
        keycode: u32,
        pressed: bool,
        modifiers: Option<KeyModifiers>,
    },
    /// The browser's focused text field. See [`crate::chrome_editor`].
    TextInput {
        field: domicile_protocol::TextField,
    },
    /// A browser key for the input method. See [`crate::chrome_editor`].
    KeyForInputMethod {
        keycode: u32,
        pressed: bool,
    },
    /// A key a screen reader hears. See [`crate::screen_reader_keys`].
    ScreenReaderKey {
        key: domicile_protocol::ScreenReaderKey,
    },
    KeyboardFocus {
        app_id: Option<String>,
    },
    /// The chrome reported its `devicePixelRatio`.
    ///
    /// `scale` is the integer the output advertises (see
    /// [`crate::scale::output_scale`]). `ratio` is the exact value, needed to
    /// convert the engine's device-pixel `<app>` bounds to logical units.
    SetOutputScale {
        ratio: f64,
        scale: i32,
    },
    /// The chrome's viewport changed. Re-advertise the output at that size.
    SetOutputSize {
        logical: (i32, i32),
    },
    /// The page put the window `app_id` at `bounds`, in desktop logical units.
    SetAppBounds {
        app_id: String,
        bounds: domicile_scene::Bounds,
    },
    /// The page replaced the states it set on window `app_id`. See
    /// [`DomicileCompositor::take_the_shells_states`].
    SetWindowStates {
        app_id: String,
        states: Vec<WindowState>,
    },
    /// A page added a virtual monitor. See [`crate::virtual_monitors`].
    AddVirtualMonitor {
        display: VirtualDisplay,
    },
    /// A page's virtual monitor ended.
    RemoveVirtualMonitor {
        id: i64,
    },
    /// A page resized its virtual monitor in place. See
    /// [`crate::virtual_monitors::resize`].
    ResizeVirtualMonitor {
        id: i64,
        mode: (u32, u32),
        refresh_mhz: u32,
        scale: Scale,
    },
    /// The first page became the on-screen keyboard (`on`), or the last
    /// stopped. `answer` says whether the stand-in connected. See
    /// [`DomicileCompositor::claim_the_screen_keyboard`].
    ClaimScreenKeyboard {
        on: bool,
        answer: crate::configured_displays::Answer,
    },
    /// What a page's on-screen keyboard typed. `answer` says whether an
    /// editor took it. See [`DomicileCompositor::type_on_screen`].
    TypeOnScreen {
        preedit: Option<domicile_protocol::Preedit>,
        commit: Option<String>,
        delete: Option<[u32; 2]>,
        answer: crate::configured_displays::Answer,
    },
    /// The page switched the keymap. See
    /// [`DomicileCompositor::switch_the_keymap`].
    SelectKeymap {
        keymap: KeymapChoice,
    },
    /// The page switched the keyboard window's shortcuts inhibitor. See
    /// [`DomicileCompositor::switch_the_shortcuts_inhibitor`].
    SwitchShortcutsInhibitor {
        action: InhibitorAction,
    },
    /// The page set the white point of `output`, or of every monitor. See
    /// [`crate::gamma`].
    SetWhitePoint {
        output: Option<String>,
        white_point: WhitePoint,
    },
    /// Somebody asked to turn the monitors off or on. See
    /// [`DomicileCompositor::power_the_displays`].
    PowerDisplays {
        power: DisplayPower,
        /// One monitor's `wl_output` name, or `None` for every one.
        display: Option<String>,
    },
    /// `domicile configure-display` asked to change a monitor's setup. See
    /// [`DomicileCompositor::configure_display`].
    ConfigureDisplay {
        display: String,
        change: domicile_protocol::DisplayChange,
        answer: crate::configured_displays::Answer,
    },
    /// Settings or the shell's theme toggle changed the config until the
    /// desktop stops. See [`DomicileCompositor::change_the_config`].
    ChangeConfig {
        change: crate::config_overrides::ConfigChange,
        answer: crate::config_overrides::Answer,
    },
    /// The chrome asked the client of `app_id` to close its window.
    CloseApp {
        app_id: String,
    },
    /// Input for agent session `session`'s own seat, from `domicile pointer
    /// --agent` and the like. `let_go` ends the call. See
    /// [`crate::agent_seats`].
    AgentInput {
        session: u32,
        steps: Vec<crate::agent_seats::AgentStep>,
        let_go: bool,
        answer: crate::configured_displays::Answer,
    },
    /// The browser answered an agent seat's input into its pages. See
    /// [`ChromeMessage::AgentInputReached`](domicile_protocol::ChromeMessage::AgentInputReached).
    AgentPageReached {
        serial: u64,
        window: Option<String>,
        refused: Option<String>,
    },
    /// The user's input reached a browser window an agent seat holds. See
    /// [`ChromeMessage::PersonInAgentsWindow`](domicile_protocol::ChromeMessage::PersonInAgentsWindow).
    PersonInAgentsWindow {
        seat: String,
        window: String,
        keyboard: bool,
    },
    /// Agent session `session` asks the user for window `window`. See
    /// [`ChromeMessage::AskForWindow`](domicile_protocol::ChromeMessage::AskForWindow).
    AskForWindow {
        session: u32,
        /// The call's own mark, which [`ClientRequest::AskUnanswered`]
        /// names.
        call: u64,
        window: String,
        why: String,
        answer: crate::configured_displays::Answer,
    },
    /// Agent session `session` stopped waiting for the user to answer its
    /// ask. `done` is told once the shell stops showing it.
    AskUnanswered {
        session: u32,
        call: u64,
        done: crate::configured_displays::Answer,
    },
    /// The user answered an agent seat's ask for a window. See
    /// [`ChromeMessage::AnswerAgent`](domicile_protocol::ChromeMessage::AnswerAgent).
    AnswerAgent {
        seat: String,
        window: String,
        hand_over: bool,
    },
    /// The first agent came in, or the last one left. From the thread it asked
    /// on; see [`DomicileCompositor::agents_are_in`].
    AgentsAreIn {
        any: bool,
    },
    /// Agent session `session` ended, and its seat with it.
    AgentGone {
        session: u32,
    },
    /// The shell took window `app_id` from the agent holding it. See
    /// [`ChromeMessage::TakeOver`](domicile_protocol::ChromeMessage::TakeOver).
    TakeOver {
        app_id: String,
    },
    /// The shell gave window `app_id` back to agents.
    GiveBack {
        app_id: String,
    },
    /// The chrome, or `domicile exec`, asked to start a program.
    ///
    /// Handled here because the lock state lives here, and a locked desktop
    /// refuses spawns. See [`crate::lock::refused`]. With an `answer` the
    /// asker hears why it did not start; without one the person is told.
    Spawn {
        command: Vec<String>,
        /// Where the chrome said the launch started, for the window that
        /// answers its activation token.
        from: Option<String>,
        answer: Option<crate::configured_displays::Answer>,
        /// The agent session it is started for, whose seat holds its
        /// windows. See [`DomicileCompositor::agents_window_appeared`].
        agent: Option<u32>,
    },
    /// A chrome's page said `hello`. It holds no pixels yet.
    ///
    /// `served_by` is the peer process of the connection, which is the browser
    /// process. A new pid means the engine was replaced, not just reloaded. See
    /// [`crate::which_engine`].
    ChromeHello {
        served_by: Option<i32>,
    },
    /// A client's copy, read from its pipe.
    ///
    /// Sent by the reader thread, not a chrome, because a client may write
    /// slowly and the Wayland thread must not wait. See
    /// [`DomicileCompositor::read_what_was_copied`].
    ClipboardCopied {
        clipboard: Clipboard,
        contents: Contents,
        /// See [`Selections::replaced`](crate::selections::Selections::replaced).
        replaced: u64,
    },
    /// The shell picked a clipboard history entry. Make it the seat's
    /// selection.
    ///
    /// The compositor owns this selection, so the entry stays pasteable after
    /// its original client exits.
    CopyClipboardEntry {
        entry: u32,
    },
    /// The shell removed a clipboard history entry. Removing the current one
    /// empties the seat's clipboard.
    RemoveClipboardEntry {
        entry: u32,
    },
    /// The shell clicked a tray icon. Routed through this thread so a locked
    /// desktop can refuse it. See [`crate::lock::refused`].
    ActivateTrayItem {
        id: String,
        action: TrayAction,
    },
    /// The shell's system call clicked an entry of the tray menu on `bus`,
    /// such as "Show Slack". Gets the item a token, as an icon click does.
    /// The call waits for `handed` to drop, so the app holds the token before
    /// it hears the click. Routed here so a locked desktop can refuse it.
    TrayMenuClicked {
        bus: String,
        handed: TokenHanded,
    },
    /// The shell dismissed notifications. Routed here so a locked desktop can
    /// refuse it.
    DismissNotifications {
        ids: Vec<u32>,
    },
    /// The shell invoked a notification action. Routed here so a locked desktop
    /// can refuse it.
    InvokeNotificationAction {
        id: u32,
        action: String,
    },
    /// The shell replied to a notification. Routed here so a locked desktop
    /// can refuse it.
    ReplyToNotification {
        id: u32,
        text: String,
    },
    /// The shell answered a portal dialog. Routed here so a locked desktop can
    /// refuse it.
    AnswerPortalRequest {
        id: u32,
        answer: PortalAnswer,
    },
    /// A passphrase typed at the lock screen.
    ///
    /// Handled here because locking blocks input to the seat, and the seat
    /// lives on this thread. See [`crate::lock`].
    Unlock {
        passphrase: Passphrase,
    },
    /// The shell asked to lock now. See [`DomicileCompositor::shut_the_desk`].
    Lock,
    /// A page started an idle watch. See
    /// [`DomicileCompositor::settle_the_idle_watches`].
    IdleWatched,
    /// The applications holding idle inhibitors through the portal, one name
    /// per inhibitor. From the portal thread; see [`crate::portals`].
    HeldAwakeByThePortal {
        by: Vec<String>,
    },
    /// What applications asked `org.freedesktop.ScreenSaver` to hold, and
    /// why that changed. From its thread; see [`crate::screen_saver`].
    HeldAwakeByTheScreenSaver {
        by: Vec<crate::screen_saver::Hold>,
        change: crate::screen_saver::Change,
    },
}

/// Emulated input takes the path the engine's does.
impl From<SeatInput> for ClientRequest {
    fn from(input: SeatInput) -> ClientRequest {
        match input {
            SeatInput::PointerMotion {
                app_id,
                x,
                y,
                moved,
            } => ClientRequest::PointerMotion {
                app_id,
                x,
                y,
                moved,
            },
            SeatInput::PointerLeave => ClientRequest::PointerLeave,
            SeatInput::PointerButton { button, pressed } => {
                ClientRequest::PointerButton { button, pressed }
            }
            SeatInput::PointerAxis {
                dx,
                dy,
                v120_x,
                v120_y,
                source,
                stop_x,
                stop_y,
            } => ClientRequest::PointerAxis {
                dx,
                dy,
                v120_x,
                v120_y,
                source,
                stop_x,
                stop_y,
            },
            SeatInput::Key { keycode, pressed } => ClientRequest::Key {
                keycode,
                pressed,
                modifiers: None,
            },
        }
    }
}

impl ClientRequest {
    /// This request as input an InputCapture may take, if it is input.
    pub fn seen(&self) -> Option<Seen<'_>> {
        Some(match self {
            ClientRequest::PointerMotion { app_id, x, y, .. } => Seen::PointerMotion {
                app_id,
                x: *x,
                y: *y,
            },
            ClientRequest::PointerButton { button, pressed } => Seen::PointerButton {
                button: *button,
                pressed: *pressed,
            },
            ClientRequest::PointerAxis {
                dx,
                dy,
                v120_x,
                v120_y,
                stop_x,
                stop_y,
                ..
            } => Seen::PointerAxis {
                dx: *dx,
                dy: *dy,
                v120_x: *v120_x,
                v120_y: *v120_y,
                stop_x: *stop_x,
                stop_y: *stop_y,
            },
            ClientRequest::Key {
                keycode, pressed, ..
            } => Seen::Key {
                keycode: *keycode,
                pressed: *pressed,
            },
            ClientRequest::PointerLeave
            | ClientRequest::Touch { .. }
            | ClientRequest::Drag { .. } => Seen::Other,
            _ => return None,
        })
    }
}

impl DomicileCompositor {
    /// Handle a request from a chrome on the Wayland thread.
    pub fn handle_client_request(&mut self, event: ClientRequest) {
        crate::input_trace::trace(&event);
        // First, for every request: this is how the compositor knows someone is
        // present.
        self.keep_the_desktop_awake(&event);
        // After counting activity, before anything reaches the seat. Input to a
        // locked desktop still wakes the screens but reaches no client. The
        // lock must act here, not at the socket, because the shell's own lock
        // screen needs its keys. [`crate::lock::refused`] lists what is
        // refused.
        let refusal = if self.the_desk_is_locked() {
            crate::lock::refused(Asked::OnTheWaylandThread(&event))
        } else {
            None
        };
        if let Some(refusal) = refusal {
            say_what_the_lock_refused(refusal);
            // A config change has a caller waiting; it hears why.
            if let ClientRequest::ChangeConfig { answer, .. } = event {
                answer.give(Err("the desktop is locked".into()));
            }
            return;
        }
        // Input the lock let through, before it reaches the seat.
        if self.captured(&event) {
            self.cancel_pinch();
            self.cancel_swipe();
            self.cancel_touches();
            self.page_drag_leaves();
            // The capture takes their releases.
            self.release_pressed_keys();
            self.release_held_buttons_dropping_nothing();
            return;
        }
        match event {
            ClientRequest::PointerPinch {
                owner,
                app_id,
                pinch,
            } => self.forward_pinch(owner, &app_id, pinch),
            ClientRequest::PointerSwipe { owner, swipe } => self.forward_swipe(owner, swipe),
            ClientRequest::PointerHold { owner, hold } => self.forward_hold(owner, hold),
            ClientRequest::GestureOwnerGone { owner } => {
                self.pinch_owner_gone(owner);
                self.swipe_owner_gone(owner);
            }
            ClientRequest::Touch {
                owner,
                app_id,
                touch,
            } => self.forward_touch(owner, &app_id, touch),
            ClientRequest::TouchOwnerGone { owner } => self.touch_owner_gone(owner),
            // One another page still runs enters again as it moves.
            ClientRequest::DragOwnerGone => self.page_drag_leaves(),
            ClientRequest::DragContents { items } => self.a_page_drag_carries(items),
            ClientRequest::Drag { app_id, drag } => self.a_page_drags(&app_id, drag),
            ClientRequest::PointerMotion { app_id, x, y, .. } => {
                let Some((app_id, (x, y))) = self.pointed_at(app_id, (x, y)) else {
                    // A window's drag is over the shell or a page.
                    self.handle_client_request(ClientRequest::PointerLeave);
                    return;
                };
                if self.pointer.app.as_deref() != Some(&app_id) {
                    self.cancel_pinch();
                    self.cancel_swipe();
                }
                let Some(surface) = self.surface_for(&app_id) else {
                    tracing::debug!(%app_id, "pointer motion: no surface");
                    return;
                };
                self.cast_pointer(Some((app_id.clone(), (x, y))));
                // The chrome's box is the window geometry, not the surface, so
                // offset for client-side shadows.
                let (x, y) = crate::window_geometry::surface_point(
                    with_states(&surface, window_geometry),
                    (x, y),
                );
                let (surface, origin) = self.input_origin(&surface, (x, y));
                if self.lent_to_an_agent(&app_id) {
                    // The user's pointer passes over a window they handed an
                    // agent, so the agent's pointer keeps it, until they
                    // click or type there: the shell focuses it, which takes
                    // it back. That click only takes it back.
                    self.handle_client_request(ClientRequest::PointerLeave);
                    self.the_users_pointer_passes(Some(&app_id));
                    return;
                }
                // The page's own drags take every pointer event, so this one
                // ended without saying so, as when its page crashed.
                self.page_drag_leaves();
                self.the_users_pointer_passes(None);
                self.yield_to_the_person(&surface, false);
                // `cursor_surface` outlives the motion: a client sets it once,
                // on enter, and Smithay resets it through `cursor_image` when
                // the focus moves to another surface.
                self.pointer.app = Some(app_id);
                self.pointer.surface = Some(surface.clone());
                self.pointer.origin = origin;
                self.offer_pointer_constraint();
                if self.pointer_locked_over(&surface) {
                    // The page holds the pointer still for a lock; only
                    // relative motion reaches the client.
                    return;
                }
                let pointer = self.seat.get_pointer().unwrap();
                let (serial, time) = (SERIAL_COUNTER.next_serial(), self.now_ms());
                // Located on the window, with the focus at its place there: a
                // held button keeps the pressed surface's place, whichever
                // surface the pointer is over now.
                pointer.motion(
                    self,
                    Some((surface, origin.into())),
                    &MotionEvent {
                        location: (x, y).into(),
                        serial,
                        time,
                    },
                );
                pointer.frame(self);
            }
            ClientRequest::PointerRelative {
                app_id,
                dx,
                dy,
                dx_unaccel,
                dy_unaccel,
            } => {
                self.move_relatively(&app_id, (dx, dy), (dx_unaccel, dy_unaccel));
            }
            ClientRequest::PointerConstrained { app_id, active } => {
                self.page_constrained(&app_id, active);
            }
            ClientRequest::PointerLeave => self.the_pointer_leaves(),
            ClientRequest::PointerButton { button, pressed } => {
                tracing::debug!(button, pressed, "pointer button -> client");
                let state = if pressed {
                    self.the_person_presses();
                    self.let_go_of_lost_presses();
                    self.pointer.held_buttons.push(button);
                    ButtonState::Pressed
                } else if self.pointer.held_buttons.contains(&button) {
                    self.pointer.held_buttons.retain(|held| *held != button);
                    ButtonState::Released
                } else {
                    // Its press was let go of already, or handed to the shell
                    // by a move or resize request; the client was told.
                    tracing::debug!(button, "a release of a button no client holds -> dropped");
                    return;
                };
                self.pointer_button(button, state);
            }
            ClientRequest::PointerAxis {
                dx,
                dy,
                v120_x,
                v120_y,
                source,
                stop_x,
                stop_y,
            } => {
                tracing::trace!(
                    dx,
                    dy,
                    v120_x,
                    v120_y,
                    ?source,
                    stop_x,
                    stop_y,
                    "pointer axis -> client"
                );
                let pointer = self.seat.get_pointer().unwrap();
                let axis_source = match source {
                    PointerAxisSource::Wheel => AxisSource::Wheel,
                    PointerAxisSource::Finger => AxisSource::Finger,
                    PointerAxisSource::Continuous => AxisSource::Continuous,
                    PointerAxisSource::WheelTilt => AxisSource::WheelTilt,
                };
                let mut frame = AxisFrame::new(self.now_ms()).source(axis_source);
                if dx != 0.0 {
                    frame = frame.value(Axis::Horizontal, dx);
                }
                if dy != 0.0 {
                    frame = frame.value(Axis::Vertical, dy);
                }
                if v120_x != 0 {
                    frame = frame.v120(Axis::Horizontal, v120_x);
                }
                if v120_y != 0 {
                    frame = frame.v120(Axis::Vertical, v120_y);
                }
                if stop_x {
                    frame = frame.stop(Axis::Horizontal);
                }
                if stop_y {
                    frame = frame.stop(Axis::Vertical);
                }
                pointer.axis(self, frame);
                pointer.frame(self);
            }
            ClientRequest::Key {
                keycode,
                pressed,
                modifiers,
            } => {
                // Start timing here, the moment the client can know about the
                // key.
                //
                // Presses only, as the chrome does: a release changes nothing
                // on screen and would time some unrelated redraw.
                if pressed {
                    self.pending_key.get_or_insert_with(Instant::now);
                    self.the_person_keys(keycode);
                    self.pressed_in = None;
                }
                if let (Some(modifiers), true) = (modifiers, pressed) {
                    self.follow_the_modifiers(modifiers);
                }
                self.inject_key(keycode, pressed);
                if let (Some(modifiers), false) = (modifiers, pressed) {
                    self.follow_the_modifiers(modifiers);
                }
                self.tell_the_chromes_the_modifiers();
            }
            ClientRequest::TextInput { field } => self.take_the_browsers_field(field),
            ClientRequest::KeyForInputMethod { keycode, pressed } => {
                self.key_for_the_input_method(keycode, pressed);
                self.tell_the_chromes_the_modifiers();
            }
            ClientRequest::ScreenReaderKey { key } => self.screen_reader_keys.heard(key),
            ClientRequest::KeyboardFocus { app_id } => {
                // A menu over the target window keeps the keyboard. Focus
                // anywhere else dismisses it, like a click elsewhere.
                if let Some(menu) = self.grabbing.last().cloned() {
                    if app_id.is_some() && app_id == self.window_under(&menu) {
                        self.yield_to_the_person(menu.wl_surface(), true);
                        let keyboard = self.seat.get_keyboard().unwrap();
                        let serial = SERIAL_COUNTER.next_serial();
                        keyboard.set_focus(self, Some(menu.wl_surface().clone()), serial);
                        return;
                    }
                    self.dismiss_the_menus();
                }
                let requested = match &app_id {
                    Some(id) => self.surface_for(id),
                    None => None,
                };
                if let Some(id) = &app_id {
                    if requested.is_some() {
                        debug!(app_id = %id, "keyboard focus -> client");
                    } else {
                        // The window closed or has not mapped yet. Focusing
                        // nothing would leave the desktop deaf, since nothing
                        // would take focus back.
                        debug!(app_id = %id, "keyboard focus -> a window with no surface; the chrome keeps it");
                    }
                } else {
                    debug!("keyboard focus -> the chrome");
                }
                // Fall back to the chrome, so the keyboard always has a holder.
                let surface = requested.or_else(|| {
                    self.chrome_toplevel
                        .as_ref()
                        .map(|toplevel| toplevel.wl_surface().clone())
                });
                self.the_users_keyboard_goes_to(surface);
            }
            ClientRequest::ClipboardCopied {
                clipboard,
                contents,
                replaced,
            } => self.read_a_copy(clipboard, contents, replaced),
            // Forward to the tray worker, which talks to the session bus,
            // with a token so the application can raise its window.
            ClientRequest::ActivateTrayItem { id, action } => {
                if let Some(tray) = self.hub.tray.get() {
                    let token =
                        activation::mint(&mut self.xdg_activation_state, tray.pid(&id), None);
                    tray.activate(id, action, token);
                }
            }
            ClientRequest::TrayMenuClicked { bus, handed } => {
                if let Some(tray) = self.hub.tray.get() {
                    let token =
                        activation::mint(&mut self.xdg_activation_state, tray.pid_on(&bus), None);
                    tray.provide(bus, token, handed);
                }
            }
            // Forward to the notification server's worker.
            ClientRequest::DismissNotifications { ids } => {
                if let Some(server) = self.hub.notifications.get() {
                    server.dismiss(ids);
                }
            }
            // With a token, so the application can raise its window.
            ClientRequest::InvokeNotificationAction { id, action } => {
                if let Some(server) = self.hub.notifications.get() {
                    let pid = server.pid(id);
                    let token = activation::mint(&mut self.xdg_activation_state, pid, None);
                    // An Electron app on the engine draws browser windows.
                    let windowed = pid.is_some_and(|pid| self.has_a_window(pid))
                        || server.desktop_entry(id).is_some_and(|app| {
                            let host = self.hub.host.lock().unwrap();
                            host.windows.has_a_browser_window(&app)
                        });
                    server.invoke(id, action, token, windowed);
                }
            }
            ClientRequest::ReplyToNotification { id, text } => {
                if let Some(server) = self.hub.notifications.get() {
                    server.reply(id, text);
                }
            }
            ClientRequest::AnswerPortalRequest { id, answer } => {
                self.hub.portals.answer(id, answer);
            }
            ClientRequest::CopyClipboardEntry { entry } => {
                match self.selections.history.restore(entry) {
                    // Paste now yields this entry, which is now the newest row.
                    // See [`Selections::holding`](crate::selections::Selections::holding).
                    Some(contents) => {
                        self.tell_the_chromes_the_clipboard();
                        self.hold_on_the_clipboard(contents);
                    }
                    // The history dropped this entry. Set nothing rather than
                    // substitute another entry for what the user picked.
                    None => warn!(
                        entry,
                        "the shell asked for a clipboard entry this desktop no longer holds"
                    ),
                }
            }
            ClientRequest::RemoveClipboardEntry { entry } => {
                match self.selections.history.remove(entry) {
                    Some(Removed::Earlier) => self.tell_the_chromes_the_clipboard(),
                    Some(Removed::Current) => {
                        self.tell_the_chromes_the_clipboard();
                        self.empty_the_clipboard();
                    }
                    None => warn!(
                        entry,
                        "the shell removed a clipboard entry this desktop no longer holds"
                    ),
                }
            }
            ClientRequest::Unlock { passphrase } => self.offered_the_passphrase(&passphrase),
            ClientRequest::HeldAwakeByThePortal { by } => self.held_awake_by_the_portal(by),
            ClientRequest::HeldAwakeByTheScreenSaver { by, change } => {
                self.held_awake_by_the_screen_saver(by, change)
            }
            // Counted by `keep_the_desktop_awake` above, and for nobody else.
            ClientRequest::Activity { .. } => {}
            ClientRequest::DeskPointer { at, windows } => self.cast_desk_pointer(at, windows),
            ClientRequest::DeskCursor { image } => self.cast_desk_cursor(image),
            ClientRequest::Lock => {
                self.shut_the_desk("the shell asked for this desktop to be locked")
            }
            ClientRequest::IdleWatched => self.settle_the_idle_watches(),
            ClientRequest::TurnTheWindows { theme, chromes } => {
                // Replace any turnover in progress; its windows are about to
                // get a newer theme.
                let (turnover, step) = Turnover::begin(theme, chromes);
                self.theme_turnover.turnover = Some(turnover);
                self.arm_the_turnover_deadline(CAPTURE_WITHIN, Turnover::capture_deadline);
                self.follow_the_turnover(step);
            }
            ClientRequest::ThemeCaptured { chrome, theme } => {
                match &mut self.theme_turnover.turnover {
                    Some(turnover) => {
                        let step = turnover.captured(&chrome, theme);
                        self.follow_the_turnover(step);
                    }
                    // Nothing to turn, as when a shell wipes from its remembered
                    // theme to the one the desk came up in. The page holds its wipe
                    // until it hears the windows' theme, so tell it now: unanswered,
                    // the wipe and the page's input stay held for good.
                    None => {
                        let windows = self
                            .hub
                            .host
                            .lock()
                            .unwrap()
                            .desktop
                            .describe_windows_theme();
                        self.hub.broadcast(windows);
                    }
                }
            }
            ClientRequest::ChromeHello { served_by } => {
                // A page started, so any keys the previous page held will never
                // be released. Release them.
                //
                // Every new connection sends `hello`, so on a two-chrome
                // desktop one page starting releases keys held through another.
                // `held` is cleared on the same terms.
                self.release_pressed_keys();
                self.release_captured_input();
                self.hub.portals.let_go_of_held_shortcuts();
                self.tell_the_browser_if_composing();
                self.screen_reader_keys.tell_the_browser();
                // The new page has reported no boxes, so it has hidden
                // nothing. One that never reports them would otherwise leave
                // windows suspended for good.
                self.show_every_window();
                // A hello is the only sign the engine was replaced; see
                // [`crate::which_engine`]. Rejoin before announcing windows, so
                // each has a frame sink again.
                self.rejoin_the_engine(served_by);
                // Before the windows, so the page hears an agent's window held
                // as it hears of it, as at its first frame
                // (`agents_window_appeared`).
                self.tell_the_chromes_the_seats(true);
                // Catch up the new page on state it would otherwise only learn
                // on the next change.
                announce_open_apps(&self.hub);
                // The page before this one said no release and no leave. The
                // next motion enters the window again, which sends the new
                // page its cursor and its pointer constraint.
                self.release_held_buttons_dropping_nothing();
                self.the_pointer_leaves();
                // An empty clipboard is a valid message, so the normal
                // broadcast works.
                self.tell_the_chromes_the_clipboard();
                // A shell that reloaded while the screens were dark would
                // otherwise assume someone is present.
                self.tell_a_new_chrome_whether_anybody_is_here();
                // A shell that reloaded, or an engine that restarted, would
                // otherwise show an unlocked desktop.
                self.tell_a_new_chrome_whether_the_desk_is_locked();
            }
            ClientRequest::SetOutputScale { ratio, scale } => {
                // Keep the ratio even if the scale is refused: the engine
                // reports boxes in the page's device pixels regardless.
                self.device_pixel_ratio = ratio;
                self.set_output_scale(scale);
            }
            ClientRequest::SetOutputSize { logical } => self.set_output_size(logical),
            ClientRequest::SetAppBounds { app_id, bounds } => match self.toplevel_for(&app_id) {
                // An empty box is a window the page does not draw. It keeps
                // its displays and scale for when it is shown.
                Some(toplevel) if bounds.is_empty() => self.hide(&app_id, &toplevel),
                Some(toplevel) => {
                    // Only this window and its menus moved.
                    self.place_window(toplevel.wl_surface(), Some(bounds));
                    self.app_bounds.insert(app_id.clone(), bounds);
                    self.place_the_popups_over(toplevel.wl_surface());
                    self.show(&app_id, &toplevel);
                }
                // Usually the window closed while the message was in flight.
                // Logged in case the chrome sent a bogus id.
                None => debug!(%app_id, "bounds: a window with no toplevel"),
            },
            ClientRequest::SetWindowStates { app_id, states } => match self.toplevel_for(&app_id) {
                Some(toplevel) => {
                    self.take_the_shells_states(&app_id, &toplevel, &states);
                }
                // The window closed while the message was in flight; the
                // connection checked the id.
                None => debug!(%app_id, "window states: a window with no toplevel"),
            },
            ClientRequest::AddVirtualMonitor { display } => {
                self.virtual_displays.push(display);
                self.state_the_virtual_monitors();
            }
            ClientRequest::RemoveVirtualMonitor { id } => {
                self.virtual_displays.retain(|display| display.id != id);
                self.state_the_virtual_monitors();
            }
            ClientRequest::ResizeVirtualMonitor {
                id,
                mode,
                refresh_mhz,
                scale,
            } => match crate::virtual_monitors::resize(
                &mut self.virtual_displays,
                id,
                mode,
                refresh_mhz,
                scale,
            ) {
                // The engine reports the new mode, and the desk is laid out
                // again then.
                Resized::Mode => self.state_the_virtual_monitors(),
                Resized::Scale => self.lay_out_the_engines_displays(false),
                Resized::Nothing => {}
                // The page let go of it while the resize was in flight.
                Resized::Gone => debug!(id, "resize: a virtual monitor that is gone"),
            },
            ClientRequest::ClaimScreenKeyboard { on, answer } => {
                answer.give(self.claim_the_screen_keyboard(on));
            }
            ClientRequest::TypeOnScreen {
                preedit,
                commit,
                delete,
                answer,
            } => answer.give(self.type_on_screen(preedit, commit, delete)),
            ClientRequest::SelectKeymap { keymap } => self.switch_the_keymap(&keymap),
            ClientRequest::SwitchShortcutsInhibitor { action } => {
                self.switch_the_shortcuts_inhibitor(action);
            }
            ClientRequest::SetWhitePoint {
                output,
                white_point,
            } => {
                self.gamma
                    .night_light
                    .set(output.as_deref(), white_point, Instant::now());
                self.draw_the_night_light();
            }
            ClientRequest::PowerDisplays { power, display } => {
                self.power_the_displays(power, display.as_deref());
            }
            ClientRequest::ConfigureDisplay {
                display,
                change,
                answer,
            } => answer.give(self.configure_display(&display, &change)),
            ClientRequest::ChangeConfig { change, answer } => {
                answer.give(self.change_the_config(change));
            }
            ClientRequest::AgentInput {
                session,
                steps,
                let_go,
                answer,
            } => self.agent_input(session, steps, let_go, answer),
            ClientRequest::AgentPageReached {
                serial,
                window,
                refused,
            } => self.agent_page_reached(serial, window, refused),
            ClientRequest::PersonInAgentsWindow {
                seat,
                window,
                keyboard,
            } => self.person_in_agents_window(&seat, &window, keyboard),
            ClientRequest::AskForWindow {
                session,
                call,
                window,
                why,
                answer,
            } => self.ask_for_window(session, call, &window, why, answer),
            ClientRequest::AskUnanswered {
                session,
                call,
                done,
            } => self.ask_unanswered(session, call, done),
            ClientRequest::AnswerAgent {
                seat,
                window,
                hand_over,
            } => self.agent_answered(&seat, &window, hand_over),
            ClientRequest::AgentsAreIn { any } => self.agents_are_in(any),
            ClientRequest::AgentGone { session } => self.agent_gone(session),
            ClientRequest::TakeOver { app_id } => self.take_over(&app_id),
            ClientRequest::GiveBack { app_id } => self.give_back(&app_id),
            // A launch from a key or the launcher, so it may raise the
            // window of an app already running.
            ClientRequest::Spawn {
                command,
                from,
                answer,
                agent,
            } => {
                // An agent's program gets no token: its window is the
                // agent's, and must not take the user's focus.
                let token = agent
                    .is_none()
                    .then(|| activation::mint(&mut self.xdg_activation_state, None, from));
                let started = spawn_client(
                    &command,
                    &self.hub.wayland_display,
                    self.scope_clients,
                    self.hub.child_nice,
                    token.as_deref(),
                    self.launched.as_ref(),
                );
                if let (Ok(pid), Some(session)) = (&started, agent) {
                    self.agent_seats.started(*pid, session);
                }
                match (started.map(|_| ()), answer) {
                    (started, Some(answer)) => answer.give(started),
                    (Ok(()), None) => {}
                    (Err(why), None) => {
                        tracing::error!(why, ?command, "failed to spawn client");
                        self.hub
                            .notifications
                            .get()
                            .expect("the notification server is handed to the hub before chromes connect")
                            .warn_that_a_program_did_not_start(&why);
                    }
                }
            }
            ClientRequest::CloseApp { app_id } => match self.toplevel_for(&app_id) {
                Some(toplevel) => {
                    debug!(%app_id, "close -> client");
                    self.release_before_closing(&app_id);
                    toplevel.send_close();
                }
                // Dismiss a popup instead; the client then destroys it
                // (`popup_destroyed`).
                None => match self.popups.iter().find(|(id, _)| *id == app_id) {
                    Some((_, popup)) => {
                        debug!(%app_id, "dismiss -> client");
                        popup.send_popup_done();
                    }
                    // Usually the window closed while the message was in
                    // flight. Logged in case the chrome sent a bogus id.
                    None => debug!(%app_id, "close: a window with no toplevel"),
                },
            },
        }
    }
}

/// Replace the states a shell sets on `toplevel` with `states`, for its next
/// configure.
///
/// `activated` and `suspended` are the compositor's and are kept.
pub fn mark_window_states(toplevel: &ToplevelSurface, states: &[WindowState]) {
    let maximized_for_tiled = toplevel.version() < TILED_SINCE
        && !states.contains(&WindowState::Fullscreen)
        && states.iter().copied().any(is_tiled);
    toplevel.with_pending_state(|pending| {
        for state in SHELL_STATES {
            pending.states.unset(state);
        }
        for state in states {
            pending.states.set(xdg_state(*state));
        }
        // Smithay drops tiled states for these clients. `maximized` is the
        // nearest they know: no shadows, and the configured size.
        if maximized_for_tiled {
            pending.states.set(xdg_toplevel::State::Maximized);
        }
    });
}

/// Every `xdg_toplevel` state a shell sets.
const SHELL_STATES: [xdg_toplevel::State; 7] = [
    xdg_toplevel::State::TiledLeft,
    xdg_toplevel::State::TiledRight,
    xdg_toplevel::State::TiledTop,
    xdg_toplevel::State::TiledBottom,
    xdg_toplevel::State::Maximized,
    xdg_toplevel::State::Fullscreen,
    xdg_toplevel::State::Resizing,
];

/// The `xdg_wm_base` version that added the tiled states.
const TILED_SINCE: u32 = 2;

fn is_tiled(state: WindowState) -> bool {
    matches!(
        state,
        WindowState::TiledLeft
            | WindowState::TiledRight
            | WindowState::TiledTop
            | WindowState::TiledBottom
    )
}

fn xdg_state(state: WindowState) -> xdg_toplevel::State {
    match state {
        WindowState::TiledLeft => xdg_toplevel::State::TiledLeft,
        WindowState::TiledRight => xdg_toplevel::State::TiledRight,
        WindowState::TiledTop => xdg_toplevel::State::TiledTop,
        WindowState::TiledBottom => xdg_toplevel::State::TiledBottom,
        WindowState::Maximized => xdg_toplevel::State::Maximized,
        WindowState::Fullscreen => xdg_toplevel::State::Fullscreen,
        WindowState::Resizing => xdg_toplevel::State::Resizing,
    }
}

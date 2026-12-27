//! The seat: keyboard focus, keys and pointer buttons from the chromes and EIS,
//! cursors, and the modifiers the chromes are told.

use smithay::backend::input::{ButtonState, KeyState};
use smithay::delegate_cursor_shape;
use smithay::input::{
    keyboard::{Keycode, Keysym},
    pointer::{ButtonEvent, CursorIcon, CursorImageStatus, MotionEvent},
    Seat, SeatHandler, SeatState,
};
use smithay::reexports::{
    wayland_protocols::xdg::shell::server::xdg_toplevel,
    wayland_server::{protocol::wl_surface::WlSurface, Resource as _},
};
use smithay::utils::SERIAL_COUNTER;
use smithay::wayland::{
    compositor::with_states, input_method::InputMethodKeyboardGrab,
    selection::data_device::set_data_device_focus, selection::primary_selection::set_primary_focus,
    shell::xdg::XdgToplevelSurfaceData, tablet_manager::TabletSeatHandler,
};
use tracing::debug;

use domicile_protocol::{ChromeMessage, CursorShape, HostMessage, KeyModifiers};

use crate::chrome_hub::broadcast_focus_decision;
use crate::client_requests::ClientRequest;
use crate::keymap::Keyboard;
use crate::modifiers::Modifiers;
use crate::{CalloopData, DomicileCompositor};
use domicile_eis as eis;

/// The person's pointer: the app and surface it is over, the cursor that
/// client draws, the buttons held, and the constraint offered for it.
#[derive(Default)]
pub struct Pointer {
    /// The lock or confinement offered to the page, for the window under the
    /// pointer. See `crate::pointer_constraints`.
    pub constraint_offered: Option<crate::pointer_constraints::Offered>,
    /// The app the pointer is currently over, so a `set_cursor` request can be
    /// attributed to the element the chrome should restyle.
    pub app: Option<String>,
    /// The surface the client under the pointer draws its cursor on, if it
    /// asked for one. See `crate::cursor_surface`.
    pub cursor_surface: Option<WlSurface>,
    /// The surface of `app` the pointer is over: the window, or a
    /// subsurface of it that takes input. See
    /// [`DomicileCompositor::input_origin`].
    pub surface: Option<WlSurface>,
    /// Where `surface`'s top left is on its window. The seat's pointer is
    /// located on the window, so a press that drags off a subsurface goes on
    /// at the subsurface's own points.
    pub origin: (f64, f64),
    /// Pointer buttons the seat was told are down, in the order pressed.
    ///
    /// Smithay keeps this list too but does not expose it. See
    /// [`DomicileCompositor::let_go_of_lost_presses`].
    pub held_buttons: Vec<u32>,
}

impl SeatHandler for DomicileCompositor {
    type KeyboardFocus = WlSurface;
    type PointerFocus = WlSurface;
    type TouchFocus = WlSurface;

    fn seat_state(&mut self) -> &mut SeatState<DomicileCompositor> {
        &mut self.seat_state
    }

    // The web engine draws the pointer, so forward a client's cursor request to
    // the chrome as a CSS cursor for the element under the pointer, or the
    // image the client drew on its own surface (`crate::cursor_surface`).
    fn cursor_image(&mut self, seat: &Seat<Self>, image: CursorImageStatus) {
        // The hardware cursor is the user's; the shell draws an agent's.
        if seat != &self.seat {
            return;
        }
        let Some(app_id) = self.pointer.app.clone() else {
            return;
        };
        let cursor = match image {
            CursorImageStatus::Hidden => CursorShape::None,
            CursorImageStatus::Named(icon) => cursor_shape(icon),
            CursorImageStatus::Surface(surface) => {
                self.show_a_cursor_surface(app_id, &surface);
                return;
            }
        };
        self.pointer.cursor_surface = None;
        self.hub.broadcast(HostMessage::AppCursor {
            app_id,
            cursor,
            image: None,
        });
    }

    /// Both clipboards follow keyboard focus.
    ///
    /// Required for pasting: a selection is offered only to the client with
    /// data device focus. `wl_data_device` ties that to keyboard focus.
    ///
    /// `None` means no surface is focused. The chrome is an ordinary client
    /// here and gets the clipboard the same way.
    ///
    /// An agent's seat has a clipboard of its own, offered the same way to the
    /// client its keyboard is in.
    fn focus_changed(&mut self, seat: &Seat<Self>, focused: Option<&WlSurface>) {
        let client = focused.and_then(|on| on.client());
        set_data_device_focus(&self.display_handle, seat, client.clone());
        // The primary selection follows the same rule, so both pastes work in
        // the same client.
        set_primary_focus(&self.display_handle, seat, client);
        if seat != &self.seat {
            let users = self.seat.get_keyboard().unwrap().current_focus();
            let mut activated = self.agent_seats.focused(seat);
            activated.extend(focused.cloned());
            self.activate_with(users.as_ref(), &activated);
            return;
        }
        self.pressed_in = None;
        self.say_where_the_users_keyboard_is(focused);
        let agents = self.agent_seats.focused(seat);
        self.activate_with(focused, &agents);
        self.report_running_apps(focused);
        self.read_notifications(focused);
    }
}

impl TabletSeatHandler for DomicileCompositor {}

// Smithay's `delegate_seat!`, but with `wl_seat` and `wl_touch` through
// [`crate::touch::CountTouches`], which counts the `wl_touch`es each client
// takes and hands everything else to Smithay.
smithay::reexports::wayland_server::delegate_global_dispatch!(DomicileCompositor: [
    smithay::reexports::wayland_server::protocol::wl_seat::WlSeat: smithay::wayland::seat::SeatGlobalData<DomicileCompositor>
] => smithay::input::SeatState<DomicileCompositor>);
smithay::reexports::wayland_server::delegate_dispatch!(DomicileCompositor: [
    smithay::reexports::wayland_server::protocol::wl_seat::WlSeat: smithay::wayland::seat::SeatUserData<DomicileCompositor>
] => crate::touch::CountTouches);
smithay::reexports::wayland_server::delegate_dispatch!(DomicileCompositor: [
    smithay::reexports::wayland_server::protocol::wl_pointer::WlPointer: smithay::wayland::seat::PointerUserData<DomicileCompositor>
] => smithay::input::SeatState<DomicileCompositor>);
smithay::reexports::wayland_server::delegate_dispatch!(DomicileCompositor: [
    smithay::reexports::wayland_server::protocol::wl_keyboard::WlKeyboard: smithay::wayland::seat::KeyboardUserData<DomicileCompositor>
] => smithay::input::SeatState<DomicileCompositor>);
smithay::reexports::wayland_server::delegate_dispatch!(DomicileCompositor: [
    smithay::reexports::wayland_server::protocol::wl_touch::WlTouch: smithay::wayland::seat::TouchUserData<DomicileCompositor>
] => crate::touch::CountTouches);
smithay::delegate_pointer_gestures!(DomicileCompositor);

delegate_cursor_shape!(DomicileCompositor);

impl eis::Compositor for CalloopData {
    fn desk(&self) -> eis::Desk {
        self.state.desk()
    }

    fn inject(&mut self, input: eis::SeatInput) {
        self.state.handle_client_request(input.into());
    }

    fn keycode(&self, keysym: u32) -> Option<u32> {
        self.state.keycode_of(keysym)
    }

    fn modifiers(&self, keysym: u32, held: &[u32]) -> Vec<u32> {
        let locked = self
            .state
            .seat
            .get_keyboard()
            .map_or(0, |keyboard| keyboard.modifier_state().serialized.locked);
        let host = self.state.hub.host.lock().unwrap();
        let name = smithay::input::keyboard::xkb::keysym_get_name(keysym.into());
        match host.desktop.describe_keymap() {
            Some(HostMessage::Keymap { keymap }) => Keyboard::from_text(&keymap)
                .expect("the compositor wrote this keymap, so xkb reads it back")
                .modifiers(&name, held, locked)
                .unwrap_or_default(),
            _ => Vec::new(),
        }
    }

    fn engine_takes_input(&self) -> bool {
        self.state.engine_takes_input
    }

    /// Dropped while no engine is up, as the seat drops input with no focus.
    /// A pointer goes to the engine pixel its monitor draws its desktop point
    /// at, and a motion is scaled as the monitor the engine last said its
    /// cursor is on draws it. The engine turns a motion with its monitor.
    fn inject_into_the_engine(&mut self, input: eis::DeskInput) {
        let input = match input {
            eis::DeskInput::Pointer { x, y } => {
                let (x, y) = self.state.screens.engine_pixel_of((x, y));
                eis::DeskInput::Pointer { x, y }
            }
            eis::DeskInput::Motion { dx, dy } => {
                let scale = self
                    .state
                    .casting
                    .desk_pointer()
                    .map_or(1.0, |at| self.state.screens.engine_scale_at(at));
                eis::DeskInput::Motion {
                    dx: dx * scale,
                    dy: dy * scale,
                }
            }
            other => other,
        };
        let taken = self
            .state
            .engine
            .as_ref()
            .is_some_and(|engine| engine.inject_input(input));
        if !taken {
            debug!(?input, "no engine took emulated input");
        }
    }
}

/// Map a client's cursor request to the CSS keyword the chrome sets on its
/// `<app>` element.
///
/// `wp_cursor_shape_v1` mirrors the CSS keywords, so most map by name. Others,
/// including future additions, fall back to the nearest keyword.
pub fn cursor_shape(icon: CursorIcon) -> CursorShape {
    match icon {
        CursorIcon::Default => CursorShape::Default,
        CursorIcon::ContextMenu => CursorShape::ContextMenu,
        CursorIcon::Help => CursorShape::Help,
        CursorIcon::Pointer => CursorShape::Pointer,
        CursorIcon::Progress => CursorShape::Progress,
        CursorIcon::Wait => CursorShape::Wait,
        CursorIcon::Cell => CursorShape::Cell,
        CursorIcon::Crosshair => CursorShape::Crosshair,
        CursorIcon::Text => CursorShape::Text,
        CursorIcon::VerticalText => CursorShape::VerticalText,
        CursorIcon::Alias => CursorShape::Alias,
        CursorIcon::Copy => CursorShape::Copy,
        CursorIcon::Move | CursorIcon::AllResize => CursorShape::Move,
        CursorIcon::NoDrop => CursorShape::NoDrop,
        CursorIcon::NotAllowed => CursorShape::NotAllowed,
        CursorIcon::Grab => CursorShape::Grab,
        CursorIcon::Grabbing => CursorShape::Grabbing,
        CursorIcon::EResize => CursorShape::EResize,
        CursorIcon::NResize => CursorShape::NResize,
        CursorIcon::NeResize => CursorShape::NeResize,
        CursorIcon::NwResize => CursorShape::NwResize,
        CursorIcon::SResize => CursorShape::SResize,
        CursorIcon::SeResize => CursorShape::SeResize,
        CursorIcon::SwResize => CursorShape::SwResize,
        CursorIcon::WResize => CursorShape::WResize,
        CursorIcon::EwResize => CursorShape::EwResize,
        CursorIcon::NsResize => CursorShape::NsResize,
        CursorIcon::NeswResize => CursorShape::NeswResize,
        CursorIcon::NwseResize => CursorShape::NwseResize,
        CursorIcon::ColResize => CursorShape::ColResize,
        CursorIcon::RowResize => CursorShape::RowResize,
        CursorIcon::AllScroll => CursorShape::AllScroll,
        CursorIcon::ZoomIn => CursorShape::ZoomIn,
        CursorIcon::ZoomOut => CursorShape::ZoomOut,
        _ => CursorShape::Default,
    }
}

/// The keycode a Wayland keymap uses for evdev's `keycode`, which callers
/// speak. One past the last is the last, which no keymap has.
pub fn x_keycode(keycode: u32) -> Keycode {
    keycode.saturating_add(8).into()
}

impl DomicileCompositor {
    /// The lowest evdev key that types `keysym`, from the keysym table the
    /// shell's keybindings resolve against.
    pub fn keycode_of(&self, keysym: u32) -> Option<u32> {
        let name = smithay::input::keyboard::xkb::keysym_get_name(keysym.into());
        self.hub.host.lock().unwrap().desktop.key_typing(&name)
    }

    /// The displays and windows, as EIS sees them.
    pub fn desk(&self) -> eis::Desk {
        let state = self;
        let focused = state.seat.get_keyboard().unwrap().current_focus();
        let windows = state
            .held_frames
            .shown(&state.app_bounds)
            .filter_map(|(app_id, bounds)| {
                state.toplevel_for(app_id).map(|toplevel| eis::Window {
                    app_id: app_id.clone(),
                    bounds: *bounds,
                    focused: focused.as_ref() == Some(toplevel.wl_surface()),
                })
            })
            // Menus, over their windows: smaller, so they win where they
            // overlap.
            .chain(self.popups.iter().filter_map(|(app_id, popup)| {
                Some(eis::Window {
                    app_id: app_id.clone(),
                    bounds: self.popup_bounds(popup)?,
                    focused: focused.as_ref() == Some(popup.wl_surface()),
                })
            }))
            .collect();
        eis::Desk::new(
            state.screens.outputs().map(eis::Display::from).collect(),
            windows,
        )
    }

    /// Whether an InputCapture session took `event` from the seat.
    pub fn captured(&self, event: &ClientRequest) -> bool {
        let Some(seen) = event.seen() else {
            return false;
        };
        self.captures
            .as_ref()
            .is_some_and(|captures| captures.divert(seen, &self.desk()))
    }

    /// Let go of the keys and buttons InputCapture clients hold, as
    /// [`Self::release_pressed_keys`] does for the seat.
    pub fn release_captured_input(&self) {
        if let Some(captures) = &self.captures {
            captures.let_go();
        }
    }

    /// Mark the window with keyboard focus as activated, and no other.
    ///
    /// Chromium treats `activated` as page focus. Without it, Electron windows
    /// accept typed characters but ignore Backspace and shortcuts.
    ///
    /// A menu with the keyboard activates its window; toolkits close menus when
    /// their window deactivates.
    ///
    /// Each agent's keyboard window is activated as well, so it takes the
    /// agent's keys as focused. See [`crate::agent_seats`].
    pub fn activate(&self, focused: Option<&WlSurface>) {
        let agents = self.agent_seats.focused(&self.seat);
        self.activate_with(focused, &agents);
    }

    /// [`Self::activate`], with the agents' keyboards in `agents`. An agent's
    /// keyboard is locked while its focus changes, so that one is passed in.
    fn activate_with(&self, focused: Option<&WlSurface>, agents: &[WlSurface]) {
        let windows: Vec<WlSurface> = focused
            .into_iter()
            .chain(agents)
            .map(|on| self.window_under_menus(on))
            .collect();
        for (_, toplevel) in &self.toplevels {
            let active = windows.contains(toplevel.wl_surface());
            toplevel.with_pending_state(|state| {
                if active {
                    state.states.set(xdg_toplevel::State::Activated);
                } else {
                    state.states.unset(xdg_toplevel::State::Activated);
                }
            });
            // Before the first configure, that configure carries it.
            if toplevel.is_initial_configure_sent() {
                toplevel.send_pending_configure();
            }
        }
    }

    /// Tell the Background portal each window's application and whether it
    /// has the keyboard (`focused`).
    fn report_running_apps(&self, focused: Option<&WlSurface>) {
        let window = focused.map(|on| self.window_under_menus(on));
        self.hub
            .portals
            .running(self.toplevels.iter().map(|(_, toplevel)| {
                let app_id = with_states(toplevel.wl_surface(), |states| {
                    states
                        .data_map
                        .get::<XdgToplevelSurfaceData>()
                        .unwrap()
                        .lock()
                        .unwrap()
                        .app_id
                        .clone()
                });
                (
                    app_id.unwrap_or_default(),
                    window.as_ref() == Some(toplevel.wl_surface()),
                )
            }));
    }

    /// Clear the notifications of the application whose window has the
    /// keyboard (`focused`): looking at it reads them. The chrome's own
    /// surfaces are no application's window.
    fn read_notifications(&self, focused: Option<&WlSurface>) {
        let Some(window) = focused.map(|on| self.window_under_menus(on)) else {
            return;
        };
        let Some((_, toplevel)) = self
            .toplevels
            .iter()
            .find(|(_, toplevel)| toplevel.wl_surface() == &window)
        else {
            return;
        };
        let Some(notifications) = self.hub.notifications.get() else {
            return;
        };
        let pid = window
            .client()
            .and_then(|client| client.get_credentials(&self.display_handle).ok())
            .and_then(|credentials| u32::try_from(credentials.pid).ok());
        let app_id = with_states(toplevel.wl_surface(), |states| {
            states
                .data_map
                .get::<XdgToplevelSurfaceData>()
                .unwrap()
                .lock()
                .unwrap()
                .app_id
                .clone()
        });
        notifications.seen(pid, &app_id.unwrap_or_default());
    }

    /// The running applications as the keyboard stands, for a window that
    /// came, went or renamed its application.
    pub fn the_running_apps_changed(&self) {
        let focused = self.seat.get_keyboard().unwrap().current_focus();
        self.report_running_apps(focused.as_ref());
    }

    /// Give the chrome keyboard focus.
    ///
    /// There is one seat, shared by turns: the chrome holds the keyboard until
    /// it focuses a window. A second seat is not an option because clients need
    /// not bind more than one (GTK asserts on a second).
    ///
    /// Also called when the window is focused, not only when the chrome maps,
    /// in case the client had not bound its keyboard the first time and missed
    /// the enter.
    ///
    /// An engine that draws on DRM or headless has no toplevel here: the
    /// keyboard then goes to no surface, and `Host` still hears the move. A
    /// close relies on that move coming before the close itself, or the
    /// fallback focus change follows the close and overrides the shell's
    /// answer to it.
    pub fn focus_chrome(&mut self) {
        let surface = self
            .chrome_toplevel
            .as_ref()
            .map(|toplevel| toplevel.wl_surface().clone());
        let keyboard = self.seat.get_keyboard().unwrap();
        if keyboard.current_focus() != surface {
            debug!("the chrome has the window's keyboard");
            let serial = SERIAL_COUNTER.next_serial();
            keyboard.set_focus(self, surface, serial);
        }
        // Update `Host` too, or `keyboard_target` would name a window that no
        // longer has the keyboard. Clicks on the desktop go through
        // `focus_pointed_at`, not here. Unchanged, it tells no chrome.
        broadcast_focus_decision(&self.hub, ChromeMessage::FocusChrome);
    }

    /// Take the keyboard from any window for the lock screen. An open menu
    /// goes, and a keyboard waiting on an agent's app stops waiting: either
    /// would hand the keyboard back to its window under the lock screen.
    ///
    /// The chrome's toplevel, or nothing when there is none. Every chrome is
    /// told, so the engine stops sending keys to the window that had it.
    pub fn hand_the_keyboard_to_the_lock_screen(&mut self) {
        let chrome = self
            .chrome_toplevel
            .as_ref()
            .map(|toplevel| toplevel.wl_surface().clone());
        self.dismiss_the_menus();
        self.the_users_keyboard_goes_to(chrome);
        broadcast_focus_decision(&self.hub, ChromeMessage::FocusChrome);
    }

    /// Send one key through the seat to the focused client.
    ///
    /// Shared by chrome keys and the latency run, so the measurement uses the
    /// real input path.
    pub fn inject_key(&mut self, keycode: u32, pressed: bool) {
        let keyboard = self.seat.get_keyboard().unwrap();
        let (serial, time) = (SERIAL_COUNTER.next_serial(), self.now_ms());
        let state = if pressed {
            KeyState::Pressed
        } else {
            KeyState::Released
        };
        // wl keymaps use X keycodes (evdev + 8); callers speak evdev.
        let key: Keycode = x_keycode(keycode);
        // Drop releases for keys the seat does not hold, and presses for keys
        // it does. With several monitors, every page forwards every release it
        // hears, since the release may reach a different page than the press.
        // xkb counts presses, so a modifier pressed twice outlives its release.
        if pressed == keyboard.pressed_keys().contains(&key) {
            return;
        }
        let ((), modifiers_changed) = keyboard.input_intercept(self, key, state, |_, _, _| ());
        let grab = keyboard
            .with_grab(|_, grab| grab.downcast_ref::<InputMethodKeyboardGrab>().cloned())
            .flatten();
        if pressed {
            if grab.is_none() {
                self.keys_windows_heard.insert(key);
            }
        } else if self.keys_windows_heard.remove(&key) {
            // The input method took the keyboard with the key down. The window
            // that heard the press hears the release, or repeats the key.
            if let Some(grab) = grab {
                keyboard.unset_grab(self);
                keyboard.input_forward(self, key, state, serial, time, modifiers_changed);
                keyboard.set_grab(self, grab, serial);
                // The input method was told the modifiers as it took the
                // keyboard.
                if !modifiers_changed {
                    return;
                }
            }
        }
        keyboard.input_forward(self, key, state, serial, time, modifiers_changed);
    }

    /// Hold the modifiers `said` names on the seat, and set the lock keys as it
    /// says.
    ///
    /// A key pressed while a page or a browser window had the keyboard never
    /// reached the seat. The window the keyboard moved to hears it here, before
    /// its next key.
    pub fn follow_the_modifiers(&mut self, said: KeyModifiers) {
        let keyboard = self.seat.get_keyboard().unwrap();
        // The lock keys first: a modifier can change what their keys do.
        let now = keyboard.modifier_state();
        for (keysym, on, already) in [
            (Keysym::Caps_Lock, Some(said.caps_lock), now.caps_lock),
            (Keysym::Num_Lock, said.num_lock, now.num_lock),
        ] {
            if on.is_none_or(|on| on == already) {
                continue;
            }
            // A lock key still down turns off as it comes up.
            if let Some(key) = self
                .key_for(keysym)
                .filter(|key| !keyboard.pressed_keys().contains(&(key + 8).into()))
            {
                self.inject_key(key, true);
                self.inject_key(key, false);
            }
        }
        let now = keyboard.modifier_state();
        for (keysym, held, already) in [
            (Keysym::Alt_L, said.alt, now.alt),
            (Keysym::ISO_Level3_Shift, said.alt_gr, now.iso_level3_shift),
            (Keysym::Control_L, said.ctrl, now.ctrl),
            (Keysym::Super_L, said.logo, now.logo),
            (Keysym::Shift_L, said.shift, now.shift),
        ] {
            if !held {
                if let Some(key) = self.modifiers_followed.remove(&keysym) {
                    self.inject_key(key, false);
                }
            } else if !already {
                if let Some(key) = self.key_for(keysym) {
                    self.modifiers_followed.insert(keysym, key);
                    self.inject_key(key, true);
                }
            }
        }
    }

    /// The lowest evdev key that is `keysym` with nothing held.
    fn key_for(&mut self, keysym: Keysym) -> Option<u32> {
        let keyboard = self.seat.get_keyboard().unwrap();
        keyboard.with_xkb_state(self, |context| {
            let xkb = context.xkb().lock().unwrap();
            let layout = xkb.active_layout();
            (1..=247_u32).find(|key| {
                xkb.raw_syms_for_key_in_layout((key + 8).into(), layout)
                    .contains(&keysym)
            })
        })
    }

    /// Release every key the seat still has down.
    ///
    /// A key comes up only when told. A reloaded or crashed page sends no
    /// `keyup`, but the seat outlives it, so the key stays down for the
    /// session.
    ///
    /// For a lock key this is unrecoverable: xkb unlocks only on the release of
    /// the press that locked it. The default `caps:swapescape` puts `Caps_Lock`
    /// on Escape, so one lost release means typing in capitals until restart.
    ///
    /// Releasing a key the user still holds only costs its repeat; the real
    /// release later finds nothing down.
    pub fn release_pressed_keys(&mut self) {
        let keyboard = self.seat.get_keyboard().unwrap();
        let pressed = keyboard.pressed_keys();
        if !pressed.is_empty() {
            debug!(
                count = pressed.len(),
                "releasing the keys the seat had down"
            );
        }
        for key in pressed {
            self.inject_key(key.raw() - 8, false);
        }
        self.tell_the_chromes_the_modifiers();
    }

    /// Tell every chrome which modifiers are held, if that changed.
    ///
    /// Reads the seat because keys reach it three ways (the desktop keyboard,
    /// keys injected by a chrome, and releases for a dead chrome's keys), and
    /// only one runs a filter.
    pub fn tell_the_chromes_the_modifiers(&mut self) {
        let state = self.seat.get_keyboard().unwrap().modifier_state();
        let now = Modifiers {
            alt: state.alt,
            ctrl: state.ctrl,
            shift: state.shift,
            logo: state.logo,
        };
        if let Some(held) = self.modifiers.moved_to(now) {
            self.hub.broadcast(HostMessage::Modifiers {
                alt: held.alt,
                ctrl: held.ctrl,
                shift: held.shift,
                logo: held.logo,
            });
        }
    }

    /// Release the buttons held over another window before a press over this
    /// one.
    ///
    /// The page forwards a release only over the window's own element, so a
    /// button let go over the shell never reaches the seat. Smithay keeps the
    /// pointer on the pressed surface until every button is up, and keeps
    /// counting the button after that surface is gone, so the next press
    /// anywhere would hold the pointer for good.
    pub fn let_go_of_lost_presses(&mut self) {
        let pointer = self.seat.get_pointer().unwrap();
        let holder = pointer
            .grab_start_data()
            .and_then(|grab| grab.focus)
            .map(|(surface, _)| surface);
        let target = self.pointer.surface.clone();
        if self.pointer.held_buttons.is_empty() || holder == target {
            return;
        }
        debug!(buttons = ?self.pointer.held_buttons, "a press elsewhere -> releasing lost presses");
        self.release_held_buttons();
        // The grab kept the pointer on the holder, so enter the window the
        // press is over. The location is already on it; see
        // `ClientRequest::PointerMotion`.
        self.put_the_pointer_over(target);
    }

    /// Take the user's pointer off every window.
    pub fn the_pointer_leaves(&mut self) {
        self.the_users_pointer_passes(None);
        self.cancel_pinch();
        self.cancel_swipe();
        self.cast_pointer(None);
        self.pointer.app = None;
        self.pointer.cursor_surface = None;
        self.pointer.surface = None;
        self.offer_pointer_constraint();
        let pointer = self.seat.get_pointer().unwrap();
        let (serial, time) = (SERIAL_COUNTER.next_serial(), self.now_ms());
        pointer.motion(
            self,
            None,
            &MotionEvent {
                location: (0.0, 0.0).into(),
                serial,
                time,
            },
        );
        pointer.frame(self);
    }

    /// Release the held buttons where the user has not let go, as when the
    /// desktop locks, a touch is canceled or a new page starts. Off every
    /// window first: a drag released over one drops there.
    pub fn release_held_buttons_dropping_nothing(&mut self) {
        if !self.pointer.held_buttons.is_empty() {
            self.put_the_pointer_over(None);
            self.release_held_buttons();
            self.put_the_pointer_over(self.pointer.surface.clone());
        }
    }

    /// Move the pointer over `surface`, the one it is over, or off every
    /// window, without changing its location.
    fn put_the_pointer_over(&mut self, surface: Option<WlSurface>) {
        let pointer = self.seat.get_pointer().unwrap();
        let (serial, time) = (SERIAL_COUNTER.next_serial(), self.now_ms());
        let location = pointer.current_location();
        pointer.motion(
            self,
            surface.map(|surface| (surface, self.pointer.origin.into())),
            &MotionEvent {
                location,
                serial,
                time,
            },
        );
        pointer.frame(self);
    }

    /// Release every button a window holds. Its real release later is dropped.
    pub fn release_held_buttons(&mut self) {
        for button in std::mem::take(&mut self.pointer.held_buttons) {
            self.pointer_button(button, ButtonState::Released);
        }
    }

    /// Send one pointer button change to the seat.
    pub fn pointer_button(&mut self, button: u32, state: ButtonState) {
        let pointer = self.seat.get_pointer().unwrap();
        let (serial, time) = (SERIAL_COUNTER.next_serial(), self.now_ms());
        pointer.button(
            self,
            &ButtonEvent {
                button,
                state,
                serial,
                time,
            },
        );
        pointer.frame(self);
    }
}

#[cfg(test)]
mod tests {
    use smithay::input::pointer::CursorIcon;

    use domicile_protocol::CursorShape;

    use super::cursor_shape;

    #[test]
    fn cursor_icons_map_to_css_keywords() {
        assert_eq!(cursor_shape(CursorIcon::Default), CursorShape::Default);
        assert_eq!(cursor_shape(CursorIcon::Text), CursorShape::Text);
        assert_eq!(cursor_shape(CursorIcon::Grabbing), CursorShape::Grabbing);
        assert_eq!(
            cursor_shape(CursorIcon::NwseResize),
            CursorShape::NwseResize
        );
    }

    #[test]
    fn cursor_icons_without_a_css_keyword_fall_back() {
        // Shapes with no CSS keyword must still map to something the chrome can
        // use.
        assert_eq!(cursor_shape(CursorIcon::DndAsk), CursorShape::Default);
        assert_eq!(cursor_shape(CursorIcon::AllResize), CursorShape::Move);
    }
}

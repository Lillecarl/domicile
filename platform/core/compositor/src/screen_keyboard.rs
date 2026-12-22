//! The shell's on-screen keyboard as the seat's input method. See
//! `docs/architecture/TEXT-INPUT.md#on-screen-keyboard`.
//!
//! While a page listens (`SystemRequest::ScreenKeyboard`), the compositor
//! connects a stand-in to its own display, as it does for the browser's
//! editor (`chrome_editor.rs`): a client with the seat's `zwp_input_method_v2`.
//! Smithay activates it for the editor with the keyboard, a native window or
//! the browser's stand-in, so:
//!
//! - each `done` goes to the pages as the editor's [`TextField`], and a
//!   `deactivate` as `enabled: false`;
//! - what a page types goes to the editor as delete-surrounding, commit and
//!   preedit, then `commit`.
//!
//! It never grabs the keyboard, so a hardware keyboard keeps typing, and the
//! browser's keys never wait for it. When its connection breaks, the pages'
//! calls end with the error.

use std::io;
use std::os::unix::net::UnixStream;
use std::sync::Arc;

use domicile_protocol::{Preedit, Surrounding, SystemError, SystemErrorKind, TextField};
use smithay::reexports::calloop::{
    generic::Generic, Interest, LoopHandle, Mode, PostAction, RegistrationToken,
};
use smithay::reexports::wayland_server::backend::{ClientId, DisconnectReason};
use smithay::reexports::wayland_server::{Client as ServerClient, DisplayHandle};
use tracing::debug;
use wayland_client::protocol::{wl_registry, wl_seat};
use wayland_client::{Connection, Dispatch, EventQueue, QueueHandle};
use wayland_protocols_misc::zwp_input_method_v2::client::{
    zwp_input_method_manager_v2::ZwpInputMethodManagerV2,
    zwp_input_method_v2::{self, ZwpInputMethodV2},
};

use crate::chrome_editor::without_nul;
use crate::clients::ClientState;
use crate::{CalloopData, DomicileCompositor};

/// The stand-in input method and its connection, while a page is the keyboard.
pub struct ScreenKeyboard {
    connection: Connection,
    queue: EventQueue<StandIn>,
    stand_in: StandIn,
    /// The stand-in, as the display knows it.
    client: ServerClient,
    /// The loop's reader of the connection, removed with it.
    source: RegistrationToken,
}

#[derive(Default)]
struct StandIn {
    seat: Option<wl_seat::WlSeat>,
    manager: Option<ZwpInputMethodManagerV2>,
    input_method: Option<ZwpInputMethodV2>,
    /// The editor's state since `activate`, applied at `done`.
    pending: TextField,
    active: bool,
    /// `done`s heard, the serial `commit` names.
    serial: u32,
    /// The editor at each `done`, for the pages.
    heard: Vec<TextField>,
}

impl ScreenKeyboard {
    /// Connects the stand-in to `display`, and has `handle`'s loop read what
    /// the compositor sends it.
    fn connect(
        display: &mut DisplayHandle,
        handle: &LoopHandle<'static, CalloopData>,
    ) -> io::Result<ScreenKeyboard> {
        let (ours, theirs) = UnixStream::pair()?;
        // The chrome's, so it sees the privileged input method manager.
        let client = display.insert_client(ours, Arc::new(ClientState::chrome()))?;
        let connection = Connection::from_socket(theirs).map_err(io::Error::other)?;
        let queue = connection.new_event_queue();
        connection.display().get_registry(&queue.handle(), ());
        connection.flush().map_err(io::Error::other)?;
        let fd = connection.backend().poll_fd().try_clone_to_owned()?;
        let source = handle
            .insert_source(
                Generic::new(fd, Interest::READ, Mode::Level),
                |_, _, data: &mut CalloopData| Ok(data.state.hear_the_screen_keyboard()),
            )
            .map_err(|err| io::Error::other(err.error))?;
        debug!("the on-screen keyboard's input method connected");
        Ok(ScreenKeyboard {
            connection,
            queue,
            stand_in: StandIn::default(),
            client,
            source,
        })
    }

    /// The stand-in, as the display knows it.
    pub fn client_id(&self) -> ClientId {
        self.client.id()
    }

    /// Reads what the compositor sent the stand-in, and returns the editor at
    /// each `done` since the last read, or why the connection broke.
    fn hear(&mut self) -> Result<Vec<TextField>, String> {
        if let Some(guard) = self.queue.prepare_read() {
            match guard.read() {
                Ok(_) => {}
                Err(wayland_client::backend::WaylandError::Io(io))
                    if io.kind() == io::ErrorKind::WouldBlock => {}
                Err(err) => return Err(format!("lost its connection: {err}")),
            }
        }
        self.queue
            .dispatch_pending(&mut self.stand_in)
            .map_err(|err| format!("could not read its events: {err}"))?;
        let handle = self.queue.handle();
        self.stand_in.set_up(&handle);
        self.flush();
        Ok(std::mem::take(&mut self.stand_in.heard))
    }

    /// Sends what a page typed to the active editor, applied together, or
    /// says that no editor is active.
    fn send(
        &mut self,
        preedit: Option<Preedit>,
        commit: Option<String>,
        delete: Option<[u32; 2]>,
    ) -> Result<(), String> {
        let StandIn {
            input_method: Some(input_method),
            active: true,
            serial,
            ..
        } = &self.stand_in
        else {
            return Err("no editor takes the on-screen keyboard's text".to_string());
        };
        if let Some([before, after]) = delete {
            input_method.delete_surrounding_text(before, after);
        }
        if let Some(text) = commit {
            input_method.commit_string(without_nul(&text));
        }
        if let Some(Preedit {
            text,
            cursor_begin,
            cursor_end,
        }) = preedit
        {
            input_method.set_preedit_string(without_nul(&text), cursor_begin, cursor_end);
        }
        input_method.commit(*serial);
        self.flush();
        Ok(())
    }

    fn flush(&self) {
        if let Err(err) = self.connection.flush() {
            tracing::error!(%err, "the on-screen keyboard's input method could not send");
        }
    }
}

impl StandIn {
    /// Takes the seat's input method once the globals are bound.
    fn set_up(&mut self, handle: &QueueHandle<StandIn>) {
        if self.input_method.is_some() {
            return;
        }
        let (Some(manager), Some(seat)) = (&self.manager, &self.seat) else {
            return;
        };
        self.input_method = Some(manager.get_input_method(seat, handle, ()));
    }
}

impl DomicileCompositor {
    /// A page started being the on-screen keyboard (`on`), or the last one
    /// stopped. Fails when the stand-in would not connect.
    pub fn claim_the_screen_keyboard(&mut self, on: bool) -> Result<(), String> {
        match (on, self.screen_keyboard.is_some()) {
            (true, false) => {
                let mut display = self.display_handle.clone();
                let keyboard = ScreenKeyboard::connect(&mut display, &self.loop_handle)
                    .map_err(|err| {
                        tracing::error!(%err, "the on-screen keyboard's input method would not connect");
                        format!("the on-screen keyboard's input method would not connect: {err}")
                    })?;
                self.screen_keyboard = Some(keyboard);
            }
            (false, true) => {
                let keyboard = self.screen_keyboard.take().expect("matched above");
                self.loop_handle.remove(keyboard.source);
                self.disconnect_the_screen_keyboard(&keyboard);
            }
            (true, true) | (false, false) => {}
        }
        Ok(())
    }

    /// Reads the stand-in and tells the pages each editor it heard. A broken
    /// connection ends the pages' calls, and its reader with it.
    pub fn hear_the_screen_keyboard(&mut self) -> PostAction {
        let Some(keyboard) = self.screen_keyboard.as_mut() else {
            return PostAction::Remove;
        };
        match keyboard.hear() {
            Ok(fields) => {
                for field in fields {
                    self.hub.screen_keyboard.tell(field);
                }
                PostAction::Continue
            }
            Err(why) => {
                tracing::error!(%why, "the on-screen keyboard's input method broke");
                let keyboard = self.screen_keyboard.take().expect("matched above");
                self.disconnect_the_screen_keyboard(&keyboard);
                self.hub.screen_keyboard.broke(SystemError {
                    kind: SystemErrorKind::Other,
                    message: format!("the on-screen keyboard's input method {why}"),
                });
                // Removed by its own callback's answer: the loop is running it.
                PostAction::Remove
            }
        }
    }

    fn disconnect_the_screen_keyboard(&mut self, keyboard: &ScreenKeyboard) {
        self.display_handle
            .backend_handle()
            .kill_client(keyboard.client.id(), DisconnectReason::ConnectionClosed);
        debug!("the on-screen keyboard's input method disconnected");
        self.hub.screen_keyboard.tell(TextField::default());
    }

    /// What a page's keyboard typed, for the active editor. Fails when no
    /// page is the keyboard or no editor is active.
    pub fn type_on_screen(
        &mut self,
        preedit: Option<Preedit>,
        commit: Option<String>,
        delete: Option<[u32; 2]>,
    ) -> Result<(), String> {
        match self.screen_keyboard.as_mut() {
            Some(keyboard) => keyboard.send(preedit, commit, delete),
            None => Err("no page is the on-screen keyboard".to_string()),
        }
    }
}

crate::chrome_editor::binds_globals!(StandIn, bind);

/// Binds the globals the stand-in input method uses.
fn bind(
    stand_in: &mut StandIn,
    registry: &wl_registry::WlRegistry,
    handle: &QueueHandle<StandIn>,
    name: u32,
    interface: &str,
    version: u32,
) {
    match interface {
        "wl_seat" if stand_in.seat.is_none() => {
            stand_in.seat = Some(registry.bind(name, version.min(5), handle, ()));
        }
        "zwp_input_method_manager_v2" => {
            stand_in.manager = Some(registry.bind(name, 1, handle, ()));
        }
        _ => {}
    }
}

impl Dispatch<ZwpInputMethodV2, ()> for StandIn {
    fn event(
        stand_in: &mut Self,
        _: &ZwpInputMethodV2,
        event: zwp_input_method_v2::Event,
        (): &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        match event {
            zwp_input_method_v2::Event::Activate => {
                stand_in.pending = TextField {
                    enabled: true,
                    ..TextField::default()
                };
                stand_in.active = true;
            }
            zwp_input_method_v2::Event::Deactivate => {
                stand_in.pending = TextField::default();
                stand_in.active = false;
            }
            zwp_input_method_v2::Event::SurroundingText {
                text,
                cursor,
                anchor,
            } => {
                stand_in.pending.surrounding = Some(Surrounding {
                    text,
                    cursor,
                    anchor,
                });
            }
            zwp_input_method_v2::Event::ContentType { hint, purpose } => {
                stand_in.pending.hint = match hint {
                    wayland_client::WEnum::Value(hint) => hint.bits(),
                    wayland_client::WEnum::Unknown(bits) => bits,
                };
                stand_in.pending.purpose = purpose.into();
            }
            zwp_input_method_v2::Event::Done => {
                stand_in.serial = stand_in.serial.wrapping_add(1);
                stand_in.heard.push(told_to_the_shell(&stand_in.pending));
            }
            zwp_input_method_v2::Event::Unavailable => {
                tracing::warn!(
                    "another input method holds the seat; the on-screen keyboard types nothing"
                );
            }
            _ => {}
        }
    }
}

/// `text-input-v3`'s `hidden_text` and `sensitive_data` content hints.
const HIDDEN_HINTS: u32 = 0x40 | 0x80;
/// `text-input-v3`'s `password` and `pin` content purposes.
const SECRET_PURPOSES: [u32; 2] = [8, 9];

/// The field as the shell hears it: a password, PIN or field marked
/// sensitive keeps its text from the shell, which types into it blind.
fn told_to_the_shell(field: &TextField) -> TextField {
    let secret = field.hint & HIDDEN_HINTS != 0 || SECRET_PURPOSES.contains(&field.purpose);
    TextField {
        surrounding: if secret {
            None
        } else {
            field.surrounding.clone()
        },
        ..field.clone()
    }
}

wayland_client::delegate_noop!(StandIn: ignore wl_seat::WlSeat);
wayland_client::delegate_noop!(StandIn: ignore ZwpInputMethodManagerV2);

#[cfg(test)]
mod tests {
    use super::*;

    fn field(hint: u32, purpose: u32) -> TextField {
        TextField {
            enabled: true,
            surrounding: Some(Surrounding {
                text: "hunter2".into(),
                cursor: 7,
                anchor: 7,
            }),
            hint,
            purpose,
            cursor: None,
        }
    }

    #[test]
    fn a_plain_field_tells_its_text() {
        assert!(told_to_the_shell(&field(0, 0)).surrounding.is_some());
    }

    #[test]
    fn a_secret_field_keeps_its_text() {
        for (hint, purpose) in [(0, 8), (0, 9), (0x40, 0), (0x80, 0)] {
            let told = told_to_the_shell(&field(hint, purpose));
            assert_eq!(told.surrounding, None, "hint {hint:#x} purpose {purpose}");
            assert_eq!((told.hint, told.purpose), (hint, purpose));
        }
    }
}

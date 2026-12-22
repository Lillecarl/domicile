//! `org.freedesktop.impl.portal.Clipboard`: the seat's clipboard, shared with
//! a RemoteDesktop session the user granted it to.
//!
//! The Wayland thread owns the selection. It hears a [`Selection`] from here,
//! and tells the portal thread when the selection changes and when a client
//! pastes the session's offer (see [`crate::Told`]). A paste hands the
//! application the pasting client's pipe. The compositor pastes each offer once
//! itself, for the clipboard history and the browser.

use std::collections::HashMap;
use std::os::fd::OwnedFd;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use domicile_host::clipboard::Contents;
use zbus::fdo;
use zbus::{OwnedObjectPath, OwnedVariant, Variant};

use crate::Remoting;

/// The `org.freedesktop.impl.portal.Clipboard` version implemented.
const INTERFACE_VERSION: u32 = 1;

/// What the backend asks of the Wayland thread.
#[derive(Debug)]
pub enum Selection {
    /// Make `session`'s offer of `mime_types` the seat's clipboard.
    Offer {
        session: OwnedObjectPath,
        mime_types: Vec<String>,
    },
    /// Write the clipboard, as `mime_type`, into `into`.
    Read { mime_type: String, into: OwnedFd },
    /// Put `contents` on the clipboard, served by the compositor: a
    /// screenshot copied from its dialog.
    Hold { contents: Contents },
}

/// How long a paste waits for the application to take its pipe. Mutter
/// waits as long.
const TRANSFER_DEADLINE: Duration = Duration::from_secs(15);

/// Pastes of a session's offer, waiting for the application to write them.
pub(crate) struct Transfers {
    next_serial: u32,
    pending: HashMap<u32, (OwnedObjectPath, OwnedFd)>,
    /// When a paste the application has not taken is dropped.
    deadline: Duration,
}

impl Default for Transfers {
    fn default() -> Self {
        Transfers {
            next_serial: 0,
            pending: HashMap::new(),
            deadline: TRANSFER_DEADLINE,
        }
    }
}

impl Transfers {
    /// Hold `fd` for `session` and return the serial its signal carries.
    ///
    /// A paste the application has not taken by the deadline is dropped, so
    /// the pasting client reads nothing rather than waiting forever.
    pub fn hold(transfers: &Arc<Mutex<Transfers>>, session: OwnedObjectPath, fd: OwnedFd) -> u32 {
        let (serial, deadline) = {
            let mut held = transfers.lock().unwrap();
            held.next_serial += 1;
            let serial = held.next_serial;
            held.pending.insert(serial, (session, fd));
            (serial, held.deadline)
        };
        let transfers = Arc::clone(transfers);
        std::thread::spawn(move || {
            std::thread::sleep(deadline);
            transfers.lock().unwrap().pending.remove(&serial);
        });
        serial
    }

    /// `session` closed: drop its pastes, so their clients read nothing.
    pub fn end(&mut self, session: &OwnedObjectPath) {
        self.pending.retain(|_, (held, _)| held != session);
    }
}

/// The `Clipboard` backend object.
pub struct Clipboard {
    pub(crate) remoting: Remoting,
}

#[zbus::interface(name = "org.freedesktop.impl.portal.Clipboard")]
impl Clipboard {
    /// Ask for the clipboard in the session's grant. Called before `Start`.
    async fn request_clipboard(
        &self,
        session_handle: OwnedObjectPath,
        _options: HashMap<String, OwnedVariant>,
    ) -> fdo::Result<()> {
        self.remoting.remotes.ask_for_the_clipboard(&session_handle)
    }

    /// Offer the application's data as the clipboard.
    async fn set_selection(
        &self,
        session_handle: OwnedObjectPath,
        options: HashMap<String, OwnedVariant>,
    ) -> fdo::Result<()> {
        self.remoting.remotes.sharing(&session_handle)?;
        let mime_types = options
            .get("mime_types")
            .and_then(|value| Vec::<String>::try_from(value.try_clone().ok()?).ok())
            .ok_or_else(|| fdo::Error::InvalidArgs("no mime_types".into()))?;
        self.remoting.select(Selection::Offer {
            session: session_handle,
            mime_types,
        })
    }

    /// The pipe to write the paste `serial` asked for.
    async fn selection_write(
        &self,
        session_handle: OwnedObjectPath,
        serial: u32,
    ) -> fdo::Result<zbus::OwnedFd> {
        let mut transfers = self.remoting.transfers.lock().unwrap();
        match transfers.pending.remove(&serial) {
            Some((session, fd)) if session == session_handle => Ok(fd.into()),
            Some(other) => {
                transfers.pending.insert(serial, other);
                Err(fdo::Error::AccessDenied(format!(
                    "paste {serial} is another session's"
                )))
            }
            None => Err(fdo::Error::InvalidArgs(format!("no paste {serial}"))),
        }
    }

    /// The application is done with paste `serial`. One it never took is
    /// dropped, so the pasting client reads nothing.
    async fn selection_write_done(
        &self,
        session_handle: OwnedObjectPath,
        serial: u32,
        _success: bool,
    ) -> fdo::Result<()> {
        let mut transfers = self.remoting.transfers.lock().unwrap();
        if transfers
            .pending
            .get(&serial)
            .is_some_and(|(session, _)| *session == session_handle)
        {
            transfers.pending.remove(&serial);
        }
        Ok(())
    }

    /// A pipe the clipboard, as `mime_type`, is written into.
    async fn selection_read(
        &self,
        session_handle: OwnedObjectPath,
        mime_type: String,
    ) -> fdo::Result<zbus::OwnedFd> {
        self.remoting.remotes.sharing(&session_handle)?;
        let (read, write) =
            std::io::pipe().map_err(|why| fdo::Error::Failed(format!("no pipe: {why}")))?;
        self.remoting.select(Selection::Read {
            mime_type,
            into: write.into(),
        })?;
        Ok(OwnedFd::from(read).into())
    }

    #[zbus(property(emits_changed_signal = "const"), name = "version")]
    fn version(&self) -> u32 {
        INTERFACE_VERSION
    }
}

/// The `SelectionOwnerChanged` options for one session.
pub(crate) fn owner_changed(
    mime_types: &[String],
    is_owner: bool,
) -> HashMap<String, OwnedVariant> {
    HashMap::from([
        (
            "mime_types".to_string(),
            OwnedVariant::try_from(Variant::from(mime_types.to_vec()))
                .expect("strings are ownable"),
        ),
        ("session_is_owner".to_string(), OwnedVariant::from(is_owner)),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use zbus::export::ordered_stream::OrderedStreamExt;

    use domicile_protocol::{Devices, PortalAnswer, PortalKind, RemoteDesktopDialog};
    use zbus::MatchRule;
    use zbus::MessageStream;

    use crate::fixture::{call, next, options, path, served, starting, Results, Served, SESSION};
    use domicile_portal::restore::Tokens;

    const CLIPBOARD: &str = "org.freedesktop.impl.portal.Clipboard";
    const TEXT: &str = "text/plain;charset=utf-8";

    /// A session that asked for the keyboard and the clipboard, granted
    /// `clipboard`.
    fn sharing(served: &Served, clipboard: bool) -> Results {
        let started = starting(served, options(vec![("types", Variant::from(1u32))]), true);
        let (items, _) = next(served);
        assert_eq!(
            items[0].kind,
            PortalKind::RemoteDesktop(RemoteDesktopDialog {
                devices: Devices {
                    keyboard: true,
                    ..Devices::default()
                },
                clipboard: true,
            })
        );
        served.remoting.queue.answer(
            items[0].id,
            PortalAnswer::RemoteDesktop {
                devices: Devices {
                    keyboard: true,
                    ..Devices::default()
                },
                clipboard,
            },
        );
        started.join().expect("Start returned").1
    }

    fn signals(served: &Served, member: &'static str) -> MessageStream {
        zbus::block_on(MessageStream::for_match_rule(
            MatchRule::builder()
                .msg_type(zbus::message::Type::Signal)
                .interface(CLIPBOARD)
                .member(member)
                .build()
                .expect("a match rule"),
            &served.client,
            None,
        ))
        .expect("listening")
    }

    fn read_all(fd: OwnedFd) -> String {
        let mut read = String::new();
        std::fs::File::from(fd)
            .read_to_string(&mut read)
            .expect("it reads");
        read
    }

    #[track_caller]
    fn selected(served: &Served) -> Selection {
        served
            .selections
            .recv_timeout(Duration::from_secs(10))
            .expect("the backend asked the clipboard")
    }

    #[test]
    fn a_session_shares_the_clipboard_when_the_user_lets_it() {
        let served = served(Tokens::load(None));
        let results = sharing(&served, true);

        assert_eq!(
            results.get("clipboard_enabled"),
            Some(&OwnedVariant::from(true))
        );
    }

    #[test]
    fn a_session_the_user_kept_off_the_clipboard_cannot_set_it() {
        let served = served(Tokens::load(None));
        sharing(&served, false);

        let refused = call(
            &served.client,
            CLIPBOARD,
            "SetSelection",
            &(
                path(SESSION),
                options(vec![("mime_types", Variant::from(vec![TEXT]))]),
            ),
        );

        assert!(refused.is_err());
    }

    /// A client pasting the session's offer: its read end, and the serial
    /// the application heard.
    fn pasting(served: &Served) -> (OwnedFd, u32) {
        let mut transfers = signals(served, "SelectionTransfer");
        call(
            &served.client,
            CLIPBOARD,
            "SetSelection",
            &(
                path(SESSION),
                options(vec![("mime_types", Variant::from(vec![TEXT]))]),
            ),
        )
        .expect("SetSelection answered");
        let Selection::Offer {
            session,
            mime_types,
        } = selected(served)
        else {
            panic!("an offer")
        };
        assert_eq!(
            (session.as_str(), mime_types),
            (SESSION, vec![TEXT.to_string()])
        );

        // The Wayland thread hands over the client's pipe.
        let (pasted, paste) = std::io::pipe().expect("a pipe");
        served.remoting.transfer(session, TEXT.into(), paste.into());
        let signal = std::iter::from_fn(|| zbus::block_on(transfers.next()))
            .next()
            .expect("a signal")
            .expect("read");
        let (_, mime_type, serial): (OwnedObjectPath, String, u32) =
            signal.body().deserialize().expect("its arguments");
        assert_eq!(mime_type, TEXT);
        (pasted.into(), serial)
    }

    /// Whether `pasted` reaches its end, empty, within ten seconds.
    fn ends_empty(pasted: OwnedFd) -> bool {
        let (read, reading) = std::sync::mpsc::channel();
        std::thread::spawn(move || read.send(read_all(pasted)));
        reading.recv_timeout(Duration::from_secs(10)) == Ok(String::new())
    }

    #[test]
    fn a_client_pasting_the_sessions_offer_is_written_by_the_application() {
        let served = served(Tokens::load(None));
        sharing(&served, true);
        let (pasted, serial) = pasting(&served);
        let write = call(
            &served.client,
            CLIPBOARD,
            "SelectionWrite",
            &(path(SESSION), serial),
        )
        .expect("SelectionWrite answered");
        let write: zbus::OwnedFd = write.body().deserialize().expect("a pipe");
        std::fs::File::from(OwnedFd::from(write))
            .write_all(b"from afar")
            .expect("it writes");
        call(
            &served.client,
            CLIPBOARD,
            "SelectionWriteDone",
            &(path(SESSION), serial, true),
        )
        .expect("SelectionWriteDone answered");

        // Not to the end: the test's own connection keeps a copy of every fd
        // it was sent, so the pipe never closes.
        let mut arrived = [0u8; 9];
        std::fs::File::from(pasted)
            .read_exact(&mut arrived)
            .expect("it reads");
        assert_eq!(&arrived, b"from afar");
    }

    #[test]
    fn a_paste_the_application_never_took_ends_when_the_session_closes() {
        let served = served(Tokens::load(None));
        sharing(&served, true);
        let (pasted, _) = pasting(&served);

        zbus::block_on(served.client.call_method(
            None::<&str>,
            SESSION,
            Some("org.freedesktop.impl.portal.Session"),
            "Close",
            &(),
        ))
        .expect("Close answered");

        assert!(ends_empty(pasted));
    }

    #[test]
    fn a_paste_the_application_never_took_ends_at_its_deadline() {
        let served = served(Tokens::load(None));
        sharing(&served, true);
        served.remoting.transfers.lock().unwrap().deadline = Duration::from_millis(10);
        let (pasted, _) = pasting(&served);

        assert!(ends_empty(pasted));
    }

    #[test]
    fn the_application_reads_the_clipboard_and_hears_it_change() {
        let served = served(Tokens::load(None));
        sharing(&served, true);
        let mut changes = signals(&served, "SelectionOwnerChanged");

        served.remoting.selection_changed(vec![TEXT.into()], None);
        let signal = std::iter::from_fn(|| zbus::block_on(changes.next()))
            .next()
            .expect("a signal")
            .expect("read");
        let (session, changed): (OwnedObjectPath, Results) =
            signal.body().deserialize().expect("its arguments");
        assert_eq!(session.as_str(), SESSION);
        assert_eq!(changed, owner_changed(&[TEXT.into()], false));

        let read = call(
            &served.client,
            CLIPBOARD,
            "SelectionRead",
            &(path(SESSION), TEXT),
        )
        .expect("SelectionRead answered");
        let read: zbus::OwnedFd = read.body().deserialize().expect("a pipe");
        let Selection::Read { mime_type, into } = selected(&served) else {
            panic!("a read")
        };
        assert_eq!(mime_type, TEXT);
        std::fs::File::from(into)
            .write_all(b"copied here")
            .expect("it writes");

        assert_eq!(read_all(read.into()), "copied here");
    }
}

//! The RemoteDesktop and Clipboard portals, which share their sessions: a
//! Clipboard call names a RemoteDesktop session granted the clipboard.
//!
//! [`Remoting`] holds what both backends share. The compositor attaches the
//! EIS server and the Wayland thread's clipboard, and hands what a backend
//! [`Told`] back to [`Remoting::heard`] on the portal thread, which sends the
//! signals. See `docs/PORTALS.md`.

mod clipboard;
#[cfg(test)]
mod fixture;
mod remote_desktop;

use std::os::fd::OwnedFd;
use std::sync::{Arc, Mutex, OnceLock};

use domicile_eis::Eis;
use domicile_portal::queue::Queue;
use domicile_portal::restore::Tokens;
use domicile_portal::OBJECT_PATH;
use tracing::debug;
use zbus::OwnedObjectPath;

use self::clipboard::{owner_changed, Transfers};
pub use self::clipboard::{Clipboard, Selection};
pub use self::remote_desktop::RemoteDesktop;
use self::remote_desktop::Remotes;

/// The Clipboard interface, for its signals.
const CLIPBOARD: &str = "org.freedesktop.impl.portal.Clipboard";

/// What a backend asks the portal thread to do, through [`Remoting::heard`].
#[derive(Debug)]
pub enum Told {
    /// End the session at this handle, as when the shell stops it.
    End(OwnedObjectPath),
    /// The clipboard now offers `mime_types`, from `owner` if a session set
    /// it.
    SelectionChanged {
        mime_types: Vec<String>,
        owner: Option<OwnedObjectPath>,
    },
    /// A client is pasting `session`'s offer as `mime_type` into `fd`.
    Transfer {
        session: OwnedObjectPath,
        mime_type: String,
        fd: OwnedFd,
    },
}

/// Hands a [`Selection`] to the Wayland thread.
type Select = dyn Fn(Selection) + Send + Sync;

/// What the RemoteDesktop and Clipboard backends share. Cheap to clone.
#[derive(Clone)]
pub struct Remoting {
    queue: Arc<Queue>,
    /// Set once the Wayland loop serves EIS.
    eis: Arc<OnceLock<Eis>>,
    remotes: Arc<Remotes>,
    tokens: Arc<Mutex<Tokens>>,
    /// Where clipboard requests go on the Wayland thread; see
    /// [`Remoting::attach`].
    selections: Arc<OnceLock<Box<Select>>>,
    transfers: Arc<Mutex<Transfers>>,
    tell: Arc<dyn Fn(Told) + Send + Sync>,
}

impl Remoting {
    /// Sessions asked through `queue`'s dialogs, emulating input through
    /// `eis` once it is set, keeping grants in `tokens`, and telling the
    /// portal thread through `tell`.
    pub fn new(
        queue: Arc<Queue>,
        eis: Arc<OnceLock<Eis>>,
        tokens: Tokens,
        tell: impl Fn(Told) + Send + Sync + 'static,
    ) -> Remoting {
        Remoting {
            queue,
            eis,
            remotes: Arc::default(),
            tokens: Arc::new(Mutex::new(tokens)),
            selections: Arc::default(),
            transfers: Arc::default(),
            tell: Arc::new(tell),
        }
    }

    /// The `RemoteDesktop` backend object.
    pub fn remote_desktop(&self) -> RemoteDesktop {
        RemoteDesktop {
            remoting: self.clone(),
        }
    }

    /// The `Clipboard` backend object.
    pub fn clipboard(&self) -> Clipboard {
        Clipboard {
            remoting: self.clone(),
        }
    }

    /// Send clipboard requests to `selections`. Called once, when the
    /// Wayland loop starts.
    pub fn attach(&self, selections: impl Fn(Selection) + Send + Sync + 'static) {
        if self.selections.set(Box::new(selections)).is_err() {
            panic!("the clipboard is attached to one desktop");
        }
    }

    /// The seat's clipboard now offers `mime_types`; `owner` is the session
    /// that set it, if one did.
    pub fn selection_changed(&self, mime_types: Vec<String>, owner: Option<OwnedObjectPath>) {
        (self.tell)(Told::SelectionChanged { mime_types, owner });
    }

    /// A client is pasting `session`'s offer into `fd`.
    pub fn transfer(&self, session: OwnedObjectPath, mime_type: String, fd: OwnedFd) {
        (self.tell)(Told::Transfer {
            session,
            mime_type,
            fd,
        });
    }

    /// Do what a backend asked, on the portal thread's `connection`.
    pub fn heard(&self, connection: &zbus::Connection, told: Told) -> zbus::Result<()> {
        match told {
            Told::End(handle) => zbus::block_on(domicile_portal::session::end(
                connection.object_server(),
                &handle,
            )),
            Told::SelectionChanged { mime_types, owner } => {
                for session in self.remotes.sharing_sessions() {
                    let is_owner = owner.as_ref() == Some(&session);
                    zbus::block_on(connection.emit_signal(
                        None::<&str>,
                        OBJECT_PATH,
                        CLIPBOARD,
                        "SelectionOwnerChanged",
                        &(&session, owner_changed(&mime_types, is_owner)),
                    ))?;
                }
                Ok(())
            }
            Told::Transfer {
                session,
                mime_type,
                fd,
            } => match self.remotes.sharing(&session) {
                Ok(()) => {
                    let serial = Transfers::hold(&self.transfers, session.clone(), fd);
                    zbus::block_on(connection.emit_signal(
                        None::<&str>,
                        OBJECT_PATH,
                        CLIPBOARD,
                        "SelectionTransfer",
                        &(&session, mime_type, serial),
                    ))
                }
                // The session ended after the client asked: dropping the pipe
                // pastes nothing.
                Err(why) => {
                    debug!(%why, "a paste of a portal session's offer found no session");
                    Ok(())
                }
            },
        }
    }

    /// The input server, or an error for the application before it is up.
    fn eis(&self) -> zbus::fdo::Result<&Eis> {
        self.eis
            .get()
            .ok_or_else(|| zbus::fdo::Error::Failed("the desktop takes no input yet".into()))
    }

    /// Hand `selection` to the Wayland thread, or fail before it is up.
    /// The compositor's own screenshot dialog puts its copy on the
    /// clipboard this way too.
    pub fn select(&self, selection: Selection) -> zbus::fdo::Result<()> {
        let select = self
            .selections
            .get()
            .ok_or_else(|| zbus::fdo::Error::Failed("the desktop has no clipboard yet".into()))?;
        select(selection);
        Ok(())
    }
}

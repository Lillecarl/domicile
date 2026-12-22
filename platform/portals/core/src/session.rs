//! `org.freedesktop.impl.portal.Session`: the frontend's handle on a
//! session that outlives one dialog, such as a screen cast.

use std::sync::{Arc, Mutex};

use zbus::message::Header;
use zbus::object_server::{ObjectServer, SignalEmitter};
use zbus::OwnedObjectPath;

use crate::queue::Queue;

/// The `org.freedesktop.impl.portal.Session` version implemented.
const INTERFACE_VERSION: u32 = 1;

/// One session's object. `closed` ends what the session started, taken by
/// whichever of `Close` and [`end`] comes first.
///
/// Neither holds the interface's write lock: `Close` removes the object
/// while it holds the interface's lock, which needs the object server's,
/// and [`end`] holds the object server's while it takes the interface's. A
/// write lock on either side deadlocked the two, and the whole object server
/// with them.
pub struct Session {
    closed: Mutex<Option<Closed>>,
}

type Closed = Box<dyn FnOnce() + Send + Sync>;

impl Session {
    fn take_closed(&self) -> Option<Closed> {
        self.closed.lock().unwrap().take()
    }
}

/// Export a session at `handle`, which the call `header` heads opened, for as
/// long as its frontend is on the bus. `closed` runs once, when the application
/// closes it.
pub async fn open(
    server: &ObjectServer,
    queue: &Arc<Queue>,
    header: &Header<'_>,
    handle: &OwnedObjectPath,
    closed: impl FnOnce() + Send + Sync + 'static,
) -> zbus::Result<bool> {
    // Before the object is there to close.
    queue.frontends.opened(header, handle);
    let holding = Arc::clone(queue);
    let held = handle.clone();
    let closed = move || {
        holding.frontends.closed(&held);
        closed();
    };
    server
        .at(
            handle,
            Session {
                closed: Mutex::new(Some(Box::new(closed))),
            },
        )
        .await
        .map(|taken| taken.is_none())
}

/// End the session at `handle` from the desktop's side, as when the user
/// stops it: what it started ends, the application hears `Closed`, and the
/// object goes. Nothing happens if the application closed it first.
pub async fn end(server: &ObjectServer, handle: &OwnedObjectPath) -> zbus::Result<()> {
    match server.interface::<_, Session>(handle).await {
        Ok(session) => {
            // The application closed it meanwhile: its `Close` takes it down.
            let Some(closed) = session.get().await.take_closed() else {
                return Ok(());
            };
            closed();
            Session::closed_signal(session.signal_emitter()).await?;
            gone(server.remove::<Session, _>(handle).await)
        }
        Err(zbus::Error::InterfaceNotFound) => Ok(()),
        Err(other) => Err(other),
    }
}

/// A removal's result, where an object the other side removed first is gone
/// all the same.
fn gone(removed: zbus::Result<bool>) -> zbus::Result<()> {
    match removed {
        Ok(_) | Err(zbus::Error::InterfaceNotFound) => Ok(()),
        Err(other) => Err(other),
    }
}

#[zbus::interface(name = "org.freedesktop.impl.portal.Session")]
impl Session {
    /// The application ended the session. The object goes with it.
    async fn close(
        &self,
        #[zbus(object_server)] server: &ObjectServer,
        #[zbus(signal_emitter)] emitter: SignalEmitter<'_>,
    ) -> zbus::fdo::Result<()> {
        if let Some(closed) = self.take_closed() {
            closed();
        }
        Ok(gone(server.remove::<Session, _>(emitter.path()).await)?)
    }

    /// The desktop ended the session. See [`end`].
    #[zbus(signal, name = "Closed")]
    async fn closed_signal(emitter: &SignalEmitter<'_>) -> zbus::Result<()>;

    #[zbus(property(emits_changed_signal = "const"), name = "version")]
    fn version(&self) -> u32 {
        INTERFACE_VERSION
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{channel, Receiver};
    use std::thread;
    use std::time::Duration;
    use zbus::export::ordered_stream::OrderedStreamExt;

    use domicile_protocol::Theme;

    use crate::testing::connected;
    use domicile_portal_settings::{Appearance, Settings};

    const HANDLE: &str = "/org/freedesktop/portal/desktop/session/1_7/s";
    /// Far longer than either side takes to answer.
    const ANSWER: Duration = Duration::from_secs(10);

    /// A server with nothing but an object to start its object server, and its
    /// client.
    fn served() -> (zbus::Connection, zbus::Connection) {
        connected(|builder| {
            builder.serve_at(
                "/",
                Settings {
                    theme: Theme::Dark,
                    appearance: Appearance::default(),
                },
            )
        })
    }

    /// Open a session at `handle`, for a call that names no sender.
    fn opened(
        server: &zbus::Connection,
        handle: &OwnedObjectPath,
        closed: impl FnOnce() + Send + Sync + 'static,
    ) -> zbus::Result<bool> {
        let call = zbus::Message::method_call(HANDLE, "CreateSession")
            .build(&())
            .expect("a call");
        zbus::block_on(open(
            server.object_server(),
            &Arc::default(),
            &call.header(),
            handle,
            closed,
        ))
    }

    /// Open a session at [`HANDLE`], and hear it end.
    fn opened_heard(server: &zbus::Connection) -> (OwnedObjectPath, Receiver<()>) {
        let (ended, heard) = channel();
        let handle = OwnedObjectPath::try_from(HANDLE).expect("a path");
        opened(server, &handle, move || {
            ended.send(()).expect("the test listens");
        })
        .expect("opened");
        (handle, heard)
    }

    #[test]
    fn closing_a_session_ends_what_it_started_and_takes_it_down() {
        let (server, client) = served();
        let (_, heard) = opened_heard(&server);
        let close = || {
            zbus::block_on(client.call_method(
                None::<&str>,
                HANDLE,
                Some("org.freedesktop.impl.portal.Session"),
                "Close",
                &(),
            ))
        };

        close().expect("Close answered");

        assert_eq!(heard.try_recv(), Ok(()));
        assert!(close().is_err(), "the session is gone");
    }

    #[test]
    fn the_desktop_ending_a_session_the_application_is_closing_ends_both() {
        let (server, client) = served();
        let (entered, closing) = channel();
        let (go, held) = channel::<()>();
        let held = Mutex::new(held);
        let handle = OwnedObjectPath::try_from(HANDLE).expect("a path");
        opened(&server, &handle, move || {
            entered.send(()).expect("the test listens");
            // Held inside `Close` until the desktop's end is under way.
            held.lock().expect("unpoisoned").recv().ok();
        })
        .expect("opened");
        let (closed, close_answered) = channel();
        thread::spawn(move || {
            closed
                .send(zbus::block_on(client.call_method(
                    None::<&str>,
                    HANDLE,
                    Some("org.freedesktop.impl.portal.Session"),
                    "Close",
                    &(),
                )))
                .ok();
        });
        closing.recv_timeout(ANSWER).expect("Close ran");
        let (ended, end_answered) = channel();
        let ending = server.clone();
        thread::spawn(move || {
            let handle = OwnedObjectPath::try_from(HANDLE).expect("a path");
            ended
                .send(zbus::block_on(end(ending.object_server(), &handle)))
                .ok();
        });
        // The desktop's end has reached the session before `Close` goes on.
        thread::sleep(Duration::from_millis(200));
        go.send(()).expect("Close waits");

        let close = close_answered.recv_timeout(ANSWER).expect("Close answered");
        let end = end_answered.recv_timeout(ANSWER).expect("the end finished");

        assert!(close.is_ok(), "{close:?}");
        assert!(end.is_ok(), "{end:?}");
        assert!(
            zbus::block_on(server.object_server().interface::<_, Session>(HANDLE)).is_err(),
            "the session is gone"
        );
    }

    #[test]
    fn a_session_the_desktop_ends_tells_the_application() {
        let (server, client) = served();
        let (handle, heard) = opened_heard(&server);
        let mut closed = zbus::block_on(zbus::MessageStream::for_match_rule(
            zbus::MatchRule::builder()
                .msg_type(zbus::message::Type::Signal)
                .interface("org.freedesktop.impl.portal.Session")
                .member("Closed")
                .build()
                .expect("a match rule"),
            &client,
            None,
        ))
        .expect("listening");

        zbus::block_on(end(server.object_server(), &handle)).expect("ended");

        assert_eq!(heard.try_recv(), Ok(()));
        let signal = std::iter::from_fn(|| zbus::block_on(closed.next()))
            .next()
            .expect("a signal")
            .expect("read");
        assert_eq!(
            signal.header().path().map(|path| path.as_str()),
            Some(HANDLE)
        );
    }

    #[test]
    fn a_session_says_its_version_under_the_specs_name() {
        let (server, client) = served();
        let handle = OwnedObjectPath::try_from(HANDLE).expect("a path");
        opened(&server, &handle, || {}).expect("opened");

        let version: zbus::OwnedVariant = zbus::block_on(client.call_method(
            None::<&str>,
            HANDLE,
            Some("org.freedesktop.DBus.Properties"),
            "Get",
            &("org.freedesktop.impl.portal.Session", "version"),
        ))
        .expect("Get answered")
        .body()
        .deserialize()
        .expect("a value");

        assert_eq!(u32::try_from(version), Ok(INTERFACE_VERSION));
    }
}

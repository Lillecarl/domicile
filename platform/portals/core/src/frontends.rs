//! What each portal frontend holds open: its `Request` and `Session` objects.
//!
//! Only the frontend closes them, so whatever one still holds when it leaves
//! the bus ends with it.

use std::collections::HashMap;
use std::sync::Mutex;

use zbus::message::Header;
use zbus::object_server::ObjectServer;
use zbus::OwnedObjectPath;

use crate::{request, session};

/// Each open object, and the unique bus name of the frontend that opened it.
#[derive(Default)]
pub struct Frontends(Mutex<HashMap<OwnedObjectPath, String>>);

impl Frontends {
    /// The call `header` heads opened `handle`.
    pub(crate) fn opened(&self, header: &Header<'_>, handle: &OwnedObjectPath) {
        // A connection with no bus, as in tests, names no sender.
        if let Some(frontend) = header.sender() {
            self.0
                .lock()
                .unwrap()
                .insert(handle.clone(), frontend.to_string());
        }
    }

    /// `handle` closed.
    pub(crate) fn closed(&self, handle: &OwnedObjectPath) {
        self.0.lock().unwrap().remove(handle);
    }

    /// `frontend`, a unique bus name, left the bus: end what it holds.
    pub async fn left(&self, server: &ObjectServer, frontend: &str) -> zbus::Result<()> {
        let held: Vec<OwnedObjectPath> = self
            .0
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, by)| *by == frontend)
            .map(|(handle, _)| handle.clone())
            .collect();
        for handle in held {
            // Each ends nothing where the handle is the other's.
            session::end(server, &handle).await?;
            request::end(server, &handle).await?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    use domicile_protocol::{AccessDialog, PortalAnswer, PortalKind};

    use crate::queue::{ask, Queue};
    use crate::testing::{connected, listened_queue, next, path};
    use crate::OBJECT_PATH;

    /// Opens a session at `/s<handle>` and a dialog at `/r<handle>`.
    struct Opener {
        queue: Arc<Queue>,
        ended: std::sync::mpsc::Sender<String>,
    }

    #[zbus::interface(name = "org.example.Opener")]
    impl Opener {
        async fn open(
            &self,
            #[zbus(object_server)] server: &ObjectServer,
            #[zbus(header)] header: Header<'_>,
            session: OwnedObjectPath,
            request: OwnedObjectPath,
        ) -> bool {
            let ended = self.ended.clone();
            let name = session.to_string();
            session::open(server, &self.queue, &header, &session, move || {
                ended.send(name).expect("the test listens");
            })
            .await
            .expect("opened");
            let kind = PortalKind::Access(AccessDialog {
                title: "Use the camera?".into(),
                subtitle: String::new(),
                body: String::new(),
                grant_label: None,
                deny_label: None,
                destructive: false,
            });
            let app_id = request.to_string();
            ask(&self.queue, server, &header, request, app_id, "", kind).await
                == PortalAnswer::Refused
        }
    }

    #[test]
    fn what_a_frontend_holds_ends_when_it_leaves() {
        let (queue, published) = listened_queue();
        let (ended, heard) = std::sync::mpsc::channel();
        let (server, client) = connected(|builder| {
            builder.serve_at(
                OBJECT_PATH,
                Opener {
                    queue: Arc::clone(&queue),
                    ended,
                },
            )
        });
        for (frontend, session, request) in [(":1.7", "/s7", "/r7"), (":1.8", "/s8", "/r8")] {
            let message = zbus::Message::method_call(OBJECT_PATH, "Open")
                .interface("org.example.Opener")
                .sender(frontend)
                .build(&(path(session), path(request)))
                .expect("a call");
            zbus::block_on(client.send(&message)).expect("sent");
            next(&published);
        }

        zbus::block_on(queue.frontends.left(server.object_server(), ":1.7")).expect("ended");

        assert_eq!(heard.try_iter().collect::<Vec<_>>(), ["/s7"]);
        let (dialogs, _) = next(&published);
        assert_eq!(
            dialogs
                .iter()
                .map(|dialog| dialog.app_id.as_str())
                .collect::<Vec<_>>(),
            ["/r8"]
        );
        let close = |handle: &str, interface: &str| {
            zbus::block_on(client.call_method(
                None::<&str>,
                handle,
                Some(format!("org.freedesktop.impl.portal.{interface}")),
                "Close",
                &(),
            ))
        };
        assert!(close("/s7", "Session").is_err(), "its session is gone");
        assert!(close("/r7", "Request").is_err(), "its request is gone");
        assert!(close("/s8", "Session").is_ok());
        assert!(close("/r8", "Request").is_ok());
    }
}

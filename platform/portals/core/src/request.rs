//! `org.freedesktop.impl.portal.Request`: the frontend's handle on one
//! call, exported while its dialog waits, or while an inhibitor holds.

use std::sync::{Arc, Mutex};

use zbus::message::Header;
use zbus::object_server::{ObjectServer, SignalEmitter};
use zbus::OwnedObjectPath;

use crate::queue::Queue;

/// One call's `Request` object.
pub struct Request {
    stage: Arc<Mutex<Stage>>,
    queue: Arc<Queue>,
}

/// How far a call is.
pub(crate) enum Stage {
    /// Finding out what to ask, with no dialog yet.
    Preparing,
    /// Its dialog, under this id, is with the shell.
    Asking(u32),
    /// Nothing to ask: closing it runs this.
    Holding(Box<dyn FnOnce() + Send + Sync>),
    /// The application gave up on it.
    Closed,
}

impl Request {
    /// The dialog it has up.
    pub fn dialog(&self) -> Option<u32> {
        match *self.stage.lock().unwrap() {
            Stage::Asking(id) => Some(id),
            Stage::Preparing | Stage::Holding(_) | Stage::Closed => None,
        }
    }

    /// End what the call started, once.
    fn end(&self, handle: &OwnedObjectPath) {
        self.queue.frontends.closed(handle);
        // Apart from the match, which would keep the lock.
        let stage = std::mem::replace(&mut *self.stage.lock().unwrap(), Stage::Closed);
        match stage {
            Stage::Asking(id) => self.queue.withdraw(id),
            Stage::Holding(closed) => closed(),
            Stage::Preparing | Stage::Closed => {}
        }
    }
}

/// Export a request at `handle` that holds something until the application
/// closes it, which runs `closed`.
pub async fn hold(
    server: &ObjectServer,
    queue: &Arc<Queue>,
    header: &Header<'_>,
    handle: &OwnedObjectPath,
    closed: impl FnOnce() + Send + Sync + 'static,
) -> zbus::Result<()> {
    let stage = Arc::new(Mutex::new(Stage::Holding(Box::new(closed))));
    export(server, queue, header, handle, stage).await
}

/// Export a request at `handle` that is at `stage`.
pub(crate) async fn export(
    server: &ObjectServer,
    queue: &Arc<Queue>,
    header: &Header<'_>,
    handle: &OwnedObjectPath,
    stage: Arc<Mutex<Stage>>,
) -> zbus::Result<()> {
    // Before the object is there to close.
    queue.frontends.opened(header, handle);
    let request = Request {
        stage,
        queue: Arc::clone(queue),
    };
    server.at(handle, request).await.map(|_| ())
}

/// End the request at `handle`, if there is one, as its `Close` does.
pub(crate) async fn end(server: &ObjectServer, handle: &OwnedObjectPath) -> zbus::Result<()> {
    match server.interface::<_, Request>(handle).await {
        Ok(request) => {
            request.get().await.end(handle);
            remove(server, handle).await
        }
        Err(zbus::Error::InterfaceNotFound) => Ok(()),
        Err(other) => Err(other),
    }
}

/// Take the object down. Gone already where a `Close` raced its end.
pub(crate) async fn remove(server: &ObjectServer, handle: &OwnedObjectPath) -> zbus::Result<()> {
    match server.remove::<Request, _>(handle).await {
        Ok(_) | Err(zbus::Error::InterfaceNotFound) => Ok(()),
        Err(other) => Err(other),
    }
}

#[zbus::interface(name = "org.freedesktop.impl.portal.Request")]
impl Request {
    /// The application gave up on the call. The shell stops showing its
    /// dialog, or is never asked, and the call ends with response `2`. An
    /// inhibitor lets go.
    async fn close(
        &self,
        #[zbus(object_server)] server: &ObjectServer,
        #[zbus(signal_emitter)] emitter: SignalEmitter<'_>,
    ) -> zbus::fdo::Result<()> {
        let handle = emitter.path().to_owned().into();
        self.end(&handle);
        Ok(remove(server, &handle).await?)
    }
}

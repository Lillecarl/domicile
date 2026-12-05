//! Two D-Bus connections joined by a socket pair, for testing interfaces
//! without a bus daemon, the options a call sends, and a queue a shell
//! listens to.

use std::collections::HashMap;
use std::os::unix::net::UnixStream;
use std::sync::mpsc::{channel, Receiver};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use domicile_protocol::{Capturing, PortalRequest};
use zbus::connection::Builder;
use zbus::{Connection, ObjectPath, OwnedVariant, Variant};

use crate::queue::Queue;
use crate::OBJECT_PATH;

/// A call's options, or the results of its answer.
pub type Results = HashMap<String, OwnedVariant>;

/// The options `sent`, as a call carries them.
pub fn options(sent: Vec<(&str, Variant<'static>)>) -> Results {
    sent.into_iter()
        .map(|(name, value)| (name.into(), OwnedVariant::try_from(value).expect("ownable")))
        .collect()
}

/// A server, set up by `serve`, and a client connected to it.
pub fn connected(
    serve: impl FnOnce(Builder<'static>) -> Builder<'static>,
) -> (Connection, Connection) {
    connected_both(serve, |client| client)
}

/// As [`connected`], with objects on the client's end too, for a backend
/// that calls back into the application's connection.
pub fn connected_both(
    serve: impl FnOnce(Builder<'static>) -> Builder<'static>,
    serve_client: impl FnOnce(Builder<'static>) -> Builder<'static>,
) -> (Connection, Connection) {
    let (ours, theirs) = UnixStream::pair().expect("a socket pair");
    let server = serve(
        Builder::unix_stream(ours)
            .server(zbus::Guid::generate())
            .p2p(),
    );
    // Both ends must handshake at once.
    let server = thread::spawn(move || zbus::block_on(server.build()).expect("the server end"));
    let client = zbus::block_on(serve_client(Builder::unix_stream(theirs).p2p()).build())
        .expect("the client end");
    (server.join().expect("the server handshook"), client)
}

/// One list the queue publishes: the dialogs and the running sessions.
pub type Published = (Vec<PortalRequest>, Vec<Capturing>);

/// A queue a shell listens to, and each list it publishes.
pub fn listened_queue() -> (Arc<Queue>, Receiver<Published>) {
    let (publish, published) = channel();
    let queue = Arc::new(Queue::default());
    queue.listen(
        move |items, capturing| {
            let _ = publish.send((items, capturing));
        },
        || true,
        |_| None,
    );
    (queue, published)
}

/// The next list `published` sends, within ten seconds.
#[track_caller]
pub fn next(published: &Receiver<Published>) -> Published {
    published
        .recv_timeout(Duration::from_secs(10))
        .expect("the queue published")
}

/// Call `method` of `interface` at [`OBJECT_PATH`] from `client`.
pub fn call<B>(
    client: &Connection,
    interface: &str,
    method: &str,
    body: &B,
) -> zbus::Result<zbus::message::Message>
where
    B: zbus::export::serde::Serialize + zbus::DynamicType,
{
    zbus::block_on(client.call_method(None::<&str>, OBJECT_PATH, Some(interface), method, body))
}

/// `path` as an object path.
pub fn path(path: &str) -> ObjectPath<'_> {
    ObjectPath::try_from(path).expect("a path")
}

/// A request's response code and results.
pub fn reply(message: zbus::message::Message) -> (u32, Results) {
    message.body().deserialize().expect("a response")
}

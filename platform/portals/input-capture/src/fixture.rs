//! The InputCapture backend served over a socket pair, with a real EIS loop
//! behind it, for tests.

use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, OnceLock};
use std::thread;

use domicile_eis::recorded::in_the_background;
use domicile_eis::SeatInput;
use domicile_portal::testing::{self, connected, listened_queue, Published};
use domicile_portal::OBJECT_PATH;

use crate::InputCapture;

pub const SESSION: &str = "/org/freedesktop/portal/desktop/session/1_7/s";
pub const APP: &str = "org.example.Remote";

pub use domicile_portal::testing::{call, options, path, reply, Results};

/// The backend served to a client, over a real EIS loop.
pub struct Served {
    pub client: zbus::Connection,
    pub input_capture: InputCapture,
    pub published: Receiver<Published>,
    /// Input offered to the captures, as the Wayland thread does.
    pub input: Sender<SeatInput>,
    _server: zbus::Connection,
}

pub fn served() -> Served {
    let (queue, published) = listened_queue();
    let background = in_the_background();
    let eis = Arc::new(OnceLock::new());
    let _ = eis.set(background.eis);
    let (tell, told) = channel();
    let input_capture = InputCapture::new(queue, eis, move |told| {
        let _ = tell.send(told);
    });
    let serving = input_capture.clone();
    let (server, client) = connected(move |builder| builder.serve_at(OBJECT_PATH, serving));
    let hearing = server.clone();
    let hearing_capture = input_capture.clone();
    thread::spawn(move || {
        for next in told {
            hearing_capture.heard(&hearing, next).expect("handled");
        }
    });
    Served {
        client,
        input_capture,
        published,
        input: background.input,
        _server: server,
    }
}

#[track_caller]
pub fn next(served: &Served) -> Published {
    testing::next(&served.published)
}

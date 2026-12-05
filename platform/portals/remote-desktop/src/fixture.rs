//! The RemoteDesktop and Clipboard backends served over a socket pair, with a
//! real EIS loop behind them, for tests.

use std::sync::mpsc::{channel, Receiver};
use std::thread;

use std::sync::{Arc, OnceLock};

use domicile_eis::recorded::in_the_background;
use domicile_eis::SeatInput;
use domicile_portal::restore::Tokens;
use domicile_portal::testing::{self, connected, listened_queue, Published};
use domicile_portal::OBJECT_PATH;

use crate::{Remoting, Selection};

const REMOTE_DESKTOP: &str = "org.freedesktop.impl.portal.RemoteDesktop";

pub const SESSION: &str = "/org/freedesktop/portal/desktop/session/1_7/s";
pub const APP: &str = "org.example.Remote";

pub use domicile_portal::testing::{call, options, path, reply, Results};

/// The backend served to a client, over a real EIS loop.
pub struct Served {
    pub client: zbus::Connection,
    pub remoting: Remoting,
    pub published: Receiver<Published>,
    pub injected: Receiver<SeatInput>,
    /// What the backends asked of the clipboard.
    pub selections: Receiver<Selection>,
    _server: zbus::Connection,
}

pub fn served(tokens: Tokens) -> Served {
    let (queue, published) = listened_queue();
    let background = in_the_background();
    let eis = Arc::new(OnceLock::new());
    let _ = eis.set(background.eis);
    let (tell, told) = channel();
    let remoting = Remoting::new(queue, eis, tokens, move |told| {
        let _ = tell.send(told);
    });
    let (select, selections) = channel();
    remoting.attach(move |selection| {
        let _ = select.send(selection);
    });
    let serving = remoting.clone();
    let (server, client) = connected(move |builder| {
        builder
            .serve_at(OBJECT_PATH, serving.remote_desktop())
            .serve_at(OBJECT_PATH, serving.clipboard())
    });
    let hearing = server.clone();
    let hearing_remoting = remoting.clone();
    thread::spawn(move || {
        for next in told {
            hearing_remoting.heard(&hearing, next).expect("handled");
        }
    });
    Served {
        client,
        remoting,
        published,
        injected: background.injected,
        selections,
        _server: server,
    }
}

/// Create a RemoteDesktop session that selects `asked`, and asks for the
/// clipboard if `clipboard` is set, and start it on another thread.
pub fn starting(
    served: &Served,
    asked: Results,
    clipboard: bool,
) -> thread::JoinHandle<(u32, Results)> {
    let create = call(
        &served.client,
        REMOTE_DESKTOP,
        "CreateSession",
        &(path("/r/1"), path(SESSION), APP, Results::new()),
    )
    .expect("CreateSession answered");
    assert_eq!(reply(create).0, 0);
    let select = call(
        &served.client,
        REMOTE_DESKTOP,
        "SelectDevices",
        &(path("/r/2"), path(SESSION), APP, asked),
    )
    .expect("SelectDevices answered");
    assert_eq!(reply(select).0, 0);
    if clipboard {
        call(
            &served.client,
            "org.freedesktop.impl.portal.Clipboard",
            "RequestClipboard",
            &(path(SESSION), Results::new()),
        )
        .expect("RequestClipboard answered");
    }
    let client = served.client.clone();
    thread::spawn(move || {
        let started = zbus::block_on(client.call_method(
            None::<&str>,
            OBJECT_PATH,
            Some(REMOTE_DESKTOP),
            "Start",
            &(path("/r/3"), path(SESSION), APP, "", Results::new()),
        ))
        .expect("Start answered");
        reply(started)
    })
}

#[track_caller]
pub fn next(served: &Served) -> Published {
    testing::next(&served.published)
}

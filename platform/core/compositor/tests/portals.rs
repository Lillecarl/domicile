//! RemoteDesktop and its Clipboard, and Inhibit, over a real session bus.
//!
//! A private `dbus-daemon` stands in for the session bus and the test for
//! `xdg-desktop-portal`. The test chrome answers the dialog, a `reis` client
//! types into a window, and `wl-copy` and `wl-paste` share the clipboard with
//! the session. The backends' own logic is unit-tested in `src/portals/`.

mod running;

use std::collections::HashMap;
use std::io::{Read, Write};
use std::os::fd::OwnedFd;
use std::os::unix::net::UnixStream;
use std::process::Stdio;

use domicile_protocol::{
    ChromeMessage, Devices, HostMessage, PortalAnswer, PortalKind, RemoteDesktopDialog,
};
use reis::ei;
use reis::event::EiEvent;
use zbus::export::ordered_stream::OrderedStreamExt;
use zbus::MatchRule;
use zbus::{Connection, MessageStream};
use zbus::{ObjectPath, OwnedVariant, Variant};

use crate::running::bus::Bus;
use crate::running::Compositor;

const ONE_DISPLAY: &str = r#"
{ "output": { "displays": [{ "name": "left", "size": [1920, 1080] }] } }
"#;

const BACKEND: &str = "org.freedesktop.impl.portal.desktop.domicile";
const OBJECT_PATH: &str = "/org/freedesktop/portal/desktop";
/// The name `xdg-desktop-portal` owns.
const FRONTEND: &str = "org.freedesktop.portal.Desktop";
const ACCESS: &str = "org.freedesktop.impl.portal.Access";
/// The Inhibit portal's logout flag.
const LOGOUT: u32 = 1;
const REMOTE_DESKTOP: &str = "org.freedesktop.impl.portal.RemoteDesktop";
const CLIPBOARD: &str = "org.freedesktop.impl.portal.Clipboard";
const SESSION: &str = "/org/freedesktop/portal/desktop/session/1_9/remote";
const TEXT: &str = "text/plain;charset=utf-8";

type Options = HashMap<String, OwnedVariant>;

fn call<B>(
    connection: &Connection,
    interface: &str,
    method: &str,
    body: &B,
) -> zbus::message::Message
where
    B: zbus::export::serde::Serialize + zbus::DynamicType,
{
    zbus::block_on(connection.call_method(
        Some(BACKEND),
        OBJECT_PATH,
        Some(interface),
        method,
        body,
    ))
    .unwrap_or_else(|why| panic!("{method} failed: {why}"))
}

fn path(path: &str) -> ObjectPath<'_> {
    ObjectPath::try_from(path).expect("a path")
}

fn signals(connection: &Connection, member: &'static str) -> MessageStream {
    zbus::block_on(MessageStream::for_match_rule(
        MatchRule::builder()
            .msg_type(zbus::message::Type::Signal)
            .interface(CLIPBOARD)
            .member(member)
            .build()
            .expect("a match rule"),
        connection,
        None,
    ))
    .expect("listening")
}

/// The fd a call answered with.
fn fd(message: zbus::message::Message) -> OwnedFd {
    let fd: zbus::OwnedFd = message.body().deserialize().expect("an fd");
    fd.into()
}

/// A remote desktop session granted the keyboard and the clipboard: the
/// application asks, and the chrome answers.
fn granted(connection: &Connection, chrome: &mut test_chrome::Chrome) {
    call(
        connection,
        REMOTE_DESKTOP,
        "CreateSession",
        &(
            path("/r/1"),
            path(SESSION),
            "org.example.Remote",
            Options::new(),
        ),
    );
    let keyboard = HashMap::from([("types", Variant::from(1u32))]);
    call(
        connection,
        REMOTE_DESKTOP,
        "SelectDevices",
        &(path("/r/2"), path(SESSION), "org.example.Remote", keyboard),
    );
    call(
        connection,
        CLIPBOARD,
        "RequestClipboard",
        &(path(SESSION), Options::new()),
    );
    let starting = {
        let connection = connection.clone();
        std::thread::spawn(move || {
            let started = call(
                &connection,
                REMOTE_DESKTOP,
                "Start",
                &(
                    path("/r/3"),
                    path(SESSION),
                    "org.example.Remote",
                    "",
                    Options::new(),
                ),
            );
            let (response, results): (u32, Options) =
                started.body().deserialize().expect("Start's reply");
            (response, results)
        })
    };
    let asked = chrome
        .wait_for(|message| {
            matches!(message, HostMessage::PortalRequests { items, .. } if !items.is_empty())
        })
        .expect("the dialog reaches the chrome");
    let HostMessage::PortalRequests { items, .. } = asked else {
        unreachable!("the wait matched on this variant")
    };
    let keyboard_only = Devices {
        keyboard: true,
        ..Devices::default()
    };
    assert_eq!(
        items[0].kind,
        PortalKind::RemoteDesktop(RemoteDesktopDialog {
            devices: keyboard_only,
            clipboard: true,
        })
    );
    chrome
        .say(&ChromeMessage::AnswerPortalRequest {
            id: items[0].id,
            answer: PortalAnswer::RemoteDesktop {
                devices: keyboard_only,
                clipboard: true,
            },
        })
        .expect("the chrome socket takes an answer");
    let (response, results) = starting.join().expect("Start returned");
    assert_eq!(response, 0);
    assert_eq!(
        results.get("clipboard_enabled"),
        Some(&OwnedVariant::from(true))
    );
}

/// Press and release `key` from an EIS client on `socket`.
fn type_over_eis(socket: OwnedFd, key: u32) {
    let context = ei::Context::new(UnixStream::from(socket)).expect("a context");
    let (connection, events) = context
        .handshake_blocking("domicile portal test", ei::handshake::ContextType::Sender)
        .expect("the handshake");
    for event in events {
        match event.expect("an event") {
            EiEvent::SeatAdded(added) => {
                added
                    .seat
                    .bind_capabilities(reis::event::DeviceCapability::Keyboard.into());
                connection.flush().expect("flushed");
            }
            EiEvent::DeviceResumed(resumed) => {
                let device = resumed.device;
                let keyboard = device.interface::<ei::Keyboard>().expect("a keyboard");
                device.device().start_emulating(connection.serial(), 1);
                keyboard.key(key, ei::keyboard::KeyState::Press);
                device.device().frame(connection.serial(), 1);
                keyboard.key(key, ei::keyboard::KeyState::Released);
                device.device().frame(connection.serial(), 2);
                connection.flush().expect("flushed");
                return;
            }
            _ => {}
        }
    }
}

/// Writes `copy` into every paste of the session's offer, as its application.
fn write_each_paste(bus: &Bus, connection: &Connection, copy: &'static [u8]) {
    let mut transfers = signals(connection, "SelectionTransfer");
    let address = bus.address.clone();
    std::thread::spawn(move || {
        // Until the bus goes, at the end of the test.
        while let Some(Ok(transfer)) = zbus::block_on(transfers.next()) {
            let (_, _, serial): (zbus::OwnedObjectPath, String, u32) =
                transfer.body().deserialize().expect("its arguments");
            // Its own connection, dropped after: a connection keeps a copy of
            // every fd it is sent, and a paste is read until the pipe closes.
            let writing =
                zbus::block_on(zbus::connection::Builder::address(address.as_str()).build())
                    .expect("the bus takes a client");
            std::fs::File::from(fd(call(
                &writing,
                CLIPBOARD,
                "SelectionWrite",
                &(path(SESSION), serial),
            )))
            .write_all(copy)
            .expect("the paste is written");
            call(
                &writing,
                CLIPBOARD,
                "SelectionWriteDone",
                &(path(SESSION), serial, true),
            );
        }
    });
}

/// Give the keyboard to the window with this title, and wait until it has it.
fn focus(chrome: &mut test_chrome::Chrome, title: &str) {
    let named = chrome
        .wait_for(|message| {
            matches!(message, HostMessage::AppAppeared { title: Some(named), .. } if named == title)
        })
        .expect("a client that named its window is announced to the chrome");
    let HostMessage::AppAppeared { app_id, .. } = named else {
        unreachable!("the wait matched on this variant")
    };
    chrome
        .say(&ChromeMessage::FocusApp {
            app_id: app_id.clone(),
        })
        .expect("the chrome socket takes a focus");
    chrome
        .wait_for(|message| {
            matches!(message, HostMessage::FocusChanged { app_id: Some(moved) } if *moved == app_id)
        })
        .expect("the keyboard moves to the window the chrome named");
}

#[test]
fn a_remote_desktop_session_types_into_the_focused_window() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let mut typed_into = compositor.client("typed into");
    focus(&mut chrome, "typed into");
    let connection = bus.client_once(BACKEND);
    granted(&connection, &mut chrome);

    let socket = fd(call(
        &connection,
        REMOTE_DESKTOP,
        "ConnectToEIS",
        &(path(SESSION), "org.example.Remote", Options::new()),
    ));
    type_over_eis(socket, 30);

    assert!(
        typed_into.wait_for_trace(", 30, 1)", 1),
        "the focused window never got the key; it traced:\n{}\nthe compositor said:\n{}",
        typed_into.trace(),
        compositor.complaint()
    );
}

#[test]
fn a_remote_desktop_session_shares_the_clipboard_both_ways() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let connection = bus.client_once(BACKEND);
    granted(&connection, &mut chrome);

    // The application's copy, read into the history, which the browser pastes
    // with, and pasted by `wl-paste`.
    write_each_paste(&bus, &connection, b"from afar");
    let offer = HashMap::from([("mime_types", Variant::from(vec![TEXT]))]);
    call(
        &connection,
        CLIPBOARD,
        "SetSelection",
        &(path(SESSION), offer),
    );
    chrome
        .wait_for(|message| {
            matches!(message, HostMessage::Clipboard { entries }
                if entries.first().is_some_and(|entry| entry.preview == "from afar"))
        })
        .expect("the application's copy reaches the shell's history");
    let pasting = compositor
        .command("wl-paste")
        .args(["--no-newline", "--type", TEXT])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("wl-paste starts; it is in `nix develop .#full`");
    let pasted = pasting.wait_with_output().expect("wl-paste finishes");
    assert_eq!(String::from_utf8_lossy(&pasted.stdout), "from afar");

    // `wl-copy`'s copy, read by the application.
    let mut changes = signals(&connection, "SelectionOwnerChanged");
    let mut copying = compositor
        .command("wl-copy")
        .args(["--foreground", "--", "copied here"])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("wl-copy starts");
    let changed = std::iter::from_fn(|| zbus::block_on(changes.next()))
        .map(|signal| signal.expect("read"))
        .find(|signal| {
            let (_, options): (zbus::OwnedObjectPath, Options) =
                signal.body().deserialize().expect("its arguments");
            options.get("session_is_owner") == Some(&OwnedVariant::from(false))
        });
    assert!(changed.is_some(), "the session hears another client copy");
    let mut read = String::new();
    std::fs::File::from(fd(call(
        &connection,
        CLIPBOARD,
        "SelectionRead",
        &(path(SESSION), TEXT),
    )))
    .read_to_string(&mut read)
    .expect("the clipboard is read");
    copying.kill().expect("wl-copy stops");
    copying.wait().expect("wl-copy is reaped");

    assert_eq!(read, "copied here");
}

#[test]
fn an_inhibitor_ends_when_the_frontend_that_took_it_leaves_the_bus() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let frontend = bus.client_once(BACKEND);
    zbus::block_on(frontend.request_name(FRONTEND)).expect("the name is free");
    call(
        &frontend,
        "org.freedesktop.impl.portal.Inhibit",
        "Inhibit",
        &(
            path("/org/freedesktop/portal/desktop/request/1_9/i"),
            "org.example.Editor",
            "",
            LOGOUT,
            Options::new(),
        ),
    );
    chrome
        .wait_for(|message| {
            matches!(message, HostMessage::PortalRequests { items, .. } if !items.is_empty())
        })
        .expect("the inhibitor reaches the chrome");
    // The empty list from before it.
    chrome.pass_over_heard();

    zbus::block_on(frontend.close()).expect("the frontend goes");

    chrome
        .wait_for(|message| {
            matches!(message, HostMessage::PortalRequests { items, .. } if items.is_empty())
        })
        .expect("the inhibitor goes with it");
}

#[test]
fn a_session_and_a_dialog_end_when_their_frontend_leaves_the_bus() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let frontend = bus.client_once(BACKEND);
    zbus::block_on(frontend.request_name(FRONTEND)).expect("the name is free");
    granted(&frontend, &mut chrome);
    // Never answered, so sent without waiting.
    let access = zbus::Message::method_call(OBJECT_PATH, "AccessDialog")
        .destination(BACKEND)
        .interface(ACCESS)
        .build(&(
            path("/org/freedesktop/portal/desktop/request/1_9/a"),
            "org.example.Camera",
            "",
            "Use the camera?",
            "",
            "",
            Options::new(),
        ))
        .expect("a call");
    zbus::block_on(frontend.send(&access)).expect("sent");
    chrome
        .wait_for(|message| {
            matches!(
                message,
                HostMessage::PortalRequests { items, capturing, .. }
                    if !items.is_empty() && !capturing.is_empty()
            )
        })
        .expect("both reach the chrome");
    chrome.pass_over_heard();

    zbus::block_on(frontend.close()).expect("the frontend goes");

    chrome
        .wait_for(|message| {
            matches!(
                message,
                HostMessage::PortalRequests { items, capturing, .. }
                    if items.is_empty() && capturing.is_empty()
            )
        })
        .expect("both go with it");
}

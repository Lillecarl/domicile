//! RemoteDesktop and its Clipboard, InputCapture and Inhibit, over a real
//! session bus.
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
use std::sync::mpsc::Receiver;
use std::time::Duration;

use domicile_eis::recorded::{a_client, a_receiver, Got, Saw};
use domicile_protocol::{
    ChosenTrigger, ChromeMessage, Devices, HostMessage, PortalAnswer, PortalKind,
    RemoteDesktopDialog,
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
const INPUT_CAPTURE: &str = "org.freedesktop.impl.portal.InputCapture";
const GLOBAL_SHORTCUTS: &str = "org.freedesktop.impl.portal.GlobalShortcuts";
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

fn signals(
    connection: &Connection,
    interface: &'static str,
    member: &'static str,
) -> MessageStream {
    zbus::block_on(MessageStream::for_match_rule(
        MatchRule::builder()
            .msg_type(zbus::message::Type::Signal)
            .interface(interface)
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

const KEYBOARD_ONLY: Devices = Devices {
    keyboard: true,
    pointer: false,
    touchscreen: false,
};

/// A remote desktop session granted `devices`, the keyboard or the pointer,
/// and the clipboard: the application asks, and the chrome answers.
fn granted(connection: &Connection, chrome: &mut test_chrome::Chrome, devices: Devices) {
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
    let types = u32::from(devices.keyboard) | u32::from(devices.pointer) << 1;
    let asked = HashMap::from([("types", Variant::from(types))]);
    call(
        connection,
        REMOTE_DESKTOP,
        "SelectDevices",
        &(path("/r/2"), path(SESSION), "org.example.Remote", asked),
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
    assert_eq!(
        items[0].kind,
        PortalKind::RemoteDesktop(RemoteDesktopDialog {
            devices,
            clipboard: true,
        })
    );
    chrome
        .say(&ChromeMessage::AnswerPortalRequest {
            id: items[0].id,
            answer: PortalAnswer::RemoteDesktop {
                devices,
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
    let mut transfers = signals(connection, CLIPBOARD, "SelectionTransfer");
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
fn focus(chrome: &mut test_chrome::Chrome, title: &str) -> String {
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
    app_id
}

/// An enabled InputCapture session with a barrier on the desk's left edge.
/// Returns what its client gets.
fn capturing_past_the_left_edge(
    connection: &Connection,
    chrome: &mut test_chrome::Chrome,
) -> Receiver<Got> {
    const APP: &str = "org.example.Kvm";
    let creating = {
        let connection = connection.clone();
        std::thread::spawn(move || {
            call(
                &connection,
                INPUT_CAPTURE,
                "CreateSession",
                &(path("/r/1"), path(SESSION), APP, "", Options::new()),
            );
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
    chrome
        .say(&ChromeMessage::AnswerPortalRequest {
            id: items[0].id,
            answer: PortalAnswer::InputCapture,
        })
        .expect("the chrome socket takes an answer");
    creating.join().expect("CreateSession returned");
    let got = a_receiver(fd(call(
        connection,
        INPUT_CAPTURE,
        "ConnectToEIS",
        &(path(SESSION), APP, Options::new()),
    )));
    assert_eq!(
        got.recv_timeout(Duration::from_secs(10)),
        Ok(Got::Devices(2))
    );
    let zones = call(
        connection,
        INPUT_CAPTURE,
        "GetZones",
        &(path("/r/2"), path(SESSION), APP, Options::new()),
    );
    let (_, zones): (u32, Options) = zones.body().deserialize().expect("the zones");
    let barrier = HashMap::from([
        ("barrier_id", Variant::from(1u32)),
        ("position", Variant::from((0i32, 0i32, 0i32, 1079i32))),
    ]);
    call(
        connection,
        INPUT_CAPTURE,
        "SetPointerBarriers",
        &(
            path("/r/3"),
            path(SESSION),
            APP,
            Options::new(),
            vec![barrier],
            u32::try_from(&zones["zone_set"]).expect("a serial"),
        ),
    );
    call(
        connection,
        INPUT_CAPTURE,
        "Enable",
        &(path(SESSION), APP, Options::new()),
    );
    got
}

/// The far computer has the pointer from the edge on, so the drag ends there
/// and the window at the edge gets nothing.
#[test]
fn a_drag_to_a_capturing_edge_drops_nothing() {
    const BTN_LEFT: u32 = 0x110;
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let mut from = compositor.client_with("from", &["--drag-out", "a word"]);
    let from_app = focus(&mut chrome, "from");
    let mut at_the_edge = compositor.client_with("at the edge", &["--take-drag", TEXT]);
    let edge_app = focus(&mut chrome, "at the edge");
    let _got = capturing_past_the_left_edge(&bus.client_once(BACKEND), &mut chrome);
    let moved_to = |app_id: &str, x| ChromeMessage::PointerMotion {
        app_id: app_id.to_string(),
        x,
        y: 10.0,
        moved: true,
    };
    let bounds = |app_id: &str, x| ChromeMessage::SetAppBounds {
        app_id: app_id.to_string(),
        position: [x, 0.0],
        size: [100.0, 100.0],
    };
    for said in [
        bounds(&edge_app, 0.0),
        bounds(&from_app, 200.0),
        moved_to(&from_app, 10.0),
        ChromeMessage::PointerButton {
            app_id: from_app.clone(),
            button: BTN_LEFT,
            pressed: true,
        },
    ] {
        chrome.say(&said).expect("the chrome socket takes input");
    }
    assert!(from.wait_for_trace("drag out handled", 1), "it drags");
    chrome
        .say(&moved_to(&edge_app, 10.0))
        .expect("the chrome socket takes input");
    assert!(
        at_the_edge.wait_for_trace("drag action: ", 1),
        "the window takes the drag"
    );

    chrome
        .say(&moved_to(&edge_app, 0.0))
        .expect("the chrome socket takes input");

    assert!(
        at_the_edge.wait_for_trace("drag left", 1),
        "the drag never left; it traced:\n{}",
        at_the_edge.trace()
    );
    assert!(!at_the_edge.trace().contains("drag dropped"));
}

#[test]
fn a_letter_typed_past_a_capture_s_edge_goes_to_its_client() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let _window = compositor.client("beside the edge");
    let app_id = focus(&mut chrome, "beside the edge");
    let got = capturing_past_the_left_edge(&bus.client_once(BACKEND), &mut chrome);
    let key = |pressed, modifiers| ChromeMessage::Key {
        app_id: app_id.clone(),
        keycode: 30,
        pressed,
        modifiers,
    };

    for said in [
        ChromeMessage::SetAppBounds {
            app_id: app_id.clone(),
            position: [0.0, 0.0],
            size: [100.0, 100.0],
        },
        ChromeMessage::PointerMotion {
            app_id: app_id.clone(),
            x: 0.0,
            y: 10.0,
            moved: true,
        },
        key(true, Some(domicile_protocol::KeyModifiers::default())),
        key(false, None),
    ] {
        chrome.say(&said).expect("the chrome socket takes input");
    }

    for expected in [Got::Emulating(1), Got::Key(30, true), Got::Key(30, false)] {
        assert_eq!(got.recv_timeout(Duration::from_secs(10)), Ok(expected));
    }
}

#[test]
fn a_key_and_button_held_as_a_capture_starts_are_let_go_of_for_the_client() {
    const BTN_LEFT: u32 = 0x110;
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let mut held_in = compositor.client("held in");
    let app_id = focus(&mut chrome, "held in");
    let got = capturing_past_the_left_edge(&bus.client_once(BACKEND), &mut chrome);
    let moved_to = |x| ChromeMessage::PointerMotion {
        app_id: app_id.clone(),
        x,
        y: 10.0,
        moved: true,
    };
    for said in [
        ChromeMessage::SetAppBounds {
            app_id: app_id.clone(),
            position: [0.0, 0.0],
            size: [100.0, 100.0],
        },
        moved_to(10.0),
        ChromeMessage::Key {
            app_id: app_id.clone(),
            keycode: 30,
            pressed: true,
            modifiers: None,
        },
        ChromeMessage::PointerButton {
            app_id: app_id.clone(),
            button: BTN_LEFT,
            pressed: true,
        },
    ] {
        chrome.say(&said).expect("the chrome socket takes input");
    }
    assert!(held_in.wait_for_trace(", 30, 1)", 1), "the key is down");
    assert!(
        held_in.wait_for_trace(&format!(", {BTN_LEFT}, 1)"), 1),
        "the button is down"
    );

    chrome
        .say(&moved_to(0.0))
        .expect("the chrome socket takes input");

    assert_eq!(
        got.recv_timeout(Duration::from_secs(10)),
        Ok(Got::Emulating(1))
    );
    for released in [", 30, 0)".to_string(), format!(", {BTN_LEFT}, 0)")] {
        assert!(
            held_in.wait_for_trace(&released, 1),
            "`{released}` never came; it traced:\n{}",
            held_in.trace()
        );
    }
}

/// The compositor drops the releases themselves: the lock refuses them, and a
/// new page never sends them.
#[test]
fn a_capture_client_s_keys_come_up_as_the_desk_locks_or_the_page_starts_again() {
    const LEFT_META: u32 = 125;
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let _held_in = compositor.client("held in");
    let app_id = focus(&mut chrome, "held in");
    let got = capturing_past_the_left_edge(&bus.client_once(BACKEND), &mut chrome);
    let heard = || got.recv_timeout(Duration::from_secs(10));
    let meta_down = ChromeMessage::Key {
        app_id: app_id.clone(),
        keycode: LEFT_META,
        pressed: true,
        modifiers: None,
    };
    for said in [
        ChromeMessage::SetAppBounds {
            app_id: app_id.clone(),
            position: [0.0, 0.0],
            size: [100.0, 100.0],
        },
        ChromeMessage::PointerMotion {
            app_id: app_id.clone(),
            x: 0.0,
            y: 10.0,
            moved: true,
        },
        meta_down.clone(),
    ] {
        chrome.say(&said).expect("the chrome socket takes input");
    }
    assert_eq!(heard(), Ok(Got::Emulating(1)));
    assert_eq!(heard(), Ok(Got::Key(LEFT_META, true)));

    let mut started_again = compositor.chrome();
    assert_eq!(heard(), Ok(Got::Key(LEFT_META, false)));

    started_again
        .say(&meta_down)
        .expect("the chrome socket takes input");
    assert_eq!(heard(), Ok(Got::Key(LEFT_META, true)));
    started_again
        .say(&ChromeMessage::Lock)
        .expect("the chrome socket takes a lock");
    assert_eq!(heard(), Ok(Got::Key(LEFT_META, false)));
}

#[test]
fn a_remote_desktop_session_types_into_the_focused_window() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let mut typed_into = compositor.client("typed into");
    focus(&mut chrome, "typed into");
    let connection = bus.client_once(BACKEND);
    granted(&connection, &mut chrome, KEYBOARD_ONLY);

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

/// krfb and RustDesk send the keysym each key types, whatever Caps Lock does
/// here.
#[test]
fn a_remote_desktop_client_types_the_case_it_asks_for_with_caps_lock_on() {
    assert_eq!(
        letters(&traced_typing(&[
            (CAPS_LOCK, true),
            (CAPS_LOCK, false),
            (CAPITAL_A, true),
            (CAPITAL_A, false),
            (SMALL_A, true),
            (SMALL_A, false),
        ])),
        "Aa"
    );
}

/// The right Shift types the capital, so no left one is held past it.
#[test]
fn a_remote_desktop_clients_right_shift_ends_when_it_comes_up() {
    assert_eq!(
        letters(&traced_typing(&[
            (RIGHT_SHIFT, true),
            (CAPITAL_A, true),
            (RIGHT_SHIFT, false),
            (SMALL_B, true),
            (CAPITAL_A, false),
            (SMALL_B, false),
        ])),
        "Ab"
    );
}

/// Caps Lock makes no Ctrl+Shift+C of Ctrl+C.
#[test]
fn a_remote_desktop_clients_shortcut_gets_no_shift_from_caps_lock() {
    assert_eq!(
        pressed(&traced_typing(&[
            (CAPS_LOCK, true),
            (CAPS_LOCK, false),
            (LEFT_CTRL, true),
            (SMALL_C, true),
            (SMALL_C, false),
            (LEFT_CTRL, false),
        ])),
        [KEY_CAPSLOCK, KEY_LEFTCTRL, KEY_C]
    );
}

/// Ctrl+Alt makes F5 a console switch on a US keyboard, and Shift makes it F5
/// again, which the shortcut must not get.
#[test]
fn a_remote_desktop_clients_ctrl_alt_f5_gets_no_shift() {
    assert_eq!(
        pressed(&traced_typing(&[
            (LEFT_CTRL, true),
            (LEFT_ALT, true),
            (F5, true),
            (F5, false),
            (LEFT_ALT, false),
            (LEFT_CTRL, false),
        ])),
        [KEY_LEFTCTRL, KEY_LEFTALT, KEY_F5]
    );
}

const CAPITAL_A: i32 = 0x41;
const SMALL_A: i32 = 0x61;
const SMALL_B: i32 = 0x62;
const SMALL_C: i32 = 0x63;
const RETURN: i32 = 0xff0d;
const F5: i32 = 0xffc2;
const RIGHT_SHIFT: i32 = 0xffe2;
const LEFT_CTRL: i32 = 0xffe3;
const CAPS_LOCK: i32 = 0xffe5;
const LEFT_ALT: i32 = 0xffe9;

const KEY_ENTER: u32 = 28;
const KEY_LEFTCTRL: u32 = 29;
const KEY_C: u32 = 46;
const KEY_LEFTALT: u32 = 56;
const KEY_CAPSLOCK: u32 = 58;
const KEY_F5: u32 = 63;

/// The trace of a window a remote desktop client types into, pressing and
/// releasing `keysyms`.
fn traced_typing(keysyms: &[(i32, bool)]) -> String {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let mut typed_into = compositor.client("typed into");
    focus(&mut chrome, "typed into");
    let connection = bus.client_once(BACKEND);
    granted(&connection, &mut chrome, KEYBOARD_ONLY);

    // Return comes last, so once it is there the others are.
    for &(keysym, pressed) in keysyms.iter().chain(&[(RETURN, true)]) {
        call(
            &connection,
            REMOTE_DESKTOP,
            "NotifyKeyboardKeysym",
            &(path(SESSION), Options::new(), keysym, u32::from(pressed)),
        );
    }
    assert!(
        typed_into.wait_for_trace(", 28, 1)", 1),
        "the focused window never got the keys; it traced:\n{}",
        typed_into.trace()
    );
    typed_into.trace()
}

/// The evdev keys that went down in a client's `trace`, Return left out.
fn pressed(trace: &str) -> Vec<u32> {
    trace
        .lines()
        .filter_map(|line| arguments(line, "key("))
        .filter(|key| key[3] == 1 && key[2] != KEY_ENTER)
        .map(|key| key[2])
        .collect()
}

/// The `a`s and `b`s a client's `trace` types on a US keyboard.
fn letters(trace: &str) -> String {
    const SHIFT: u32 = 1;
    const LOCK: u32 = 2;
    let mut capitals = false;
    let mut letters = String::new();
    for line in trace.lines() {
        if let Some(modifiers) = arguments(line, "modifiers(") {
            let (depressed, locked) = (modifiers[1], modifiers[3]);
            capitals = (depressed & SHIFT != 0) != (locked & LOCK != 0);
        } else if let Some(key) = arguments(line, "key(") {
            let letter = match key[2..] {
                [30, 1] => "a",
                [48, 1] => "b",
                _ => "",
            };
            letters.push_str(&if capitals {
                letter.to_uppercase()
            } else {
                letter.to_string()
            });
        }
    }
    letters
}

/// The numbers `event` carries, when `line` traces one.
fn arguments(line: &str, event: &str) -> Option<Vec<u32>> {
    let (_, arguments) = line.split_once(&format!(".{event}"))?;
    Some(
        arguments
            .trim_end_matches(')')
            .split(", ")
            .map(|number| number.parse().expect("the event carries numbers"))
            .collect(),
    )
}

#[test]
fn a_remote_desktop_client_reaches_a_display_added_while_it_is_connected() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let connection = bus.client_once(BACKEND);
    let pointer_only = Devices {
        pointer: true,
        ..Devices::default()
    };
    granted(&connection, &mut chrome, pointer_only);
    let seen = a_client(
        fd(call(
            &connection,
            REMOTE_DESKTOP,
            "ConnectToEIS",
            &(path(SESSION), "org.example.Remote", Options::new()),
        )),
        2,
        |_, _| {},
    );
    let displays_reached = || match seen.recv_timeout(Duration::from_secs(10)) {
        Ok(Saw::Devices(devices)) => devices
            .into_iter()
            .find(|(name, _)| name == "absolute pointer")
            .map(|(_, regions)| regions.len()),
        other => panic!("no devices: {other:?}"),
    };
    assert_eq!(displays_reached(), Some(1));

    compositor.reconfigure(
        r#"
{ "output": { "displays": [
  { "name": "left", "size": [1920, 1080] },
  { "name": "right", "position": [1920, 0], "size": [1280, 800] }
] } }
"#,
    );

    assert_eq!(displays_reached(), Some(2));
}

/// Its application can't write a paste any more, so the compositor does.
#[test]
fn a_remote_desktop_sessions_copy_pastes_after_the_session_ends() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let connection = bus.client_once(BACKEND);
    granted(&connection, &mut chrome, KEYBOARD_ONLY);
    write_each_paste(&bus, &connection, b"from afar");
    offer_text(&connection);
    chrome
        .wait_for(|message| {
            matches!(message, HostMessage::Clipboard { entries }
                if entries.first().is_some_and(|entry| entry.preview == "from afar"))
        })
        .expect("the application's copy reaches the shell's history");

    close(&connection);

    let mut pasting = compositor.client_with("pasting", &["--paste"]);
    focus(&mut chrome, "pasting");
    assert!(
        pasting.wait_for_trace("clipboard: from afar", 1),
        "it pasted:\n{}",
        pasting.trace()
    );
}

/// Offer text as the session's copy.
fn offer_text(connection: &Connection) {
    let offer = HashMap::from([("mime_types", Variant::from(vec![TEXT]))]);
    call(
        connection,
        CLIPBOARD,
        "SetSelection",
        &(path(SESSION), offer),
    );
}

/// End the session from the application's side.
fn close(connection: &Connection) {
    zbus::block_on(connection.call_method(
        Some(BACKEND),
        SESSION,
        Some("org.freedesktop.impl.portal.Session"),
        "Close",
        &(),
    ))
    .expect("the session closes");
}

#[test]
fn a_remote_desktop_session_shares_the_clipboard_both_ways() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let connection = bus.client_once(BACKEND);
    granted(&connection, &mut chrome, KEYBOARD_ONLY);

    // The application's copy, read into the history, which the browser pastes
    // with, and pasted by `wl-paste`.
    write_each_paste(&bus, &connection, b"from afar");
    offer_text(&connection);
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
    let mut changes = signals(&connection, CLIPBOARD, "SelectionOwnerChanged");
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

/// Its release would come from the page that saw the press.
#[test]
fn a_global_shortcut_held_as_the_page_starts_again_ends() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let connection = bus.client_once(BACKEND);
    let mut pressed = signals(&connection, GLOBAL_SHORTCUTS, "Activated");
    let mut let_go = signals(&connection, GLOBAL_SHORTCUTS, "Deactivated");
    call(
        &connection,
        GLOBAL_SHORTCUTS,
        "CreateSession",
        &(
            path("/r/1"),
            path(SESSION),
            "org.example.Talk",
            Options::new(),
        ),
    );
    let binding = {
        let connection = connection.clone();
        std::thread::spawn(move || {
            call(
                &connection,
                GLOBAL_SHORTCUTS,
                "BindShortcuts",
                &(
                    path("/r/2"),
                    path(SESSION),
                    vec![("talk", Options::new())],
                    "",
                    Options::new(),
                ),
            );
        })
    };
    let asked = chrome
        .wait_for(|message| {
            matches!(message, HostMessage::PortalRequests { items, .. } if !items.is_empty())
        })
        .expect("the review reaches the chrome");
    let HostMessage::PortalRequests { items, .. } = asked else {
        unreachable!("the wait matched on this variant")
    };
    chrome
        .say(&ChromeMessage::AnswerPortalRequest {
            id: items[0].id,
            answer: PortalAnswer::GlobalShortcuts {
                triggers: vec![ChosenTrigger {
                    id: "talk".into(),
                    trigger: Some("Meta+t".into()),
                }],
            },
        })
        .expect("the chrome socket takes an answer");
    binding.join().expect("BindShortcuts returned");
    let bound = chrome
        .wait_for(|message| {
            matches!(message, HostMessage::PortalRequests { shortcuts, .. } if !shortcuts.is_empty())
        })
        .expect("the shortcut reaches the chrome");
    let HostMessage::PortalRequests { shortcuts, .. } = bound else {
        unreachable!("the wait matched on this variant")
    };
    chrome
        .say(&ChromeMessage::AnswerPortalRequest {
            id: shortcuts[0].id,
            answer: PortalAnswer::Pressed,
        })
        .expect("the chrome socket takes a press");
    zbus::block_on(pressed.next())
        .expect("the bus is up")
        .expect("the application hears the press");

    let _started_again = compositor.chrome();

    let (heard, hearing) = std::sync::mpsc::channel();
    std::thread::spawn(move || heard.send(zbus::block_on(let_go.next())));
    hearing
        .recv_timeout(Duration::from_secs(10))
        .expect("the application hears the release")
        .expect("the bus is up")
        .expect("a signal");
}

#[test]
fn a_password_from_a_remote_desktop_session_is_no_row() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let connection = bus.client_once(BACKEND);
    granted(&connection, &mut chrome, KEYBOARD_ONLY);
    write_each_paste(&bus, &connection, b"from afar");
    let copy = |types: Vec<&str>| {
        let offer = HashMap::from([("mime_types", Variant::from(types))]);
        call(
            &connection,
            CLIPBOARD,
            "SetSelection",
            &(path(SESSION), offer),
        );
    };
    let current = |message: &HostMessage, wanted: bool| {
        matches!(message, HostMessage::Clipboard { entries }
            if entries.len() == 1 && entries.iter().all(|entry| entry.current == wanted))
    };
    copy(vec![TEXT]);
    chrome
        .wait_for(|message| current(message, true))
        .expect("the copy is a row");

    copy(vec![TEXT, "x-kde-passwordManagerHint"]);

    chrome
        .wait_for(|message| current(message, false))
        .expect("the password took the clipboard, and is no row");

    close(&connection);

    // Browser windows paste what the compositor holds, and no engine runs here
    // to ask.
    compositor.wait_for_log("a portal session has gone, and its copy with it");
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

/// What ends the frontend's connection does not matter to the session and the
/// dialog it held: both end.
fn a_session_and_a_dialog_end_once(gone: impl FnOnce(Connection, &mut Bus)) {
    let mut bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let frontend = bus.client_once(BACKEND);
    zbus::block_on(frontend.request_name(FRONTEND)).expect("the name is free");
    granted(&frontend, &mut chrome, KEYBOARD_ONLY);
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

    gone(frontend, &mut bus);

    chrome
        .wait_for(|message| {
            matches!(
                message,
                HostMessage::PortalRequests { items, capturing, .. }
                    if items.is_empty() && capturing.is_empty()
            )
        })
        .expect("both end");
}

#[test]
fn a_session_and_a_dialog_end_when_their_frontend_leaves_the_bus() {
    a_session_and_a_dialog_end_once(|frontend, _| {
        zbus::block_on(frontend.close()).expect("the frontend goes");
    });
}

#[test]
fn a_session_and_a_dialog_end_when_the_bus_does() {
    a_session_and_a_dialog_end_once(|_, bus| bus.stop());
}

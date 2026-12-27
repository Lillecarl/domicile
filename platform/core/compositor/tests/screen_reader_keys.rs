//! A screen reader's keys, over a private session bus. This test is the reader
//! and, on the chrome socket, the engine that reads the keyboard.

mod running;

use std::sync::mpsc::{channel, Receiver, RecvTimeoutError};
use std::time::Duration;

use domicile_protocol::{ChromeMessage, HostMessage, Passphrase, ScreenReaderKey};
use zbus::export::ordered_stream::OrderedStreamExt;
use zbus::fdo::RequestNameFlags;

use crate::running::bus::Bus;
use crate::running::{Compositor, THE_PASSPHRASE};

const MANAGER: &str = "org.freedesktop.a11y.Manager";
const ORCA: &str = "org.gnome.Orca.KeyboardMonitor";

/// Insert, as an XKB keysym.
const INSERT: u32 = 0xff63;

const ON: &str = r#"{ "accessibility": { "screen_reader_keys": true } }"#;

/// How long a key that must not arrive gets to arrive anyway.
const A_WHILE: Duration = Duration::from_millis(500);

fn key(keycode: u16, released: bool) -> ScreenReaderKey {
    ScreenReaderKey {
        released,
        state: 0,
        keysym: u32::from(b't'),
        unichar: u32::from(b't'),
        keycode,
    }
}

/// A desk that is the login session, not one in another desk's window.
fn a_login_session(config: &str, bus: &Bus) -> Compositor {
    Compositor::started_with_env(
        config,
        None,
        &[
            ("DBUS_SESSION_BUS_ADDRESS", bus.address.as_str()),
            ("WAYLAND_DISPLAY", ""),
        ],
    )
}

/// The browser process on a desk, past its `hello`.
fn engine(compositor: &Compositor) -> test_chrome::Chrome {
    let mut chrome = compositor.chrome();
    chrome
        .say(&ChromeMessage::Hello {
            protocol_version: domicile_protocol::PROTOCOL_VERSION,
            checked: false,
        })
        .expect("the chrome socket takes a hello");
    chrome
        .wait_for(|message| matches!(message, HostMessage::Locked { locked: false }))
        .expect("the desk says it is open");
    chrome
}

fn presses(chrome: &mut test_chrome::Chrome, key: ScreenReaderKey) {
    chrome
        .say(&ChromeMessage::ScreenReaderKey { key })
        .expect("the chrome socket takes a key");
}

fn told(chrome: &mut test_chrome::Chrome, wanted: impl Fn(bool, &[u32]) -> bool) {
    chrome
        .wait_for(|message| {
            matches!(message, HostMessage::ScreenReaderGrabs { watched, modifiers, .. }
                if wanted(*watched, modifiers))
        })
        .expect("the engine hears what the reader takes");
}

/// A connection that has Orca's name.
fn orca(bus: &Bus) -> zbus::Connection {
    let reader = bus.client_once(MANAGER);
    zbus::block_on(reader.request_name_with_flags(ORCA, RequestNameFlags::DO_NOT_QUEUE))
        .expect("the name is free");
    reader
}

fn asks<B>(client: &zbus::Connection, method: &str, body: &B) -> zbus::Result<()>
where
    B: serde::Serialize + zbus::zvariant::DynamicType,
{
    zbus::block_on(client.call_method(
        Some(MANAGER),
        "/org/freedesktop/a11y/Manager",
        Some("org.freedesktop.a11y.KeyboardMonitor"),
        method,
        body,
    ))
    .map(drop)
}

/// The keys `client` hears, from its own thread.
fn hears(client: &zbus::Connection) -> Receiver<(bool, u16)> {
    let mut messages = zbus::MessageStream::from(client);
    let (hear, heard) = channel();
    std::thread::spawn(move || {
        while let Some(Ok(message)) = zbus::block_on(messages.next()) {
            if message
                .header()
                .member()
                .is_some_and(|member| member == "KeyEvent")
            {
                let (released, _, _, _, keycode): (bool, u32, u32, u32, u16) =
                    message.body().deserialize().expect("a key");
                if hear.send((released, keycode)).is_err() {
                    break;
                }
            }
        }
    });
    heard
}

fn next(heard: &Receiver<(bool, u16)>) -> (bool, u16) {
    heard
        .recv_timeout(Duration::from_secs(20))
        .expect("the reader hears the key")
}

#[test]
fn a_reader_hears_its_keys_and_nobody_else_does() {
    let bus = Bus::started();
    let compositor = a_login_session(ON, &bus);
    let mut engine = engine(&compositor);
    let reader = orca(&bus);
    let heard = hears(&reader);

    let other = bus.client();
    zbus::block_on(
        zbus::fdo::DBusProxy::new(&other)
            .expect_proxy()
            .add_match_rule(
                zbus::MatchRule::builder()
                    .msg_type(zbus::message::Type::Signal)
                    .sender(MANAGER)
                    .build()
                    .expect("a rule"),
            ),
    )
    .expect("anybody may listen for signals");
    let overheard = hears(&other);

    let refused = asks(&other, "WatchKeyboard", &()).expect_err("only the reader may ask");
    assert!(refused.to_string().contains("AccessDenied"), "{refused}");

    asks(&reader, "WatchKeyboard", &()).expect("the reader may ask");
    asks(
        &reader,
        "SetKeyGrabs",
        &(vec![INSERT], Vec::<(u32, u32)>::new()),
    )
    .expect("the reader may take keys");
    told(&mut engine, |watched, modifiers| {
        watched && modifiers == [INSERT]
    });

    presses(&mut engine, key(28, false));
    presses(&mut engine, key(28, true));
    assert_eq!(next(&heard), (false, 28));
    assert_eq!(next(&heard), (true, 28));
    assert_eq!(
        overheard.recv_timeout(A_WHILE),
        Err(RecvTimeoutError::Timeout)
    );

    drop(heard);
    zbus::block_on(reader.close()).expect("the reader leaves");
    told(&mut engine, |watched, modifiers| {
        !watched && modifiers.is_empty()
    });
}

#[test]
fn a_locked_desk_tells_the_reader_nothing() {
    let bus = Bus::started();
    let compositor = a_login_session(ON, &bus);
    let mut engine = engine(&compositor);
    let reader = orca(&bus);
    let heard = hears(&reader);
    asks(&reader, "WatchKeyboard", &()).expect("the reader may ask");
    told(&mut engine, |watched, _| watched);
    presses(&mut engine, key(28, false));
    assert_eq!(next(&heard), (false, 28));

    engine
        .say(&ChromeMessage::Lock)
        .expect("a lock is asked for");
    told(&mut engine, |watched, _| !watched);
    assert_eq!(next(&heard), (true, 28), "the held key is let go of");
    presses(&mut engine, key(28, true));
    presses(&mut engine, key(38, false));

    engine
        .say(&ChromeMessage::Unlock {
            passphrase: Passphrase::from(THE_PASSPHRASE),
        })
        .expect("the passphrase is offered");
    told(&mut engine, |watched, _| watched);
    presses(&mut engine, key(38, true));
    presses(&mut engine, key(39, false));
    assert_eq!(next(&heard), (false, 39), "no key from the lock is heard");
}

/// The engine reads no keyboard there, so a reader would ask and hear nothing.
#[test]
fn a_desk_in_a_window_leaves_the_reader_to_its_host() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ON, &bus.address);
    compositor.wait_for_log("a screen reader's keys are the host's");
}

#[test]
fn the_config_turns_it_on_and_off() {
    let bus = Bus::started();
    let compositor = a_login_session("{}", &bus);
    let mut engine = engine(&compositor);
    // Served by the same desk from the start, so the other name is late if it
    // ever comes.
    let client = bus.client_once("org.freedesktop.ScreenSaver");
    let served = || {
        zbus::block_on(
            zbus::fdo::DBusProxy::new(&client)
                .expect_proxy()
                .name_has_owner(MANAGER.try_into().expect("a name")),
        )
        .expect("the bus answers")
    };
    assert!(!served());

    compositor.reconfigure(ON);
    let reader = orca(&bus);
    asks(&reader, "WatchKeyboard", &()).expect("the reader may ask");
    told(&mut engine, |watched, _| watched);

    compositor.reconfigure("{}");
    told(&mut engine, |watched, _| !watched);
    let until = std::time::Instant::now() + Duration::from_secs(20);
    while served() {
        assert!(std::time::Instant::now() < until, "the name stays taken");
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// `DBusProxy::new` is a future; the tests here are not.
trait ExpectProxy<'a> {
    fn expect_proxy(self) -> zbus::fdo::DBusProxy<'a>;
}

impl<'a, F> ExpectProxy<'a> for F
where
    F: std::future::Future<Output = zbus::Result<zbus::fdo::DBusProxy<'a>>>,
{
    fn expect_proxy(self) -> zbus::fdo::DBusProxy<'a> {
        zbus::block_on(self).expect("the bus")
    }
}

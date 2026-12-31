//! A locked desktop makes a D-Bus call and hears signals that a polkit rule
//! allows, and no rule can hold up the passphrase.
//!
//! A private `dbus-daemon` stands in for the system bus, and the test for
//! polkit and for the service the lock screen calls.
//! `domicile_host::lock_policy`'s tests cover each answer polkit can give.

mod running;

use std::collections::HashMap;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Mutex;
use std::time::Duration;

use domicile_protocol::{
    Bus as WhichBus, ChromeMessage, HostMessage, Passphrase, SystemErrorKind, SystemEvent,
    SystemReply, SystemRequest,
};
use zbus::{Connection, OwnedVariant};

use crate::running::bus::Bus;
use crate::running::{Compositor, THE_PASSPHRASE};

const A_DESK: &str = r#"
{ "output": { "displays": [{ "name": "left", "size": [1920, 1080] }] } }
"#;

const PATIENCE: Duration = Duration::from_secs(20);

/// polkit, whose rule answers each question with the next of `answers`.
struct Polkit {
    asked: Mutex<Sender<HashMap<String, String>>>,
    answers: Mutex<Receiver<bool>>,
}

#[zbus::interface(name = "org.freedesktop.PolicyKit1.Authority")]
impl Polkit {
    fn check_authorization(
        &self,
        _subject: (String, HashMap<String, OwnedVariant>),
        _action: String,
        details: HashMap<String, String>,
        _flags: u32,
        _cancellation: String,
    ) -> ((bool, bool, HashMap<String, String>),) {
        self.asked
            .lock()
            .unwrap()
            .send(details)
            .expect("the test listens");
        // A test that ends without answering leaves the rule running.
        let authorized = self.answers.lock().unwrap().recv().unwrap_or(false);
        ((authorized, false, HashMap::new()),)
    }
}

/// The service the lock screen calls.
struct Light;

#[zbus::interface(name = "net.example.Light1")]
impl Light {
    fn set(&self, on: bool) -> String {
        format!("the light is {}", if on { "on" } else { "off" })
    }
}

/// The stand-ins on `bus`, what polkit is asked, and its answers.
struct Machine {
    asked: Receiver<HashMap<String, String>>,
    answer: Sender<bool>,
    _polkit: Connection,
    light: Connection,
}

fn machine_on(bus: &Bus) -> Machine {
    let (tell, asked) = channel();
    let (answer, answers) = channel();
    let polkit = bus.client();
    zbus::block_on(async {
        polkit
            .object_server()
            .at(
                "/org/freedesktop/PolicyKit1/Authority",
                Polkit {
                    asked: Mutex::new(tell),
                    answers: Mutex::new(answers),
                },
            )
            .await?;
        polkit.request_name("org.freedesktop.PolicyKit1").await
    })
    .expect("polkit serves");
    let light = bus.client();
    zbus::block_on(async {
        light
            .object_server()
            .at("/net/example/Light", Light)
            .await?;
        light.request_name("net.example.Light").await
    })
    .expect("the light serves");
    Machine {
        asked,
        answer,
        _polkit: polkit,
        light,
    }
}

/// A chrome at a locked desk.
fn a_locked_desk(compositor: &Compositor) -> test_chrome::Chrome {
    let mut chrome = compositor.chrome();
    chrome
        .wait_for(|message| matches!(message, HostMessage::Locked { locked: false }))
        .expect("a page that says hello hears the desk is open");
    chrome
        .say(&ChromeMessage::Lock)
        .expect("the chrome socket takes a lock");
    chrome
        .wait_for(|message| matches!(message, HostMessage::Locked { locked: true }))
        .expect("the desk locks");
    chrome
}

fn turn_the_light_on(chrome: &mut test_chrome::Chrome, id: u32) {
    chrome
        .say(&ChromeMessage::SystemRequest {
            id,
            request: SystemRequest::DbusCall {
                bus: WhichBus::System,
                destination: "net.example.Light".into(),
                path: "/net/example/Light".into(),
                interface: "net.example.Light1".into(),
                member: "Set".into(),
                signature: "b".into(),
                body: "[true]".into(),
            },
        })
        .expect("the chrome socket takes a system call");
}

fn listen_to_the_light(chrome: &mut test_chrome::Chrome, id: u32) {
    chrome
        .say(&ChromeMessage::SystemRequest {
            id,
            request: SystemRequest::DbusMatch {
                bus: WhichBus::System,
                sender: Some("net.example.Light".into()),
                path: None,
                interface: Some("net.example.Light1".into()),
                member: None,
            },
        })
        .expect("the chrome socket takes a system call");
}

fn reply(chrome: &mut test_chrome::Chrome, id: u32) -> SystemReply {
    let answered = chrome
        .wait_for(|message| matches!(message, HostMessage::SystemReply { id: to, .. } if *to == id))
        .expect("the call is answered");
    let HostMessage::SystemReply { reply, .. } = answered else {
        unreachable!("the wait matched on this variant")
    };
    reply
}

#[test]
fn a_locked_desk_makes_only_the_calls_a_rule_allows() {
    let bus = Bus::started();
    let machine = machine_on(&bus);
    let compositor = Compositor::started_on_a_system_bus(A_DESK, &bus.address);
    let mut chrome = a_locked_desk(&compositor);

    machine.answer.send(false).unwrap();
    turn_the_light_on(&mut chrome, 1);
    let SystemReply::Failed { error } = reply(&mut chrome, 1) else {
        panic!("a call the rule refuses was made")
    };
    assert_eq!(error.kind, SystemErrorKind::Locked);

    machine.answer.send(true).unwrap();
    turn_the_light_on(&mut chrome, 2);
    assert_eq!(
        reply(&mut chrome, 2),
        SystemReply::Returned {
            signature: "s".into(),
            body: r#"["the light is on"]"#.into(),
        }
    );

    let asked: Vec<_> = machine.asked.try_iter().collect();
    assert_eq!(asked.len(), 2, "{asked:?}");
    let said = compositor.complaint();
    assert_eq!(
        said.matches(
            "a polkit rule allowed the lock screen's D-Bus call: \
             net.example.Light1.Set of net.example.Light at /net/example/Light"
        )
        .count(),
        1,
        "only the call that was made is logged:\n{said}"
    );
}

#[test]
fn a_locked_desk_hears_only_the_signals_a_rule_allows() {
    let bus = Bus::started();
    let machine = machine_on(&bus);
    let compositor = Compositor::started_on_a_system_bus(A_DESK, &bus.address);
    let mut chrome = a_locked_desk(&compositor);

    machine.answer.send(false).unwrap();
    listen_to_the_light(&mut chrome, 1);
    let SystemReply::Failed { error } = reply(&mut chrome, 1) else {
        panic!("a match the rule refuses started")
    };
    assert_eq!(error.kind, SystemErrorKind::Locked);

    machine.answer.send(true).unwrap();
    listen_to_the_light(&mut chrome, 2);
    assert_eq!(reply(&mut chrome, 2), SystemReply::Started);
    zbus::block_on(machine.light.emit_signal(
        None::<&str>,
        "/net/example/Light",
        "net.example.Light1",
        "Turned",
        &(true,),
    ))
    .expect("the light tells");
    chrome
        .wait_for(|message| {
            matches!(
                message,
                HostMessage::SystemEvent {
                    id: 2,
                    event: SystemEvent::Signal { member, .. },
                } if member == "Turned"
            )
        })
        .expect("the lock screen hears the light");

    let said = compositor.complaint();
    assert_eq!(
        said.matches(
            "a polkit rule allowed the lock screen's D-Bus match: \
             net.example.Light1.* of net.example.Light at any path"
        )
        .count(),
        1,
        "only the match that started is logged:\n{said}"
    );
}

/// The page's connection carries the passphrase too, so a rule that never
/// ends must not hold it.
#[test]
fn the_passphrase_opens_the_desk_while_a_rule_runs() {
    unlocks_while_a_rule_runs(turn_the_light_on);
}

#[test]
fn the_passphrase_opens_the_desk_while_a_match_waits_for_a_rule() {
    unlocks_while_a_rule_runs(listen_to_the_light);
}

fn unlocks_while_a_rule_runs(ask: fn(&mut test_chrome::Chrome, u32)) {
    let bus = Bus::started();
    let machine = machine_on(&bus);
    let compositor = Compositor::started_on_a_system_bus(A_DESK, &bus.address);
    let mut chrome = a_locked_desk(&compositor);

    ask(&mut chrome, 1);
    machine
        .asked
        .recv_timeout(PATIENCE)
        .expect("polkit is asked");
    chrome
        .say(&ChromeMessage::Unlock {
            passphrase: Passphrase::from(THE_PASSPHRASE),
        })
        .expect("the chrome socket takes an unlock");

    chrome
        .wait_for(|message| matches!(message, HostMessage::Locked { locked: false }))
        .expect("the passphrase opens the desk with the rule still running");
}

//! Tests for the notification server's own interface,
//! `com.domicile_desktop.Notifications`, beside the spec's
//! (`src/notifications.rs`).

mod running;

use std::collections::HashMap;
use std::sync::mpsc::{channel, Receiver};
use std::time::Duration;

use domicile_protocol::{ChromeMessage, HostMessage};
use zbus::export::ordered_stream::OrderedStreamExt;
use zbus::{message, Connection, MatchRule, MessageStream, Variant};

use crate::running::bus::Bus;
use crate::running::Compositor;

const ONE_DISPLAY: &str = r#"
{ "output": { "displays": [{ "name": "left", "size": [1920, 1080] }] } }
"#;

const NAME: &str = "org.freedesktop.Notifications";
const PATH: &str = "/org/freedesktop/Notifications";

/// `Seen` reads every notification the caller's process sent, as looking at
/// a Wayland client's window reads its: an Electron app on the engine draws
/// none, and Claude Desktop notifies from a module of its own. Another
/// process's notifications stay.
#[test]
fn seen_reads_the_callers_notifications_and_no_others() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let connection = bus.client_once(NAME);
    let _chat = compositor.client_on_a_bus("chat", &["--notify", "From chat"], &bus.address);
    // `chat` notifies once it has the keyboard.
    let chat = appeared(&mut chrome);
    focus(&mut chrome, &chat);
    chrome
        .wait_for(|message| listed(message) == ["From chat"])
        .expect("the other process's notification is listed");
    let mut closings = zbus::block_on(async {
        zbus::Proxy::new(&connection, NAME, PATH, NAME)
            .await?
            .receive_signal("NotificationClosed")
            .await
    })
    .expect("closings are heard");
    let own: u32 = zbus::block_on(connection.call_method(
        Some(NAME),
        PATH,
        Some(NAME),
        "Notify",
        &(
            "app",
            0u32,
            "",
            "Mine",
            "",
            Vec::<&str>::new(),
            HashMap::<&str, Variant<'_>>::new(),
            -1i32,
        ),
    ))
    .expect("the server takes a notification")
    .body()
    .deserialize()
    .expect("Notify answers an id");
    chrome
        .wait_for(|message| listed(message).len() == 2)
        .expect("both are listed");

    zbus::block_on(connection.call_method(
        Some(NAME),
        PATH,
        Some("com.domicile_desktop.Notifications"),
        "Seen",
        &(),
    ))
    .expect("the server answers Seen");

    chrome
        .wait_for(|message| listed(message) == ["From chat"])
        .expect("only the caller's notification is read");
    let closed = zbus::block_on(closings.next()).expect("a closing is said");
    let (id, reason): (u32, u32) = closed.body().deserialize().expect("an id and a reason");
    // 2: dismissed by the user, as looking at its window counts.
    assert_eq!((id, reason), (own, 2));
}

/// The id of the next window the chrome is told about.
fn appeared(chrome: &mut test_chrome::Chrome) -> String {
    let appeared = chrome
        .wait_for(|message| matches!(message, HostMessage::AppAppeared { .. }))
        .expect("a client that opened a window is announced to the chrome");
    let HostMessage::AppAppeared { app_id, .. } = appeared else {
        unreachable!("the wait matched on this variant")
    };
    app_id
}

/// Gives `app_id` the keyboard.
fn focus(chrome: &mut test_chrome::Chrome, app_id: &str) {
    chrome
        .say(&ChromeMessage::FocusApp {
            app_id: app_id.to_string(),
        })
        .expect("the chrome socket takes a focus");
}

/// The summaries of a notifications message, else none.
fn listed(message: &HostMessage) -> Vec<String> {
    match message {
        HostMessage::Notifications { items } => {
            items.iter().map(|item| item.summary.clone()).collect()
        }
        _ => Vec::new(),
    }
}

/// An application notifying over the bus, and what the server tells it.
struct App {
    connection: Connection,
    signals: Receiver<message::Message>,
}

/// What the server told an application, in the spec's words.
#[derive(Debug, PartialEq, Eq)]
enum Told {
    /// `ActivationToken`, and whether the token says anything.
    Token(u32, bool),
    Invoked(u32, String),
    Replied(u32, String),
    /// `NotificationClosed`, and the spec's number for why.
    Closed(u32, u32),
}

/// How long the server gets to say something.
const PATIENCE: Duration = Duration::from_secs(10);

/// `NotificationClosed`'s reasons.
const DISMISSED: u32 = 2;
const CLOSED_BY_ITS_APP: u32 = 3;

impl App {
    fn on(bus: &Bus) -> App {
        let connection = bus.client_once(NAME);
        let rule = MatchRule::builder()
            .msg_type(message::Type::Signal)
            .interface(NAME)
            .build()
            .expect("a match rule");
        let mut told = zbus::block_on(MessageStream::for_match_rule(rule, &connection, None))
            .expect("the bus takes a match");
        let (heard, signals) = channel();
        // On a thread, so a signal that never comes fails a test rather than
        // hanging it.
        std::thread::spawn(move || {
            while let Some(Ok(signal)) = zbus::block_on(told.next()) {
                if heard.send(signal).is_err() {
                    break;
                }
            }
        });
        App {
            connection,
            signals,
        }
    }

    /// Sends a notification that offers `actions`, each a key and a label, and
    /// says its id. It replaces `replaces` unless that is 0.
    fn notify(
        &self,
        replaces: u32,
        summary: &str,
        actions: &[&str],
        hints: HashMap<&str, Variant<'_>>,
    ) -> u32 {
        zbus::block_on(self.connection.call_method(
            Some(NAME),
            PATH,
            Some(NAME),
            "Notify",
            &("app", replaces, "", summary, "", actions, hints, -1i32),
        ))
        .expect("the server takes a notification")
        .body()
        .deserialize()
        .expect("Notify answers an id")
    }

    /// The next signal from the server.
    fn told(&self) -> Told {
        let signal = self
            .signals
            .recv_timeout(PATIENCE)
            .expect("the server says something in time");
        let body = signal.body();
        match signal.header().member().expect("a signal's name").as_str() {
            "ActivationToken" => {
                let (id, token): (u32, String) = body.deserialize().expect("an id and a token");
                Told::Token(id, !token.is_empty())
            }
            "ActionInvoked" => {
                let (id, action) = body.deserialize().expect("an id and an action");
                Told::Invoked(id, action)
            }
            "NotificationReplied" => {
                let (id, text) = body.deserialize().expect("an id and a reply");
                Told::Replied(id, text)
            }
            "NotificationClosed" => {
                let (id, reason) = body.deserialize().expect("an id and a reason");
                Told::Closed(id, reason)
            }
            other => panic!("the server said {other}"),
        }
    }
}

/// The token lets it raise its window, so it comes first. The press reads the
/// rest of the app's notifications too.
#[test]
fn a_pressed_button_tells_the_app_which_and_clears_all_but_a_pressed_resident_one() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let app = App::on(&bus);
    let actions = ["default", "Open", "play", "Play"];
    let resident = HashMap::from([("resident", Variant::from(true))]);
    let song = app.notify(0, "Now playing", &actions, resident);
    let old = app.notify(0, "Old mail", &actions, HashMap::new());

    press(&mut chrome, song, "play");
    assert_eq!(app.told(), Told::Token(song, true));
    assert_eq!(app.told(), Told::Invoked(song, "play".into()));
    assert_eq!(app.told(), Told::Closed(old, DISMISSED));
    chrome
        .wait_for(|message| listed(message) == ["Now playing"])
        .expect("the resident one stays");

    let mail = app.notify(0, "New mail", &actions, HashMap::new());
    press(&mut chrome, mail, "default");
    assert_eq!(app.told(), Told::Token(mail, true));
    assert_eq!(app.told(), Told::Invoked(mail, "default".into()));
    assert_eq!(app.told(), Told::Closed(mail, DISMISSED));
    assert_eq!(app.told(), Told::Closed(song, DISMISSED));
}

/// Presses `action` on notification `id`, as the shell does.
fn press(chrome: &mut test_chrome::Chrome, id: u32, action: &str) {
    chrome
        .say(&ChromeMessage::InvokeNotificationAction {
            id,
            action: action.into(),
        })
        .expect("the chrome socket takes a press");
}

#[test]
fn a_reply_reaches_the_app_and_closes_the_notification() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let app = App::on(&bus);
    let id = app.notify(
        0,
        "Are you there?",
        &["inline-reply", "Reply"],
        HashMap::new(),
    );

    chrome
        .say(&ChromeMessage::ReplyToNotification {
            id,
            text: "On my way".into(),
        })
        .expect("the chrome socket takes a reply");

    assert_eq!(app.told(), Told::Replied(id, "On my way".into()));
    assert_eq!(app.told(), Told::Closed(id, DISMISSED));
}

#[test]
fn an_app_replaces_and_closes_its_own_and_hears_which_the_user_dismissed() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    let mut chrome = compositor.chrome();
    let app = App::on(&bus);
    let download = app.notify(0, "10%", &[], HashMap::new());
    let backup = app.notify(0, "Backed up", &[], HashMap::new());

    assert_eq!(app.notify(download, "90%", &[], HashMap::new()), download);
    chrome
        .wait_for(|message| {
            let mut summaries = listed(message);
            summaries.sort();
            summaries == ["90%", "Backed up"]
        })
        .expect("a replacement takes the old one's place");
    zbus::block_on(app.connection.call_method(
        Some(NAME),
        PATH,
        Some(NAME),
        "CloseNotification",
        &download,
    ))
    .expect("the server closes it");
    assert_eq!(app.told(), Told::Closed(download, CLOSED_BY_ITS_APP));

    // The first is gone already, so only the second is said.
    chrome
        .say(&ChromeMessage::DismissNotifications {
            ids: vec![download, backup],
        })
        .expect("the chrome socket takes a dismissal");
    assert_eq!(app.told(), Told::Closed(backup, DISMISSED));
}

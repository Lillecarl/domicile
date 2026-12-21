//! Tests for the notification server's own interface,
//! `com.domicile_desktop.Notifications`, beside the spec's
//! (`src/notifications.rs`).

mod running;

use std::collections::HashMap;

use domicile_protocol::{ChromeMessage, HostMessage};
use zbus::export::ordered_stream::OrderedStreamExt;
use zbus::Variant;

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

//! Tests for keyboard focus, which the shell decides.
//!
//! A client asks for focus over `xdg-activation`. The compositor forwards a
//! request made since the keyboard last moved to the shell and drops the rest
//! (`src/activation.rs`). Unit tests cover the forwarding. These check real
//! requests on each side of that line, and that the shell's answer moves the
//! seat.
//!
//! A press on a notification or a click on a tray icon also lets its app ask:
//! some apps (Electron before 42, so Slack) raise their window with a token of
//! their own instead of the one the press hands them.

mod running;

use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixStream;

use domicile_protocol::{
    Bus as DbusBus, ChromeMessage, EmulatedInput, HostMessage, SystemRequest, TrayAction, TrayItem,
};

use crate::running::bus::Bus;
use crate::running::Compositor;

const ONE_DISPLAY: &str = r#"
{ "output": { "displays": [{ "name": "left", "size": [1920, 1080] }] } }
"#;

/// Focus sets `activated` on the new window and clears it on the old one.
///
/// Chromium and Electron read `activated` as page focus. Without it, Electron
/// ignores Backspace and shortcuts.
#[test]
fn the_window_with_the_keyboard_is_the_activated_one() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut first = compositor.client("first");
    let first_id = appeared(&mut chrome);
    let mut second = compositor.client("second");
    let second_id = appeared(&mut chrome);

    chrome
        .say(&ChromeMessage::FocusApp { app_id: first_id })
        .expect("the chrome socket takes a focus");
    assert!(
        first.wait_for_trace("activated(true)", 1),
        "the window given the keyboard was never activated; it traced:\n{}",
        first.trace()
    );

    // Count from here: earlier configures also said `false`.
    let inactive = first.trace().matches("activated(false)").count();
    chrome
        .say(&ChromeMessage::FocusApp { app_id: second_id })
        .expect("the chrome socket takes a focus");
    assert!(
        second.wait_for_trace("activated(true)", 1),
        "the window the keyboard moved to was never activated; it traced:\n{}",
        second.trace()
    );
    assert!(
        first.wait_for_trace("activated(false)", inactive + 1),
        "the window the keyboard left was never deactivated; it traced:\n{}",
        first.trace()
    );
}

/// `domicile key --window` types once the shell has given the window the
/// keyboard, not in the window it was in when asked.
#[test]
fn a_key_for_a_window_waits_until_the_shell_gives_it_the_keyboard() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let users = compositor.client("users");
    let users_id = appeared(&mut chrome);
    let mut named = compositor.client("named");
    let (named_id, named_listed) = listed(&mut chrome);
    focus(&mut chrome, &users_id);

    let asking = asks_for_a_key(&compositor, named_listed);
    assert_eq!(
        chrome
            .wait_for(|message| matches!(message, HostMessage::FocusRequested { .. }))
            .expect("the shell is asked to give the window the keyboard"),
        HostMessage::FocusRequested {
            app_id: named_id.clone()
        }
    );
    focus(&mut chrome, &named_id);

    assert_eq!(answered(asking), HostMessage::Emulated { refused: None });
    assert!(
        named.wait_for_trace(&format!(", {EVDEV_KEY_A}, 1)"), 1),
        "the key never reached the window named; it traced:\n{}",
        named.trace()
    );
    assert!(
        !users.trace().contains(&format!(", {EVDEV_KEY_A}, 1)")),
        "the key went to the window the keyboard was in; it traced:\n{}",
        users.trace()
    );
}

/// The shell has the keyboard while a browser window does, and a window that
/// had it before is waited for like any other.
#[test]
fn a_key_waits_for_a_window_the_shell_took_the_keyboard_from() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut named = compositor.client("named");
    let (named_id, named_listed) = listed(&mut chrome);
    focus(&mut chrome, &named_id);
    chrome
        .say(&ChromeMessage::FocusChrome)
        .expect("the chrome socket takes a focus");
    assert!(
        named.wait_for_trace("keys_left(", 1),
        "the keyboard never left the window; it traced:\n{}",
        named.trace()
    );

    let asking = asks_for_a_key(&compositor, named_listed);
    chrome
        .wait_for(|message| matches!(message, HostMessage::FocusRequested { .. }))
        .expect("the shell is asked to give the window the keyboard");
    focus(&mut chrome, &named_id);

    assert_eq!(answered(asking), HostMessage::Emulated { refused: None });
    assert!(
        named.wait_for_trace(&format!(", {EVDEV_KEY_A}, 1)"), 1),
        "the key never reached the window named; it traced:\n{}",
        named.trace()
    );
}

/// Asks for a press of `a` in `window`, as `domicile key --window` does.
fn asks_for_a_key(compositor: &Compositor, window: String) -> UnixStream {
    let mut asking = UnixStream::connect(compositor.socket()).expect("the chrome socket is up");
    let key = |pressed| EmulatedInput::Key {
        key: "a".to_string(),
        pressed,
    };
    let said = serde_json::to_string(&ChromeMessage::Emulate {
        input: vec![EmulatedInput::Focus { window }, key(true), key(false)],
        agent: None,
    })
    .unwrap();
    writeln!(asking, "{said}").expect("the compositor reads the input");
    asking
}

/// The compositor's answer to what was `asked`.
fn answered(asked: UnixStream) -> HostMessage {
    let mut answer = String::new();
    BufReader::new(asked)
        .read_line(&mut answer)
        .expect("the compositor answers");
    serde_json::from_str(&answer).expect("the answer reads")
}

/// `KEY_A` in `linux/input-event-codes.h`.
const EVDEV_KEY_A: u32 = 30;

/// The id of the next window the chrome is told about.
fn appeared(chrome: &mut test_chrome::Chrome) -> String {
    listed(chrome).0
}

/// The id of the next window the chrome is told about, and its
/// `list-windows` id.
fn listed(chrome: &mut test_chrome::Chrome) -> (String, String) {
    let appeared = chrome
        .wait_for(|message| matches!(message, HostMessage::AppAppeared { .. }))
        .expect("a client that opened a window is announced to the chrome");
    let HostMessage::AppAppeared {
        app_id,
        toplevel_id,
        ..
    } = appeared
    else {
        unreachable!("the wait matched on this variant")
    };
    (app_id, toplevel_id)
}

/// A request backed by the user's own focus change reaches the shell, which
/// decides.
#[test]
fn a_request_made_since_the_keyboard_last_moved_reaches_the_shell() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    // Connect before the client: the `hello` replay does not include focus
    // requests.
    let mut chrome = compositor.chrome();
    let _client = compositor.client_with("eager", &["--ask-for-focus-when-entered"]);
    let app_id = appeared(&mut chrome);

    chrome
        .say(&ChromeMessage::FocusApp {
            app_id: app_id.clone(),
        })
        .expect("the chrome socket takes a focus");

    assert_eq!(
        chrome
            .wait_for(|message| matches!(message, HostMessage::FocusRequested { .. }))
            .expect("a request with the serial of the keyboard's last enter is heard"),
        HostMessage::FocusRequested { app_id }
    );
}

/// The shell's spawn of a test client that answers its launch token.
fn launch(chrome: &mut test_chrome::Chrome, from: Option<&str>) {
    chrome
        .say(&ChromeMessage::Spawn {
            command: vec![
                env!("CARGO_BIN_EXE_test-client").to_string(),
                "--title".to_string(),
                "launched".to_string(),
                "--ask-for-focus-with-its-launch-token".to_string(),
            ],
            from: from.map(str::to_string),
        })
        .expect("the chrome socket takes a spawn");
}

/// Whichever the shell hears first: where a launch started, or the request.
fn launch_or_request(chrome: &mut test_chrome::Chrome) -> HostMessage {
    chrome
        .wait_for(|message| {
            matches!(
                message,
                HostMessage::AppLaunchedFrom { .. } | HostMessage::FocusRequested { .. }
            )
        })
        .expect("a window that answers its launch token asks for the keyboard")
}

/// A window that answers its launch's token names where the launch started,
/// before its request, so the shell can open it from there.
#[test]
fn a_launched_window_names_where_its_launch_started() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();

    launch(&mut chrome, Some("launcher"));
    let app_id = appeared(&mut chrome);

    assert_eq!(
        launch_or_request(&mut chrome),
        HostMessage::AppLaunchedFrom {
            app_id: app_id.clone(),
            from: "launcher".to_string(),
        }
    );
    assert_eq!(
        launch_or_request(&mut chrome),
        HostMessage::FocusRequested { app_id }
    );
}

/// A launch that named no start leaves its window naming none.
#[test]
fn a_launch_that_names_no_start_leaves_its_window_naming_none() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();

    launch(&mut chrome, None);
    let app_id = appeared(&mut chrome);

    assert_eq!(
        launch_or_request(&mut chrome),
        HostMessage::FocusRequested { app_id }
    );
}

/// A window that asks for the keyboard back after the user moved on is not
/// heard, so it cannot take focus from where the user went.
#[test]
fn a_window_asking_for_the_keyboard_back_is_not_heard() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let _eager = compositor.client_with("eager", &["--ask-for-focus-when-left"]);
    let eager_id = appeared(&mut chrome);
    let _other = compositor.client("other");
    let other_id = appeared(&mut chrome);
    focus(&mut chrome, &eager_id);

    // The keyboard leaving `eager` makes it ask, with its old enter's serial.
    focus(&mut chrome, &other_id);
    compositor.wait_for_log("focus request from before the keyboard last moved");

    assert_not_heard(&mut chrome, &eager_id);
}

/// A request with no serial says nothing of the user, so it is not heard.
#[test]
fn a_request_without_a_serial_is_not_heard() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let _client = compositor.client_with("eager", &["--ask-for-focus"]);
    let app_id = appeared(&mut chrome);
    compositor.wait_for_log("focus request from before the keyboard last moved");

    assert_not_heard(&mut chrome, &app_id);
}

/// A window whose request is dropped wants attention until it gets the
/// keyboard.
#[test]
fn a_window_not_heard_wants_attention_until_it_has_the_keyboard() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let _client = compositor.client_with("eager", &["--ask-for-focus"]);
    let app_id = appeared(&mut chrome);

    assert_eq!(
        chrome
            .wait_for(|message| matches!(message, HostMessage::AppUrgent { .. }))
            .expect("a dropped request marks its window"),
        HostMessage::AppUrgent {
            app_id: app_id.clone(),
            urgent: true,
        }
    );

    focus(&mut chrome, &app_id);
    assert_eq!(
        chrome
            .wait_for(|message| matches!(message, HostMessage::AppUrgent { .. }))
            .expect("the keyboard arriving clears the mark"),
        HostMessage::AppUrgent {
            app_id,
            urgent: false,
        }
    );
}

/// Pressing an app's notification lets it raise its window with a token of
/// its own, made before the keyboard last moved.
#[test]
fn a_pressed_notifications_app_is_heard_asking_with_its_own_token() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    compositor.wait_for_log("this desktop is the notification server");
    let mut chrome = compositor.chrome();
    let _chat = compositor.client_on_a_bus(
        "chat",
        &["--notify", "New message", "--ask-for-focus-when-left"],
        &bus.address,
    );
    let chat_id = appeared(&mut chrome);
    let _other = compositor.client("other");
    let other_id = appeared(&mut chrome);
    // `chat` notifies once it has the keyboard, so having it does not read
    // the notification.
    focus(&mut chrome, &chat_id);
    let id = notified(&mut chrome);

    chrome
        .say(&ChromeMessage::InvokeNotificationAction {
            id,
            action: "default".into(),
        })
        .expect("the chrome socket takes a press");
    // The keyboard leaving `chat` makes it ask, with its old enter's serial.
    focus(&mut chrome, &other_id);

    assert_eq!(
        chrome
            .wait_for(|message| matches!(message, HostMessage::FocusRequested { .. }))
            .expect("the pressed notification's app is heard"),
        HostMessage::FocusRequested { app_id: chat_id }
    );
}

/// Clicking an app's tray icon hands it a token and lets it raise its window
/// with a token of its own, so a window in a hidden tab or on another
/// workspace is shown.
#[test]
fn a_clicked_tray_icons_app_is_heard_asking_with_its_own_token() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    compositor.wait_for_log("this desktop hosts the system tray");
    let mut chrome = compositor.chrome();
    let mut chat = compositor.client_on_a_bus(
        "chat",
        &["--tray", "--ask-for-focus-when-left"],
        &bus.address,
    );
    let chat_id = appeared(&mut chrome);
    let _other = compositor.client("other");
    let other_id = appeared(&mut chrome);
    focus(&mut chrome, &chat_id);
    let icon = tray_icon(&mut chrome);

    chrome
        .say(&ChromeMessage::ActivateTrayItem {
            id: icon.id,
            action: TrayAction::Primary,
        })
        .expect("the chrome socket takes a click");
    assert!(
        chat.wait_for_trace("tray.clicked()", 1),
        "the tray icon was never clicked; it traced:\n{}",
        chat.trace()
    );
    assert!(
        chat.trace().contains("tray.token("),
        "the tray icon was clicked without a token; it traced:\n{}",
        chat.trace()
    );
    // The keyboard leaving `chat` makes it ask, with its old enter's serial.
    focus(&mut chrome, &other_id);

    assert_eq!(
        chrome
            .wait_for(|message| matches!(message, HostMessage::FocusRequested { .. }))
            .expect("the clicked tray icon's app is heard"),
        HostMessage::FocusRequested { app_id: chat_id }
    );
}

/// Clicking an entry of an app's tray menu, such as "Show Slack", does the
/// same as clicking its icon.
#[test]
fn a_clicked_tray_menus_app_is_heard_asking_with_its_own_token() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(ONE_DISPLAY, &bus.address);
    compositor.wait_for_log("this desktop hosts the system tray");
    let mut chrome = compositor.chrome();
    let mut chat = compositor.client_on_a_bus(
        "chat",
        &["--tray", "--ask-for-focus-when-left"],
        &bus.address,
    );
    let chat_id = appeared(&mut chrome);
    let _other = compositor.client("other");
    let other_id = appeared(&mut chrome);
    focus(&mut chrome, &chat_id);
    let icon = tray_icon(&mut chrome);

    chrome
        .say(&ChromeMessage::SystemRequest {
            id: 1,
            request: SystemRequest::DbusCall {
                bus: DbusBus::Session,
                destination: icon.bus,
                path: icon.menu.expect("the test client's icon has a menu"),
                interface: "com.canonical.dbusmenu".into(),
                member: "Event".into(),
                signature: "isvu".into(),
                body: r#"[1, "clicked", {"signature": "i", "value": 0}, 0]"#.into(),
            },
        })
        .expect("the chrome socket takes a system call");
    assert!(
        chat.wait_for_trace("menu.clicked(1)", 1),
        "the tray menu was never clicked; it traced:\n{}",
        chat.trace()
    );
    assert!(
        chat.trace().contains("tray.token("),
        "the tray menu was clicked without a token; it traced:\n{}",
        chat.trace()
    );
    focus(&mut chrome, &other_id);

    assert_eq!(
        chrome
            .wait_for(|message| matches!(message, HostMessage::FocusRequested { .. }))
            .expect("the clicked tray menu's app is heard"),
        HostMessage::FocusRequested { app_id: chat_id }
    );
}

/// The first tray icon the chrome is told about.
fn tray_icon(chrome: &mut test_chrome::Chrome) -> TrayItem {
    let listed = chrome
        .wait_for(|message| matches!(message, HostMessage::Tray { items } if !items.is_empty()))
        .expect("a registered tray icon is listed to the chrome");
    let HostMessage::Tray { items } = listed else {
        unreachable!("the wait matched on this variant")
    };
    items[0].clone()
}

/// The id of the first notification the chrome is told about.
fn notified(chrome: &mut test_chrome::Chrome) -> u32 {
    let listed = chrome
        .wait_for(
            |message| matches!(message, HostMessage::Notifications { items } if !items.is_empty()),
        )
        .expect("a notification sent is listed to the chrome");
    let HostMessage::Notifications { items } = listed else {
        unreachable!("the wait matched on this variant")
    };
    items[0].id
}

/// Gives `app_id` the keyboard and waits for the chrome to be told.
fn focus(chrome: &mut test_chrome::Chrome, app_id: &str) {
    chrome
        .say(&ChromeMessage::FocusApp {
            app_id: app_id.to_string(),
        })
        .expect("the chrome socket takes a focus");
    chrome
        .wait_for(|message| {
            *message
                == HostMessage::FocusChanged {
                    app_id: Some(app_id.to_string()),
                }
        })
        .expect("the chrome is told where the keyboard went");
}

/// Checks no focus request reached the chrome before a fresh focus change.
///
/// Messages arrive in order, so a request broadcast before the dropped one
/// was logged would come ahead of the change.
fn assert_not_heard(chrome: &mut test_chrome::Chrome, app_id: &str) {
    chrome
        .say(&ChromeMessage::FocusChrome)
        .expect("the chrome socket takes a focus");
    chrome
        .say(&ChromeMessage::FocusApp {
            app_id: app_id.to_string(),
        })
        .expect("the chrome socket takes a focus");
    assert_eq!(
        chrome
            .wait_for(|message| matches!(
                message,
                HostMessage::FocusRequested { .. } | HostMessage::FocusChanged { app_id: Some(_) }
            ))
            .expect("the chrome is told where the keyboard went"),
        HostMessage::FocusChanged {
            app_id: Some(app_id.to_string())
        },
        "a focus request reached the chrome"
    );
}

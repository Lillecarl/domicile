//! What happens to a key the page was holding when the page went away.
//!
//! The seat's keyboard state outlives every page and window. A page that
//! reloads or crashes mid-press never sends the release, so the key would stay
//! down for the rest of the session.
//!
//! For a lock key this cannot be recovered: xkb unlocks only on the release of
//! the press that locked it. The default keymap's `caps:swapescape` puts
//! `Caps_Lock` on evdev 1, so one lost release would leave every window typing
//! in capitals until restart.
//!
//! `tests/modifiers.rs` checks the chrome is told the modifiers were released.
//! This checks the client actually receives the release: a compositor that
//! clears the seat but intercepts the release would pass that file and fail
//! this one.

mod running;

use domicile_protocol::{ChromeMessage, HostMessage};

use crate::running::{Client, Compositor};

const ONE_DISPLAY: &str = r#"
{ "output": { "displays": [{ "name": "left", "size": [1920, 1080] }] } }
"#;

/// `a`, in the evdev code a chrome sends.
///
/// Not a code of 1: the release assertion matches the trace's tail, and
/// `, 1, 0)` would also match a `modifiers(...)` line.
const KEY_A: u32 = 30;
const LEFT_SHIFT: u32 = 42;
/// Escape's neighbor, `1`, sent after what a test asserts on.
const LAST_KEY: u32 = 2;

/// Shift in the mask of a `modifiers` event.
const SHIFT_MASK: u32 = 1;

/// The `app_id` on a `key`, which the compositor ignores. See [`key`].
const WHEREVER_THE_KEYBOARD_IS: &str = "wherever-the-keyboard-is";

/// Type one key at whatever holds the keyboard.
///
/// The compositor ignores `app_id` and sends the key to the seat's focus. A
/// placeholder is used instead of the window's id so nobody reads it as a
/// route.
fn key(chrome: &mut test_chrome::Chrome, keycode: u32, pressed: bool) {
    chrome
        .say(&ChromeMessage::Key {
            app_id: WHEREVER_THE_KEYBOARD_IS.to_string(),
            keycode,
            pressed,
        })
        .expect("the chrome socket takes a key");
}

/// Give the window the keyboard.
fn focus(chrome: &mut test_chrome::Chrome, app_id: &str) {
    chrome
        .say(&ChromeMessage::FocusApp {
            app_id: app_id.to_string(),
        })
        .expect("the chrome socket takes a focus");
}

/// Open a window titled `title`, and the id the chrome knows it by.
fn a_window(
    compositor: &Compositor,
    chrome: &mut test_chrome::Chrome,
    title: &str,
) -> (Client, String) {
    let window = compositor.client(title);
    let appeared = chrome
        .wait_for(|message| {
            matches!(message, HostMessage::AppAppeared { title: Some(t), .. } if t == title)
        })
        .expect("a client that opened a window is announced to the chrome");
    let HostMessage::AppAppeared { app_id, .. } = appeared else {
        unreachable!("the wait matched on this variant")
    };
    (window, app_id)
}

/// How often `window` heard `keycode` go down and come up, once it has heard
/// [`LAST_KEY`], so that everything sent before is in.
fn heard(chrome: &mut test_chrome::Chrome, window: &mut Client, keycode: u32) -> (usize, usize) {
    key(chrome, LAST_KEY, true);
    key(chrome, LAST_KEY, false);
    assert!(
        window.wait_for_trace(&format!(", {LAST_KEY}, 0)"), 1),
        "the window never heard the last key; it traced:\n{}",
        window.trace()
    );
    let trace = window.trace();
    let times = |state: u8| trace.matches(&format!(", {keycode}, {state})")).count();
    (times(1), times(0))
}

/// The modifiers the window last heard are held down, as an xkb mask.
fn modifiers(window: &Client) -> u32 {
    let trace = window.trace();
    let last = trace
        .rsplit("modifiers(")
        .next()
        .expect("a window with the keyboard hears its modifiers");
    last.split(", ")
        .nth(1)
        .and_then(|held| held.parse().ok())
        .expect("a mask")
}

/// The window the keyboard leaves hears `leave`, which lets go of every key.
/// The next hears which are down, and their release.
#[test]
fn a_key_held_as_the_keyboard_moves_comes_up_in_the_next_window() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let (mut left, left_id) = a_window(&compositor, &mut chrome, "left");
    let (mut right, right_id) = a_window(&compositor, &mut chrome, "right");
    focus(&mut chrome, &left_id);

    key(&mut chrome, KEY_A, true);
    focus(&mut chrome, &right_id);
    key(&mut chrome, KEY_A, false);

    assert_eq!(heard(&mut chrome, &mut right, KEY_A), (0, 1));
    assert!(
        right.trace().contains(&format!("held([{KEY_A}])")),
        "the window was not told the key was down; it traced:\n{}",
        right.trace()
    );
    assert!(left.wait_for_trace("keys_left(", 1));
    assert_eq!(left.trace().matches(&format!(", {KEY_A}, 1)")).count(), 1);
    assert!(!left.trace().contains(&format!(", {KEY_A}, 0)")));
}

#[test]
fn a_modifier_held_as_the_keyboard_moves_is_held_in_the_next_window_until_it_comes_up() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let (_left, left_id) = a_window(&compositor, &mut chrome, "left");
    let (mut right, right_id) = a_window(&compositor, &mut chrome, "right");
    focus(&mut chrome, &left_id);

    key(&mut chrome, LEFT_SHIFT, true);
    focus(&mut chrome, &right_id);
    key(&mut chrome, KEY_A, true);
    assert!(right.wait_for_trace(&format!(", {KEY_A}, 1)"), 1));
    assert_eq!(modifiers(&right), SHIFT_MASK);

    key(&mut chrome, KEY_A, false);
    key(&mut chrome, LEFT_SHIFT, false);
    assert_eq!(heard(&mut chrome, &mut right, LEFT_SHIFT), (0, 1));
    assert_eq!(modifiers(&right), 0);
}

#[test]
fn a_key_held_as_its_window_closes_is_not_down_in_the_next() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let (closing, closing_id) = a_window(&compositor, &mut chrome, "closing");
    let (mut next, next_id) = a_window(&compositor, &mut chrome, "next");
    focus(&mut chrome, &closing_id);

    key(&mut chrome, LEFT_SHIFT, true);
    drop(closing);
    chrome
        .wait_for(|message| matches!(message, HostMessage::AppClosed { .. }))
        .expect("the chrome hears the window close");
    key(&mut chrome, LEFT_SHIFT, false);
    focus(&mut chrome, &next_id);

    assert_eq!(heard(&mut chrome, &mut next, LEFT_SHIFT), (0, 0));
    assert_eq!(modifiers(&next), 0);
    assert!(!next.trace().contains("held("), "{}", next.trace());
}

/// A page that missed a release sends the key down again, and xkb counts
/// presses: a modifier counted twice stays held after it comes up.
#[test]
fn a_key_pressed_again_without_coming_up_is_one_press() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let (mut window, app_id) = a_window(&compositor, &mut chrome, "window");
    focus(&mut chrome, &app_id);

    for keycode in [LEFT_SHIFT, KEY_A] {
        key(&mut chrome, keycode, true);
        key(&mut chrome, keycode, true);
    }
    for keycode in [KEY_A, LEFT_SHIFT] {
        key(&mut chrome, keycode, false);
    }

    assert_eq!(heard(&mut chrome, &mut window, KEY_A), (1, 1));
    assert_eq!(heard(&mut chrome, &mut window, LEFT_SHIFT), (1, 1));
    assert_eq!(modifiers(&window), 0);
}

/// Every monitor's page forwards a release it hears.
#[test]
fn a_release_two_pages_send_comes_up_once() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut other = compositor.chrome();
    let (mut window, app_id) = a_window(&compositor, &mut chrome, "window");
    focus(&mut chrome, &app_id);

    key(&mut chrome, KEY_A, true);
    assert!(window.wait_for_trace(&format!(", {KEY_A}, 1)"), 1));
    key(&mut other, KEY_A, false);
    assert!(window.wait_for_trace(&format!(", {KEY_A}, 0)"), 1));
    key(&mut chrome, KEY_A, false);

    assert_eq!(heard(&mut chrome, &mut window, KEY_A), (1, 1));
}

/// The order of overlapping keys, as fast typing makes them.
#[test]
fn overlapping_keys_keep_their_order() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let (mut window, app_id) = a_window(&compositor, &mut chrome, "window");
    focus(&mut chrome, &app_id);
    // Evdev codes for the home row.
    let typed: Vec<u32> = (30..39).collect();

    let mut sent = Vec::new();
    for pair in typed.windows(2) {
        if sent.is_empty() {
            sent.push((pair[0], true));
        }
        sent.push((pair[1], true));
        sent.push((pair[0], false));
    }
    sent.push((typed[typed.len() - 1], false));
    for (keycode, pressed) in &sent {
        key(&mut chrome, *keycode, *pressed);
    }
    heard(&mut chrome, &mut window, KEY_A);

    let trace = window.trace();
    let arrived: Vec<(u32, bool)> = trace
        .lines()
        .filter_map(|line| line.split(".key(").nth(1))
        .map(|key| {
            let said: Vec<u32> = key
                .trim_end_matches(')')
                .split(", ")
                .map(|part| part.parse().expect("a number"))
                .collect();
            (said[2], said[3] == 1)
        })
        .filter(|(keycode, _)| *keycode != LAST_KEY)
        .collect();
    assert_eq!(arrived, sent);
}

#[test]
fn a_key_held_when_the_page_reloads_is_let_go_of_for_the_client() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut window = compositor.client("app-side");

    let appeared = chrome
        .wait_for(|message| matches!(message, HostMessage::AppAppeared { .. }))
        .expect("a client that opened a window is announced to the chrome");
    let HostMessage::AppAppeared { app_id, .. } = appeared else {
        unreachable!("the wait matched on this variant")
    };

    focus(&mut chrome, &app_id);
    compositor.wait_for_log("keyboard focus -> client");

    // This chrome is not read again. That is safe because only `hello` gets a
    // response; see `Compositor::chrome`.

    // Pressed and never released: the page dies holding it.
    key(&mut chrome, KEY_A, true);
    assert!(
        window.wait_for_trace(&format!(", {KEY_A}, 1)"), 1),
        "the client never received the press, so it is not holding the key \
         this test is about; it traced:\n{}",
        window.trace()
    );

    // The reload. A page sends `hello` when it starts, so this is the
    // compositor's only signal that the old page's keys are gone.
    chrome
        .say(&ChromeMessage::Hello {
            protocol_version: domicile_protocol::PROTOCOL_VERSION,
            checked: false,
        })
        .expect("the chrome socket takes a second hello");

    assert!(
        window.wait_for_trace(&format!(", {KEY_A}, 0)"), 1),
        "the page reloaded holding a key and the client was never told it came \
         up, so that key is down in the client for as long as it runs — and a \
         lock key there can never be toggled again; it traced:\n{}",
        window.trace()
    );
}

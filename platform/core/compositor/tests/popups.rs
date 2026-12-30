//! A client's popups (its menus) reaching the chrome. Subsurfaces are drawn
//! in their windows; see `subsurfaces.rs`.
//!
//! A popup is its own `<app>`, placed by the shell over its window. These
//! tests cover the messages both ways: the popup appearing and where, going
//! away, and a chrome dismissing it. Rendering is covered by the pixel tests.

mod raw;
mod running;

use domicile_protocol::touch::Touch;
use domicile_protocol::{ChromeMessage, HostMessage};
use test_chrome::Chrome;
use test_client::{POPUP, POPUP_MOVED};
use wayland_client::Proxy as _;

use crate::raw::{Raw, Shown};
use crate::running::{Client, Compositor};

const ONE_DISPLAY: &str = r#"
{ "output": { "displays": [{ "name": "left", "size": [1920, 1080] }] } }
"#;

/// Two screens side by side, so a menu past the left one's right edge is
/// still on the desktop.
const TWO_DISPLAYS: &str = r#"
{
  "output": {
    "displays": [
      { "name": "left", "size": [1920, 1080] },
      { "name": "right", "position": [1920, 0], "size": [1920, 1080] }
    ]
  }
}
"#;

/// The window a client opened, by the id the chrome was told.
fn window_of(chrome: &mut Chrome) -> String {
    let appeared = chrome
        .wait_for(|message| matches!(message, HostMessage::AppAppeared { .. }))
        .expect("the client's window is announced");
    let HostMessage::AppAppeared { app_id, .. } = appeared else {
        unreachable!("the wait matched on this variant")
    };
    app_id
}

/// The popup a client opened, as the chrome was told it.
fn popup_of(chrome: &mut Chrome) -> HostMessage {
    chrome
        .wait_for(|message| matches!(message, HostMessage::PopupPlaced { .. }))
        .expect("a client's popup is announced")
}

/// A menu is announced over its window, where its positioner put it relative
/// to the window's box. That is where the shell draws it.
#[test]
fn a_clients_popup_is_announced_over_its_window() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let _client = compositor.client_with("a window with a menu", &["--popup"]);

    let window = window_of(&mut chrome);
    let HostMessage::PopupPlaced {
        app_id,
        parent,
        position,
        size,
        grab,
        ..
    } = popup_of(&mut chrome)
    else {
        unreachable!("the wait matched on this variant")
    };

    let (x, y, width, height) = POPUP;
    assert_ne!(app_id, window, "a popup is an app of its own");
    assert_eq!(parent, window);
    assert_eq!(position, [f64::from(x), f64::from(y)]);
    assert_eq!(size, [f64::from(width), f64::from(height)]);
    assert!(!grab, "this client never asked for a grab");
}

/// A menu the client repositions (`xdg_popup.reposition`) is placed again
/// where it moved, once the client commits the move.
#[test]
fn a_repositioned_popup_is_placed_again() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let _client =
        compositor.client_with("a window with a menu that moves", &["--repositioned-popup"]);
    let window = window_of(&mut chrome);
    let HostMessage::PopupPlaced { app_id, .. } = popup_of(&mut chrome) else {
        unreachable!("the wait matched on this variant")
    };

    let (position, size) = placement(POPUP_MOVED);
    let moved = chrome.wait_for(|message| {
        *message
            == HostMessage::PopupPlaced {
                app_id: app_id.clone(),
                parent: window.clone(),
                position,
                size,
                grab: false,
                frames: vec![],
            }
    });
    assert!(moved.is_ok(), "the moved menu was placed again");
}

/// A chrome closing a popup dismisses it, as a shell does on a press outside
/// the menu. The client then destroys it, as a toolkit does on `popup_done`,
/// and the chrome is told.
#[test]
fn a_popup_the_chrome_closes_is_dismissed_and_goes() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut client = compositor.client_with("a window with a menu", &["--popup"]);
    let window = window_of(&mut chrome);
    let HostMessage::PopupPlaced { app_id: popup, .. } = popup_of(&mut chrome) else {
        unreachable!("the wait matched on this variant")
    };

    chrome
        .say(&ChromeMessage::CloseApp {
            app_id: popup.clone(),
        })
        .expect("the chrome can ask");

    assert!(
        client.wait_for_trace("popup_done()", 1),
        "the client was told its popup is dismissed:\n{}",
        client.trace()
    );
    let closed = chrome
        .wait_for(|message| matches!(message, HostMessage::AppClosed { .. }))
        .expect("the popup's going is announced");
    assert_eq!(
        closed,
        HostMessage::AppClosed { app_id: popup },
        "and it is the popup that went, not {window}"
    );
    assert!(
        client.is_running(),
        "a menu closing is not its window closing"
    );
}

/// A pointer over a popup's `<app>` is over the popup's surface. The chrome
/// names the popup by its own id and gives popup-local coordinates, so the
/// menu can highlight the item under the pointer.
#[test]
fn a_pointer_over_a_popup_is_over_the_popups_surface() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut client = compositor.client_with("a window with a menu", &["--popup"]);
    let HostMessage::PopupPlaced { app_id: popup, .. } = popup_of(&mut chrome) else {
        unreachable!("the wait matched on this variant")
    };
    assert!(client.wait_for_trace(".opened(", 1));
    let trace = client.trace();
    let surface = trace
        .lines()
        .find_map(|line| line.split_once(".opened(").map(|(_, rest)| rest))
        .and_then(|rest| rest.strip_suffix(')'))
        .expect("the client says which surface its popup is")
        .to_string();

    chrome
        .say(&ChromeMessage::PointerMotion {
            app_id: popup,
            x: 5.0,
            y: 6.0,
            moved: true,
        })
        .expect("the chrome can move the pointer");

    assert!(
        client.wait_for_trace(&format!("{surface}, 5, 6)"), 1),
        "the pointer entered {surface} at the popup's own point:\n{}",
        client.trace()
    );
}

/// The surface a client's popup is, from its trace.
fn popup_surface(client: &mut running::Client) -> String {
    assert!(client.wait_for_trace(".opened(", 1));
    client
        .trace()
        .lines()
        .find_map(|line| line.split_once(".opened(").map(|(_, rest)| rest))
        .and_then(|rest| rest.strip_suffix(')'))
        .expect("the client says which surface its popup is")
        .to_string()
}

/// The evdev code of the key typed.
const KEY_A: u32 = 30;

/// A window whose menu a press opened, by its id, with the keyboard still
/// where it was.
fn a_menu_opened_by_a_press(compositor: &Compositor, chrome: &mut Chrome) -> (Client, String) {
    let client = compositor.client_with("a window with a menu", &["--grabbing-menu"]);
    let window = window_of(chrome);
    press(chrome, &window);
    (client, window)
}

/// A grabbing menu is announced as one and gets the keyboard, so arrow keys
/// work in it.
#[test]
fn a_grabbing_popup_is_said_to_grab_and_takes_the_keyboard() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let (mut client, _) = a_menu_opened_by_a_press(&compositor, &mut chrome);
    let surface = popup_surface(&mut client);

    let HostMessage::PopupPlaced { grab, .. } = popup_of(&mut chrome) else {
        unreachable!("the wait matched on this variant")
    };

    assert!(grab, "a popup that grabbed is announced as a menu");
    assert!(
        client.wait_for_trace(&format!("enter({surface})"), 1),
        "the keyboard went to the menu:\n{}",
        client.trace()
    );
}

/// A menu with the keyboard keeps its window activated: toolkits close menus
/// when their window is deactivated.
#[test]
fn a_grabbing_popup_keeps_its_window_activated() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let (mut client, _) = a_menu_opened_by_a_press(&compositor, &mut chrome);

    assert!(
        client.wait_for_trace("activated(true)", 1),
        "the window whose menu has the keyboard was never activated:\n{}",
        client.trace()
    );
}

/// Moving the keyboard anywhere but the menu's own window dismisses the menu,
/// like a click elsewhere. Moving it to that window does not, because a shell
/// treats a press on the menu as a press on its window.
#[test]
fn a_grabbing_popup_goes_when_the_keyboard_leaves_its_window() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let (mut client, window) = a_menu_opened_by_a_press(&compositor, &mut chrome);
    let HostMessage::PopupPlaced { app_id: popup, .. } = popup_of(&mut chrome) else {
        unreachable!("the wait matched on this variant")
    };
    let surface = popup_surface(&mut client);

    chrome
        .say(&ChromeMessage::FocusApp { app_id: window })
        .expect("the chrome can move the keyboard");
    // The pointer entering the menu is answered after the focus, so the focus
    // has been handled once it arrives.
    chrome
        .say(&ChromeMessage::PointerMotion {
            app_id: popup,
            x: 1.0,
            y: 1.0,
            moved: true,
        })
        .expect("the chrome can move the pointer");
    assert!(client.wait_for_trace(&format!("{surface}, 1, 1)"), 1));
    assert!(
        !client.trace().contains("popup_done()"),
        "the menu stayed while its own window was focused:\n{}",
        client.trace()
    );

    chrome
        .say(&ChromeMessage::FocusChrome)
        .expect("the chrome can take the keyboard");
    assert!(
        client.wait_for_trace("popup_done()", 1),
        "the menu went when the keyboard left its window:\n{}",
        client.trace()
    );
}

/// A shell can focus a menu's own `<app>` on a press there. The menu stays, so
/// the press reaches it.
#[test]
fn a_grabbing_popup_stays_when_the_keyboard_moves_to_it() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let (mut client, _) = a_menu_opened_by_a_press(&compositor, &mut chrome);
    let HostMessage::PopupPlaced { app_id: popup, .. } = popup_of(&mut chrome) else {
        unreachable!("the wait matched on this variant")
    };
    let surface = popup_surface(&mut client);

    chrome
        .say(&ChromeMessage::FocusApp {
            app_id: popup.clone(),
        })
        .expect("the chrome can move the keyboard");
    // Answered after the focus, so the focus has been handled once it arrives.
    chrome
        .say(&ChromeMessage::PointerMotion {
            app_id: popup,
            x: 1.0,
            y: 1.0,
            moved: true,
        })
        .expect("the chrome can move the pointer");
    assert!(client.wait_for_trace(&format!("{surface}, 1, 1)"), 1));
    assert!(
        !client.trace().contains("popup_done()"),
        "the menu went when the keyboard moved to it:\n{}",
        client.trace()
    );
}

/// A window the user types in, and another app's window behind it.
struct TypingOverAnother {
    typed_in: (Client, String),
    behind: (Raw, Shown, String),
}

fn typing_over_another(compositor: &Compositor, chrome: &mut Chrome) -> TypingOverAnother {
    let client = compositor.client("typed in");
    let typed_in = window_of(chrome);
    let mut raw = Raw::connected(compositor);
    let shown = raw.drawn_window((100, 100));
    raw.roundtrip();
    let behind = window_of(chrome);
    type_in(compositor, chrome, &typed_in);
    TypingOverAnother {
        typed_in: (client, typed_in),
        behind: (raw, shown, behind),
    }
}

/// Gives `app_id` the keyboard, and waits until it has it.
fn type_in(compositor: &Compositor, chrome: &mut Chrome, app_id: &str) {
    chrome
        .say(&ChromeMessage::FocusApp {
            app_id: app_id.to_string(),
        })
        .expect("the chrome can move the keyboard");
    compositor.wait_for_log("keyboard focus -> client");
}

/// Types a key, which the window typed in must hear for the `count`th time.
fn a_key_reaches(chrome: &mut Chrome, (client, app_id): &mut (Client, String), count: usize) {
    for pressed in [true, false] {
        chrome
            .say(&ChromeMessage::Key {
                app_id: app_id.clone(),
                keycode: KEY_A,
                pressed,
                modifiers: None,
            })
            .expect("the chrome can type");
    }
    assert!(
        client.wait_for_trace(&format!(", {KEY_A}, 0)"), count),
        "the window typed in never heard the key:\n{}",
        client.trace()
    );
}

/// An app the user isn't in can't take the keyboard with a menu: the menu is
/// dismissed, and the next key goes where the user was typing. Resting the
/// pointer over it is not being in it.
#[test]
fn a_menu_of_an_app_the_user_is_not_in_is_refused() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut desk = typing_over_another(&compositor, &mut chrome);
    let (raw, shown, behind) = &mut desk.behind;
    chrome
        .say(&ChromeMessage::PointerMotion {
            app_id: behind.clone(),
            x: 1.0,
            y: 1.0,
            moved: true,
        })
        .expect("the chrome can move the pointer");
    raw.waits_for(
        &format!("pointer entered {} at 1, 1", shown.surface.id()),
        1,
    );

    let _menu = raw.menu(shown);

    raw.waits_for("popup_done", 1);
    a_key_reaches(&mut chrome, &mut desk.typed_in, 1);
}

/// A press in an app lets it open a menu only until the user types elsewhere.
#[test]
fn a_menu_is_refused_once_the_user_types_elsewhere_after_a_press() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut desk = typing_over_another(&compositor, &mut chrome);
    let (raw, shown, behind) = &mut desk.behind;
    press(&mut chrome, behind);
    a_key_reaches(&mut chrome, &mut desk.typed_in, 1);

    let _menu = raw.menu(shown);

    raw.waits_for("popup_done", 1);
    a_key_reaches(&mut chrome, &mut desk.typed_in, 2);
}

/// A press in an app lets it open a menu only until the keyboard goes to
/// another.
#[test]
fn a_menu_is_refused_once_the_keyboard_goes_elsewhere_after_a_press() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let client = compositor.client("switched to");
    let mut switched_to = (client, window_of(&mut chrome));
    let mut raw = Raw::connected(&compositor);
    let shown = raw.drawn_window((100, 100));
    raw.roundtrip();
    let pressed = window_of(&mut chrome);
    press(&mut chrome, &pressed);
    type_in(&compositor, &mut chrome, &switched_to.1);

    let _menu = raw.menu(&shown);

    raw.waits_for("popup_done", 1);
    a_key_reaches(&mut chrome, &mut switched_to, 1);
}

/// A finger opens a menu as a press does, before the shell moves the keyboard.
#[test]
fn a_menu_opened_by_a_finger_takes_the_keyboard() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut desk = typing_over_another(&compositor, &mut chrome);
    let (raw, shown, behind) = &mut desk.behind;
    raw.read_touch();
    chrome
        .say(&ChromeMessage::Touch {
            app_id: behind.clone(),
            touch: Touch::Down {
                id: 1,
                time: 10,
                x: 1.0,
                y: 1.0,
            },
        })
        .expect("the chrome can touch");
    raw.waits_for("touch_down", 1);

    let _menu = raw.menu(shown);

    compositor.wait_for_log("a menu grabbed the keyboard");
    raw.roundtrip();
    assert_eq!(raw.heard("popup_done"), 0, "the finger's menu was refused");
}

/// A box as the chrome is told it: its position and its size.
fn placement((x, y, width, height): (i32, i32, i32, i32)) -> ([f64; 2], [f64; 2]) {
    (
        [f64::from(x), f64::from(y)],
        [f64::from(width), f64::from(height)],
    )
}

/// A press over `app_id`, which opens a `--sliding-menu` over it.
fn press(chrome: &mut Chrome, app_id: &str) {
    chrome
        .say(&ChromeMessage::PointerMotion {
            app_id: app_id.to_string(),
            x: 1.0,
            y: 1.0,
            moved: true,
        })
        .expect("the chrome can move the pointer");
    for pressed in [true, false] {
        chrome
            .say(&ChromeMessage::PointerButton {
                app_id: app_id.to_string(),
                button: 0x110,
                pressed,
            })
            .expect("the chrome can press");
    }
}

/// A `--sliding-menu` window the page put in a 100 by 100 box at the left
/// screen's bottom right corner, mostly on that screen. Its menu, unmoved,
/// would cross that screen's right edge by 60 and its bottom edge by 30.
fn a_window_in_the_corner(chrome: &mut Chrome) -> String {
    let window = window_of(chrome);
    chrome
        .say(&ChromeMessage::SetAppBounds {
            app_id: window.clone(),
            position: [1850.0, 1010.0],
            size: [100.0, 100.0],
        })
        .expect("the chrome reports where it put the window");
    window
}

/// A menu that would cross the edge of its window's screen slides back onto
/// that screen, as its positioner allows. The screen next to it does not
/// count: a menu split across two screens is cut in half.
#[test]
fn a_menu_past_its_screens_edge_slides_back_onto_it() {
    let compositor = Compositor::started_with(TWO_DISPLAYS);
    let mut chrome = compositor.chrome();
    let _client = compositor.client_with("a window with sliding menus", &["--sliding-menu"]);
    let window = a_window_in_the_corner(&mut chrome);

    press(&mut chrome, &window);

    let HostMessage::PopupPlaced {
        parent, position, ..
    } = popup_of(&mut chrome)
    else {
        unreachable!("the wait matched on this variant")
    };
    assert_eq!(parent, window);
    assert_eq!(
        position,
        [-50.0, -10.0],
        "the menu ends at the screen's corner"
    );
}

/// A menu opened from a menu slides onto its window's screen too, counting
/// where the menu under it is.
#[test]
fn a_nested_menu_slides_back_onto_its_windows_screen() {
    let compositor = Compositor::started_with(TWO_DISPLAYS);
    let mut chrome = compositor.chrome();
    let _client = compositor.client_with("a window with sliding menus", &["--sliding-menu"]);
    let window = a_window_in_the_corner(&mut chrome);
    press(&mut chrome, &window);
    let HostMessage::PopupPlaced { app_id: menu, .. } = popup_of(&mut chrome) else {
        unreachable!("the wait matched on this variant")
    };

    press(&mut chrome, &menu);

    let HostMessage::PopupPlaced {
        parent, position, ..
    } = popup_of(&mut chrome)
    else {
        unreachable!("the wait matched on this variant")
    };
    assert_eq!(parent, menu);
    // The menu under it already ends at the corner, so it covers that menu.
    assert_eq!(position, [0.0, 0.0]);
}

/// Run a client with `flag`, which makes a loop of popup parents, and check
/// that it gets the protocol's error and the desktop goes on for the others.
fn refuses_the_popup_loop(flag: &str) {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut looping = compositor.client_with("a client whose popups loop", &[flag]);
    let _ = window_of(&mut chrome);

    assert!(
        !looping.wait_for_exit(),
        "the client was disconnected:\n{}",
        looping.trace()
    );
    // 3 is `xdg_wm_base.error.invalid_popup_parent`.
    assert!(
        looping.wait_for_trace("Protocol error 3 on object xdg_wm_base@", 1),
        "the client was told why:\n{}\n{}",
        looping.trace(),
        compositor.complaint()
    );

    let _other = compositor.client_with("another client", &["--popup"]);
    let window = window_of(&mut chrome);
    let HostMessage::PopupPlaced { parent, .. } = popup_of(&mut chrome) else {
        unreachable!("the wait matched on this variant")
    };
    assert_eq!(parent, window);
}

/// `xdg_surface.get_popup` naming the popup's own surface as its parent.
#[test]
fn a_popup_over_itself_is_refused() {
    refuses_the_popup_loop("--popup-over-itself");
}

/// Two popups, the second naming the first as its parent and the first the
/// second.
#[test]
fn a_popup_over_its_own_descendant_is_refused() {
    refuses_the_popup_loop("--popups-over-each-other");
}

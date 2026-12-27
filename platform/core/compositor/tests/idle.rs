//! Tests for screen blanking in a running compositor.
//!
//! `crate::idle` unit-tests the timing logic. These cover the calloop timer
//! armed in `run`, config reloads, and idle inhibitors held by real clients.
//!
//! Assertions read the compositor's log because the connectors belong to the
//! engine, which is not attached here.

mod running;

use std::collections::HashMap;
use std::os::unix::net::UnixStream;
use std::process::Command;
use std::time::{Duration, Instant};

use domicile_protocol::{
    ActivityKind, ChromeMessage, HostMessage, Passphrase, SystemEvent, SystemReply, SystemRequest,
};

use zbus::{ObjectPath, Variant};

use crate::running::agents::an_agent_let_in;
use crate::running::bus::Bus;
use crate::running::{Compositor, THE_PASSPHRASE};

const SCREEN_SAVER: &str = "org.freedesktop.ScreenSaver";

/// A desk with no idle timeout, which never blanks.
const NOBODY_MENTIONED_IDLE: &str = r#"
{ "output": { "displays": [{ "name": "left", "size": [1920, 1080] }] } }
"#;

/// A desk that blanks after one second, the shortest timeout the config
/// allows.
const A_DESK_THAT_BLANKS: &str = r#"
{
  "output": { "displays": [{ "name": "left", "size": [1920, 1080] }] },
  "idle": { "blank_after_seconds": 1 }
}
"#;

/// A desk that blanks after 30 seconds, for changing rather than removing the
/// timeout.
const A_DESK_THAT_BLANKS_LATER: &str = r#"
{
  "output": { "displays": [{ "name": "left", "size": [1920, 1080] }] },
  "idle": { "blank_after_seconds": 30 }
}
"#;

/// A desk that locks and blanks after the same eight seconds.
const A_DESK_THAT_LOCKS_AND_BLANKS: &str = r#"
{
  "output": { "displays": [{ "name": "left", "size": [1920, 1080] }] },
  "idle": { "blank_after_seconds": 8, "lock_after_seconds": 8 }
}
"#;

/// A desk that blanks after one second, however its pointer moves.
const A_DESK_THAT_IGNORES_POINTER_MOTION: &str = r#"
{
  "output": { "displays": [{ "name": "left", "size": [1920, 1080] }] },
  "idle": { "blank_after_seconds": 1, "ignore_pointer_motion": true }
}
"#;

/// Whether `message` tells watch `id` the desk is `idle`.
fn idle(id: u32, idle: bool) -> impl Fn(&HostMessage) -> bool {
    move |message| {
        matches!(
            message,
            HostMessage::SystemEvent {
                id: heard,
                event: SystemEvent::Idle { idle: heard_idle },
            } if *heard == id && *heard_idle == idle
        )
    }
}

/// Starts watch `id` going idle after `seconds`.
fn watch(chrome: &mut test_chrome::Chrome, id: u32, seconds: u64) {
    chrome
        .say(&ChromeMessage::SystemRequest {
            id,
            request: SystemRequest::IdleAfter { seconds },
        })
        .expect("the chrome socket takes a system call");
}

/// The shell's watches go idle in the order of their times, on a desk with no
/// timeout of its own, and a key ends both.
#[test]
fn a_page_hears_each_time_it_chose_pass_and_a_key_end_them() {
    let compositor = Compositor::started_with(NOBODY_MENTIONED_IDLE);
    let mut chrome = compositor.chrome();
    watch(&mut chrome, 2, 2);
    watch(&mut chrome, 1, 1);

    let first = chrome
        .wait_for(|message| idle(1, true)(message) || idle(2, true)(message))
        .expect("a watch goes idle");
    assert!(idle(1, true)(&first), "the shorter goes first: {first:?}");
    chrome
        .wait_for(idle(2, true))
        .expect("the longer goes idle after");
    chrome
        .say(&ChromeMessage::Key {
            app_id: "nothing".into(),
            keycode: 30,
            pressed: true,
            modifiers: None,
        })
        .expect("the chrome socket takes a key");

    chrome
        .wait_for(idle(1, false))
        .expect("the key ends the first");
    chrome
        .wait_for(idle(2, false))
        .expect("the key ends the second");
}

/// An idle inhibitor holds the shell's watches as it holds blanking, and
/// letting go after the time is up goes idle at once.
#[test]
fn a_film_holds_the_shells_idle_watches_until_it_is_gone() {
    let compositor = Compositor::started_with(NOBODY_MENTIONED_IDLE);
    let mut chrome = compositor.chrome();
    chrome
        .say(&ChromeMessage::SystemRequest {
            id: 2,
            request: SystemRequest::IdleHolds,
        })
        .expect("the chrome socket takes a system call");
    let film = compositor.client_with("film", &["--hold-the-screens-on"]);
    chrome
        .wait_for(|message| {
            matches!(
                message,
                HostMessage::SystemEvent {
                    id: 2,
                    event: SystemEvent::IdleHolds { holders },
                } if !holders.is_empty()
            )
        })
        .expect("the film holds the desktop awake");
    watch(&mut chrome, 1, 1);

    std::thread::sleep(std::time::Duration::from_secs(2));
    chrome
        .say(&ChromeMessage::SystemRequest {
            id: 3,
            request: SystemRequest::IdleHolds,
        })
        .expect("the chrome socket takes a system call");
    let heard = chrome
        .wait_for(|message| {
            idle(1, true)(message) || matches!(message, HostMessage::SystemReply { id: 3, .. })
        })
        .expect("the page hears something");
    assert!(
        !idle(1, true)(&heard),
        "the film held the watch past its time"
    );

    drop(film);
    chrome
        .wait_for(idle(1, true))
        .expect("the watch goes idle once the film is gone");
}

/// Blanking alone leaves the desktop unlocked: a page on the dark desk still
/// starts a process, which a locked one refuses.
#[test]
fn a_desk_that_blanks_without_a_lock_timeout_stays_unlocked() {
    let compositor = Compositor::started_with(A_DESK_THAT_BLANKS);
    let mut chrome = compositor.chrome();
    compositor.wait_for_log("nobody is at this desktop; its screens go dark");

    chrome
        .say(&ChromeMessage::SystemRequest {
            id: 2,
            request: SystemRequest::Spawn {
                argv: vec!["true".into()],
                cwd: None,
                env: Default::default(),
                stdin: false,
                terminal: None,
            },
        })
        .expect("the chrome socket takes a system call");
    let replied = chrome
        .wait_for(|message| matches!(message, HostMessage::SystemReply { id: 2, .. }))
        .expect("the call is answered");
    assert_eq!(
        replied,
        HostMessage::SystemReply {
            id: 2,
            reply: SystemReply::Started,
        }
    );
}

/// A timeout added by reload blanks a desk that started with none.
///
/// A desk with no timeout has no timer, so the reload must insert one.
#[test]
fn a_timeout_added_on_disk_blanks_a_desk_that_had_no_clock() {
    let compositor = Compositor::started_with(NOBODY_MENTIONED_IDLE);

    compositor.reconfigure(A_DESK_THAT_BLANKS);

    compositor.wait_for_log("nobody is at this desktop; its screens go dark");
}

/// Motion ignored by reload ends no idle spell, and a click still does.
#[test]
fn motion_ignored_on_disk_leaves_a_dark_desk_to_other_input() {
    let compositor = Compositor::started_with(NOBODY_MENTIONED_IDLE);
    let mut chrome = compositor.chrome();
    compositor.reconfigure(A_DESK_THAT_IGNORES_POINTER_MOTION);
    let dark = |message: &HostMessage| matches!(message, HostMessage::Idle { idle: true });
    let lit = |message: &HostMessage| matches!(message, HostMessage::Idle { idle: false });
    chrome.wait_for(dark).expect("the desk goes dark");

    for kind in [Some(ActivityKind::PointerMotion), None] {
        chrome
            .say(&ChromeMessage::Activity { input: None, kind })
            .expect("the chrome socket takes activity");
    }
    // Settled on the Wayland thread, after the activity, which would have lit
    // the desk first.
    watch(&mut chrome, 3, 1);
    let heard = chrome
        .wait_for(|message| lit(message) || idle(3, true)(message))
        .expect("the page hears something");
    assert!(!lit(&heard), "pointer motion lit the desk");

    chrome
        .say(&ChromeMessage::Activity {
            input: None,
            kind: Some(ActivityKind::Pointer),
        })
        .expect("the chrome socket takes activity");
    let heard = chrome.wait_for(lit);
    heard.expect("the click lights the desk");
}

/// Ignored pointer motion is still a hand on this computer: agents wait on
/// `local_seconds`, whatever the idle clock counts.
#[test]
fn ignored_pointer_motion_is_still_local_input() {
    let compositor = Compositor::started_with(A_DESK_THAT_IGNORES_POINTER_MOTION);
    let mut chrome = compositor.chrome();
    chrome
        .wait_for(|message| matches!(message, HostMessage::Idle { idle: true }))
        .expect("the desk goes dark");

    chrome
        .say(&ChromeMessage::Activity {
            input: None,
            kind: Some(ActivityKind::PointerMotion),
        })
        .expect("the chrome socket takes activity");
    // Settled on the Wayland thread, after the activity.
    watch(&mut chrome, 3, 1);
    chrome
        .wait_for(idle(3, true))
        .expect("the desk is still idle");
    chrome
        .say(&ChromeMessage::WhichIdleTime)
        .expect("the chrome socket takes a query");
    let heard = chrome
        .wait_for(|message| matches!(message, HostMessage::IdleTime { .. }))
        .expect("the page hears the idle time");

    let HostMessage::IdleTime {
        seconds,
        local_seconds,
    } = heard
    else {
        unreachable!("only an idle time was waited for")
    };
    assert!(seconds >= 1, "the pointer ended the idle spell");
    assert_eq!(local_seconds, 0, "the pointer is at this computer");
}

/// Changing the timeout while the screens are off turns them back on.
///
/// The reload replaces the clock with one from `Idle::after`, which starts
/// active. The screens must match, or the next input would not relight them.
#[test]
fn a_timeout_edited_while_the_screens_are_off_turns_them_back_on() {
    let compositor = Compositor::started_with(A_DESK_THAT_BLANKS);
    compositor.wait_for_log("nobody is at this desktop; its screens go dark");

    compositor.reconfigure(A_DESK_THAT_BLANKS_LATER);

    compositor.wait_for_log("the idle timeout changed while the screens were off");
}

/// An idle inhibitor wakes a dark desk, and is released when its client dies.
///
/// The client is killed, so it sends no `zwp_idle_inhibitor_v1.destroy`. The
/// compositor must release the inhibitor when the window or surface goes;
/// smithay's cleanup order decides which, so the final log line matches both.
#[test]
fn a_film_holds_the_screens_on_until_the_client_playing_it_is_gone() {
    let compositor = Compositor::started_with(A_DESK_THAT_BLANKS);
    compositor.wait_for_log("nobody is at this desktop; its screens go dark");

    let film = compositor.client_with("film", &["--hold-the-screens-on"]);
    compositor.wait_for_log("a client is holding this desktop awake");

    drop(film);
    compositor.wait_for_log("this desktop's screens go dark");
}

/// The shell hears an inhibitor light and darken the desk, as it hears input
/// and the timeout do.
#[test]
fn the_shell_hears_a_film_bring_the_screens_back_and_let_them_go() {
    let compositor = Compositor::started_with(A_DESK_THAT_BLANKS);
    let mut chrome = compositor.chrome();
    let dark = |message: &HostMessage| matches!(message, HostMessage::Idle { idle: true });
    let lit = |message: &HostMessage| matches!(message, HostMessage::Idle { idle: false });
    chrome.wait_for(dark).expect("the desk goes dark");
    // Told on connecting, while the desk was lit.
    chrome.pass_over_heard();

    let film = compositor.client_with("film", &["--hold-the-screens-on"]);
    chrome.wait_for(lit).expect("the film lights the desk");

    drop(film);
    chrome
        .wait_for(dark)
        .expect("the desk goes dark once the film is gone");
}

/// A film that ends after both timeouts locks the desk, and the screens go
/// dark a second later, once the lock screen is drawn, rather than with the
/// lock or at the idle timer's next check, up to eight seconds on.
#[test]
fn the_screens_go_dark_a_second_after_the_lock_a_films_end_brings() {
    let compositor = Compositor::started_with(A_DESK_THAT_LOCKS_AND_BLANKS);
    let mut chrome = compositor.chrome();
    let film = compositor.client_with("film", &["--hold-the-screens-on"]);
    chrome
        .wait_for(|message| matches!(message, HostMessage::AppAppeared { .. }))
        .expect("the film's window is announced to the chrome");
    // Past the check the timer makes when the timeouts are up.
    while seconds_idle(&mut chrome) < 9 {
        std::thread::sleep(Duration::from_millis(20));
    }

    drop(film);

    chrome
        .wait_for(|message| matches!(message, HostMessage::Locked { locked: true }))
        .expect("the desk locks");
    let locked = Instant::now();
    chrome
        .wait_for(|message| matches!(message, HostMessage::Idle { idle: true }))
        .expect("the desk goes dark");
    assert!(
        locked.elapsed() < Duration::from_secs(5),
        "the idle timer was not armed again for the lock"
    );
    compositor.wait_for_log("nobody is at this desktop; its screens go dark");
}

/// An agent lights a dark desk and holds it, and once it leaves the desk
/// waits its whole timeout again before it goes dark.
#[test]
fn an_agent_holds_the_screens_on_until_a_timeout_after_it_leaves() {
    let compositor = Compositor::started_with(A_DESK_THAT_BLANKS);
    let mut chrome = compositor.chrome();
    compositor.wait_for_log("nobody is at this desktop; its screens go dark");

    let (agent, _) = an_agent_let_in(&compositor, &mut chrome);
    compositor.wait_for_log("an agent is using this desktop; this desktop's screens come back on");

    goes_dark_a_second_after_it_leaves(&mut chrome, agent);
}

/// A locked desk refuses its agents, so one still in lets the screens go dark.
/// Unlocked, the desk is held awake for it again.
#[test]
fn an_agent_holds_no_locked_desk_awake() {
    let compositor = Compositor::started_with(A_DESK_THAT_BLANKS);
    let mut chrome = compositor.chrome();
    let (agent, _) = an_agent_let_in(&compositor, &mut chrome);
    chrome.pass_over_heard();

    chrome
        .say(&ChromeMessage::Lock)
        .expect("the chrome socket takes a lock");
    chrome
        .wait_for(|message| matches!(message, HostMessage::Locked { locked: true }))
        .expect("the desk locks");
    chrome
        .wait_for(|message| matches!(message, HostMessage::Idle { idle: true }))
        .expect("the locked desk goes dark");

    chrome
        .say(&ChromeMessage::Unlock {
            passphrase: Passphrase::from(THE_PASSPHRASE),
        })
        .expect("the chrome socket takes an unlock");
    chrome
        .wait_for(|message| matches!(message, HostMessage::Locked { locked: false }))
        .expect("the passphrase opens the desk");

    goes_dark_a_second_after_it_leaves(&mut chrome, agent);
}

/// Checks that a desk that blanks after a second stays lit for longer than that
/// while `agent` is in, and goes dark a second after it leaves.
fn goes_dark_a_second_after_it_leaves(chrome: &mut test_chrome::Chrome, agent: UnixStream) {
    chrome.pass_over_heard();
    while seconds_idle(chrome) < 3 {
        std::thread::sleep(Duration::from_millis(20));
    }

    let left = Instant::now();
    drop(agent);

    // Heard at once had the desk gone dark with the agent in.
    chrome
        .wait_for(|message| matches!(message, HostMessage::Idle { idle: true }))
        .expect("the desk goes dark once the agent is gone");
    assert!(
        left.elapsed() >= Duration::from_secs(1),
        "the desk went dark before its timeout was up again"
    );
}

/// How long the desk has gone without input, in whole seconds.
fn seconds_idle(chrome: &mut test_chrome::Chrome) -> u64 {
    chrome
        .say(&ChromeMessage::WhichIdleTime)
        .expect("the chrome socket takes a query");
    let heard = chrome
        .wait_for(|message| matches!(message, HostMessage::IdleTime { .. }))
        .expect("the page hears the idle time");
    let HostMessage::IdleTime { seconds, .. } = heard else {
        unreachable!("only an idle time was waited for")
    };
    seconds
}

/// A page listening hears the window holding the desktop awake by its app id,
/// for the shell to name, and hears nothing holds once the client is gone.
#[test]
fn a_page_hears_which_application_holds_the_desktop_awake() {
    let compositor = Compositor::started_with(A_DESK_THAT_BLANKS);
    let mut chrome = compositor.chrome();
    listen_for_holds(&mut chrome);

    let film = compositor.client_with("film", &["--hold-the-screens-on"]);
    chrome
        .wait_for(held_by(&["com.domicile_desktop.test-client"]))
        .expect("the page hears the film hold the desktop awake");

    drop(film);
    chrome
        .wait_for(held_by(&[]))
        .expect("the page hears nothing holds once the film is gone");
}

/// An inhibitor on a surface with no role takes effect when the surface
/// becomes a window.
///
/// The log line appears only if the desk was still dark when the window
/// arrived, so it checks both halves.
#[test]
fn an_inhibitor_taken_before_a_window_holds_nothing_until_the_window_is_there() {
    let compositor = Compositor::started_with(A_DESK_THAT_BLANKS);
    compositor.wait_for_log("nobody is at this desktop; its screens go dark");

    let _film = compositor.client_with("film", &["--hold-the-screens-on-before-it-has-a-window"]);

    compositor
        .wait_for_log("a window appeared under an inhibitor; this desktop's screens come back on");
}

/// Closing a window releases its inhibitor even if the client keeps running.
///
/// The client destroys its `xdg_toplevel` but keeps its surface and inhibitor.
/// A dying client logs the same line, so the test checks the client is still
/// running.
#[test]
fn the_screens_go_dark_when_the_window_holding_them_on_is_closed() {
    let compositor = Compositor::started_with(A_DESK_THAT_BLANKS);
    compositor.wait_for_log("nobody is at this desktop; its screens go dark");

    let mut chrome = compositor.chrome();
    let mut film =
        compositor.client_with("film", &["--hold-the-screens-on", "--outlive-its-window"]);
    compositor.wait_for_log("a client is holding this desktop awake");

    let appeared = chrome
        .wait_for(|message| matches!(message, HostMessage::AppAppeared { .. }))
        .expect("the film's window is announced to the chrome");
    let HostMessage::AppAppeared { app_id, .. } = appeared else {
        unreachable!("the wait matched on this variant")
    };
    chrome
        .say(&ChromeMessage::CloseApp { app_id })
        .expect("the chrome socket takes a close");

    compositor.wait_for_log(
        "the window holding this desktop awake is gone; this desktop's screens go dark",
    );
    assert!(
        film.is_running(),
        "the client outlived its window, so what let the screens go was the window and not a death",
    );
}

/// A window the page hides, on another workspace or behind a tab, stops
/// holding the desktop awake, and holds it again when shown. The protocol lets
/// an inhibitor go once its surface is not visible.
#[test]
fn a_hidden_window_holds_the_desktop_awake_only_while_shown() {
    let compositor = Compositor::started_with(A_DESK_THAT_BLANKS);
    compositor.wait_for_log("nobody is at this desktop; its screens go dark");

    let mut chrome = compositor.chrome();
    let _film = compositor.client_with("film", &["--hold-the-screens-on"]);
    compositor.wait_for_log("a client is holding this desktop awake");
    let appeared = chrome
        .wait_for(|message| matches!(message, HostMessage::AppAppeared { .. }))
        .expect("the film's window is announced to the chrome");
    let HostMessage::AppAppeared { app_id, .. } = appeared else {
        unreachable!("the wait matched on this variant")
    };

    placed(&mut chrome, &app_id, [0.0, 0.0]);
    compositor.wait_for_log("a window was hidden; this desktop's screens go dark");

    placed(&mut chrome, &app_id, [640.0, 480.0]);
    compositor.wait_for_log("a window was shown; this desktop's screens come back on");
}

/// A browser holding a screen wake lock, as for a video call, asks
/// `org.freedesktop.ScreenSaver` to keep the screens on. The screens go dark
/// once it lets go, or once it is gone without letting go.
#[test]
fn a_video_call_in_a_browser_holds_the_screens_on_until_it_lets_go() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(A_DESK_THAT_BLANKS, &bus.address);
    compositor.wait_for_log("nobody is at this desktop; its screens go dark");

    let browser = bus.client_once(SCREEN_SAVER);
    let cookie = inhibit(&browser);
    compositor.wait_for_log(
        "an application asked to keep the screens on; this desktop's screens come back on",
    );
    zbus::block_on(browser.call_method(
        Some(SCREEN_SAVER),
        "/org/freedesktop/ScreenSaver",
        Some(SCREEN_SAVER),
        "UnInhibit",
        &(cookie,),
    ))
    .expect("UnInhibit answers");
    compositor.wait_for_log(
        "an application asked to keep the screens on; this desktop's screens go dark",
    );

    inhibit(&browser);
    compositor.wait_for_log("this desktop's screens come back on");
    drop(browser);
    compositor.wait_for_log(
        "an application that kept the screens on is gone; this desktop's screens go dark",
    );
}

/// A screen saver hold from the engine's own browser process is a page in a
/// browser window, so a page hears it as `domicile-browser` for the shell to
/// name the site. The test is both the engine and the page: its pid dialed the
/// chrome socket.
#[test]
fn a_page_hears_a_browser_window_hold_the_desktop_awake_as_the_browser() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(A_DESK_THAT_BLANKS, &bus.address);
    let mut chrome = compositor.chrome();
    chrome
        .say(&ChromeMessage::Hello {
            protocol_version: domicile_protocol::PROTOCOL_VERSION,
            checked: false,
        })
        .expect("the chrome socket takes a hello");
    chrome
        .say(&ChromeMessage::SystemRequest {
            id: 1,
            request: SystemRequest::IdleHolds,
        })
        .expect("the chrome socket takes a system call");

    let engine = bus.client_once(SCREEN_SAVER);
    inhibit(&engine);
    chrome
        .wait_for(|message| {
            matches!(
                message,
                HostMessage::SystemEvent {
                    id: 1,
                    event: SystemEvent::IdleHolds { holders },
                } if *holders == ["domicile-browser"]
            )
        })
        .expect("the page hears a browser window hold the desktop awake");
}

/// An application that asks and leaves the bus without waiting holds nothing.
/// `dbus-send` is one: it is gone before the compositor can ask who it is.
#[test]
fn an_application_that_asks_and_leaves_at_once_holds_nothing() {
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(A_DESK_THAT_BLANKS, &bus.address);
    let mut chrome = compositor.chrome();
    listen_for_holds(&mut chrome);
    let staying = bus.client_once(SCREEN_SAVER);

    let sent = Command::new("dbus-send")
        .args(["--session", "--type=method_call"])
        .arg(format!("--dest={SCREEN_SAVER}"))
        .arg("/org/freedesktop/ScreenSaver")
        .arg(format!("{SCREEN_SAVER}.Inhibit"))
        .args(["string:a script", "string:a long job"])
        .env("DBUS_SESSION_BUS_ADDRESS", &bus.address)
        .status()
        .expect("dbus-send runs; it is in `nix develop .#full`");
    assert!(sent.success(), "{sent}");
    chrome
        .wait_for(held_by(&["a script"]))
        .expect("the page hears the script hold the desktop awake");

    // Asked after the script, so the script's hold is there or gone for good.
    // This process dialed the chrome socket, so its hold is the browser's.
    inhibit(&staying);
    chrome
        .wait_for(held_by(&["domicile-browser"]))
        .expect("the page hears only the application still on the bus");
}

/// xdg-desktop-portal closes what applications hold, so when it goes, what it
/// held goes too: the next one knows none of it.
#[test]
fn a_portal_frontend_that_goes_lets_go_of_what_it_held() {
    const BACKEND: &str = "org.freedesktop.impl.portal.desktop.domicile";
    let bus = Bus::started();
    let compositor = Compositor::started_on_a_bus(A_DESK_THAT_BLANKS, &bus.address);
    let mut chrome = compositor.chrome();
    listen_for_holds(&mut chrome);

    let frontend = bus.client_once(BACKEND);
    zbus::block_on(frontend.request_name("org.freedesktop.portal.Desktop"))
        .expect("the frontend takes its name");
    zbus::block_on(frontend.call_method(
        Some(BACKEND),
        "/org/freedesktop/portal/desktop",
        Some("org.freedesktop.impl.portal.Inhibit"),
        "Inhibit",
        &(
            ObjectPath::try_from("/org/freedesktop/portal/desktop/request/1_7/i").expect("a path"),
            "org.example.Player",
            "",
            8u32,
            HashMap::<&str, Variant<'_>>::new(),
        ),
    ))
    .expect("Inhibit answers");
    chrome
        .wait_for(held_by(&["org.example.Player"]))
        .expect("the page hears the player hold the desktop awake");

    drop(frontend);
    chrome
        .wait_for(held_by(&[]))
        .expect("the page hears nothing holds once the frontend is gone");
}

/// A page hears the screens sleep on demand, and wake on a key once the first
/// second is over or on a wake, so a lock screen knows when they light.
#[test]
fn a_page_hears_the_displays_sleep_and_a_key_or_a_wake_light_them() {
    let compositor = Compositor::started_with(NOBODY_MENTIONED_IDLE);
    let mut chrome = compositor.chrome();
    let call = |chrome: &mut test_chrome::Chrome, id, request| {
        chrome
            .say(&ChromeMessage::SystemRequest { id, request })
            .expect("the chrome socket takes a system call");
    };
    call(&mut chrome, 1, SystemRequest::DisplaysAsleep);
    chrome
        .wait_for(displays_asleep(1, false))
        .expect("the page hears the displays are lit");

    call(
        &mut chrome,
        2,
        SystemRequest::SleepDisplays { display: None },
    );
    chrome
        .wait_for(displays_asleep(1, true))
        .expect("the page hears the displays sleep");
    call(&mut chrome, 3, SystemRequest::DisplaysAsleep);
    chrome
        .wait_for(displays_asleep(3, true))
        .expect("a page that starts listening while they sleep hears so at once");

    // Past the compositor's `display_sleep::GRACE` of one second, counted
    // from the sleep, which came before the page heard it.
    std::thread::sleep(Duration::from_millis(1500));
    chrome
        .say(&ChromeMessage::Key {
            app_id: "nothing".into(),
            keycode: 30,
            pressed: true,
            modifiers: None,
        })
        .expect("the chrome socket takes a key");
    chrome
        .wait_for(displays_asleep(1, false))
        .expect("the page hears the key light the displays");

    call(
        &mut chrome,
        4,
        SystemRequest::SleepDisplays { display: None },
    );
    chrome
        .wait_for(displays_asleep(1, true))
        .expect("the page hears the displays sleep again");
    call(
        &mut chrome,
        5,
        SystemRequest::WakeDisplays { display: None },
    );
    chrome
        .wait_for(displays_asleep(1, false))
        .expect("the page hears a wake light the displays within the first second");
}

/// Whether `message` tells watch `id` the displays are `asleep`.
fn displays_asleep(id: u32, asleep: bool) -> impl Fn(&HostMessage) -> bool {
    move |message| {
        matches!(
            message,
            HostMessage::SystemEvent {
                id: heard,
                event: SystemEvent::DisplaysAsleep { asleep: heard_asleep },
            } if *heard == id && *heard_asleep == asleep
        )
    }
}

/// Listens for what holds the desktop awake, under id 1, and hears that
/// nothing does.
fn listen_for_holds(chrome: &mut test_chrome::Chrome) {
    chrome
        .say(&ChromeMessage::SystemRequest {
            id: 1,
            request: SystemRequest::IdleHolds,
        })
        .expect("the chrome socket takes a system call");
    chrome
        .wait_for(held_by(&[]))
        .expect("the page hears nothing holds yet");
}

/// Whether `message` tells [`listen_for_holds`] that `holders` hold the
/// desktop awake.
fn held_by(holders: &[&str]) -> impl Fn(&HostMessage) -> bool {
    let holders: Vec<String> = holders.iter().map(|name| name.to_string()).collect();
    move |message| {
        matches!(
            message,
            HostMessage::SystemEvent {
                id: 1,
                event: SystemEvent::IdleHolds { holders: heard },
            } if *heard == holders
        )
    }
}

/// Asks the screen saver to stay off, as Chromium does, returning the cookie.
fn inhibit(connection: &zbus::Connection) -> u32 {
    zbus::block_on(connection.call_method(
        Some(SCREEN_SAVER),
        "/org/freedesktop/ScreenSaver",
        Some(SCREEN_SAVER),
        "Inhibit",
        &("Chromium", "WebRTC has active PeerConnections"),
    ))
    .expect("Inhibit answers")
    .body()
    .deserialize()
    .expect("a cookie")
}

/// The page put `app_id`'s window at the origin with `size`; an empty one
/// hides it.
fn placed(chrome: &mut test_chrome::Chrome, app_id: &str, size: [f64; 2]) {
    chrome
        .say(&ChromeMessage::SetAppBounds {
            app_id: app_id.to_string(),
            position: [0.0, 0.0],
            size,
        })
        .expect("the chrome reports where it put the window");
}

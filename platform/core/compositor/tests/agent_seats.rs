//! Tests that an agent's emulated input goes down its own seat: to the window
//! it points at or focused, never moving the user's pointer or keyboard, and
//! never into an app the user is in. See `src/agent_seats.rs`.

mod raw;
mod running;

use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::{UnixListener, UnixStream};

use domicile_protocol::{
    touch::Touch, AgentPageInput, AgentReach, ChromeMessage, EmulatedInput, HostMessage,
    Passphrase, PointerAxisSource, PointerButton, ShellCommandHelp, SystemEvent, SystemReply,
    SystemRequest, TextField,
};

use crate::raw::Raw;
use crate::running::agents::{an_agent_let_in, an_agent_let_reach, let_in};
use crate::running::{Client, Compositor, THE_PASSPHRASE};

const ONE_DISPLAY: &str = r#"
{ "output": { "displays": [{ "name": "left", "size": [1920, 1080] }] } }
"#;

/// The evdev codes for `a` and `b`.
const EVDEV_KEY_A: u32 = 30;
const EVDEV_KEY_B: u32 = 48;
const EVDEV_LEFT_SHIFT: u32 = 42;

/// The evdev code for the left Alt key.
const EVDEV_LEFT_ALT: u32 = 56;

/// The Linux code for the left mouse button.
const BTN_LEFT: u32 = 0x110;

/// Sends `input` on agent `session`'s seat, as `domicile pointer --agent`
/// does, and returns why it was refused.
fn as_the_agent(
    compositor: &Compositor,
    session: u32,
    input: Vec<EmulatedInput>,
) -> Option<String> {
    as_the_agent_on(compositor.socket(), session, input)
}

/// [`as_the_agent`], on the compositor at `socket`.
fn as_the_agent_on(
    socket: &std::path::Path,
    session: u32,
    input: Vec<EmulatedInput>,
) -> Option<String> {
    emulated_on(socket, Some(session), input)
}

/// Sends `input` to the compositor at `socket`, on agent `agent`'s seat or the
/// user's, and returns why it was refused.
fn emulated_on(
    socket: &std::path::Path,
    agent: Option<u32>,
    input: Vec<EmulatedInput>,
) -> Option<String> {
    let mut asking = UnixStream::connect(socket).expect("the chrome socket is up");
    let said = serde_json::to_string(&ChromeMessage::Emulate { input, agent }).unwrap();
    writeln!(asking, "{said}").expect("the compositor reads the input");
    let mut answer = String::new();
    BufReader::new(asking)
        .read_line(&mut answer)
        .expect("the compositor answers");
    match serde_json::from_str(&answer) {
        Ok(HostMessage::Emulated { refused }) => refused,
        _ => panic!("not an answer to emulated input: {answer}"),
    }
}

/// Why the browser refuses a point where the shell itself is.
const THE_SHELL: &str = "the shell is at that point: act on it by ref";

/// [`as_the_agent`], with the test chrome as the browser: it answers the
/// first `asks` questions the input asks of the browser's pages with
/// `browser`, the window the event reached or why it refused, and returns
/// why the input was refused.
fn as_the_agent_over_pages(
    compositor: &Compositor,
    chrome: &mut test_chrome::Chrome,
    session: u32,
    input: Vec<EmulatedInput>,
    asks: usize,
    mut browser: impl FnMut(&AgentPageInput, &[String]) -> Result<String, String>,
) -> Option<String> {
    let socket = compositor.socket().to_path_buf();
    let sent = std::thread::spawn(move || as_the_agent_on(&socket, session, input));
    for _ in 0..asks {
        let asked = chrome
            .wait_for(|message| matches!(message, HostMessage::AgentInput { quiet: false, .. }))
            .expect("the browser is asked");
        let HostMessage::AgentInput {
            serial,
            seat,
            input,
            barred,
            ..
        } = asked
        else {
            unreachable!("the wait matched on this variant")
        };
        assert_eq!(seat, format!("agent-{session}"));
        let (window, refused) = match browser(&input, &barred) {
            Ok(window) => (Some(window), None),
            Err(why) => (None, Some(why)),
        };
        chrome
            .say(&ChromeMessage::AgentInputReached {
                serial,
                window,
                refused,
            })
            .expect("the browser answers");
    }
    sent.join().expect("the agent's call ends")
}

/// The next quiet event an agent seat's input sent the browser.
fn quietly_told(chrome: &mut test_chrome::Chrome) -> AgentPageInput {
    let told = chrome
        .wait_for(|message| matches!(message, HostMessage::AgentInput { quiet: true, .. }))
        .expect("the browser is told");
    let HostMessage::AgentInput { input, .. } = told else {
        unreachable!("the wait matched on this variant")
    };
    input
}

fn click_at(x: f64, y: f64) -> Vec<EmulatedInput> {
    vec![
        EmulatedInput::PointTo { x, y },
        EmulatedInput::Button {
            button: PointerButton::Left,
            pressed: true,
        },
        EmulatedInput::Button {
            button: PointerButton::Left,
            pressed: false,
        },
    ]
}

fn press(key: &str, pressed: bool) -> Vec<EmulatedInput> {
    vec![EmulatedInput::Key {
        key: key.to_string(),
        pressed,
    }]
}

fn tap(key: &str) -> Vec<EmulatedInput> {
    [true, false]
        .map(|pressed| EmulatedInput::Key {
            key: key.to_string(),
            pressed,
        })
        .to_vec()
}

/// Two windows: the user's on the left, at the origin, and another to the
/// right of it, at x 1000. The user's has their pointer and keyboard.
struct TwoWindows {
    chrome: test_chrome::Chrome,
    users: (Client, String),
    other: (Client, String),
    /// The other window's id as `list-windows` gives it.
    other_listed: String,
}

fn two_windows(compositor: &Compositor) -> TwoWindows {
    two_windows_with(compositor, &[])
}

/// [`two_windows`], the other window's client started with `extra`.
fn two_windows_with(compositor: &Compositor, extra: &[&str]) -> TwoWindows {
    let mut chrome = compositor.chrome();
    let mut opened = |title: &str, extra: &[&str]| {
        let client = compositor.client_with(title, extra);
        let appeared = chrome
            .wait_for(|message| {
                matches!(message, HostMessage::AppAppeared { title: Some(t), .. } if t == title)
            })
            .expect("a client that opened a window is announced to the chrome");
        let HostMessage::AppAppeared {
            app_id,
            toplevel_id,
            ..
        } = appeared
        else {
            unreachable!("the wait matched on this variant")
        };
        ((client, app_id), toplevel_id)
    };
    let (users, _) = opened("users", &[]);
    let (other, other_listed) = opened("other", extra);
    for (app_id, x) in [(&users.1, 0.0), (&other.1, 1000.0)] {
        chrome
            .say(&ChromeMessage::SetAppBounds {
                app_id: app_id.clone(),
                position: [x, 0.0],
                size: [800.0, 600.0],
            })
            .expect("the chrome places the window");
    }
    for message in [
        ChromeMessage::FocusApp {
            app_id: users.1.clone(),
        },
        ChromeMessage::PointerMotion {
            app_id: users.1.clone(),
            x: 10.0,
            y: 10.0,
            moved: true,
        },
    ] {
        chrome
            .say(&message)
            .expect("the chrome forwards the user's input");
    }
    compositor.wait_for_log("keyboard focus -> client");
    TwoWindows {
        chrome,
        users,
        other,
        other_listed,
    }
}

/// An agent focuses a native window by the id `list-windows` gives it, as
/// its MCP tools name windows, and types there.
#[test]
fn an_agent_focuses_a_native_window_by_its_listed_id() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);

    assert_eq!(
        as_the_agent(
            &compositor,
            session,
            vec![EmulatedInput::Focus {
                window: desk.other_listed.clone()
            }]
        ),
        None
    );
    assert_eq!(as_the_agent(&compositor, session, tap("a")), None);
    assert!(
        desk.other
            .0
            .wait_for_trace(&format!(", {EVDEV_KEY_A}, 1)"), 1),
        "the agent's key never reached the window it focused; it traced:\n{}",
        desk.other.0.trace()
    );
}

/// Has the shell listen under `id` for shell commands, one of them on a
/// window and one an agent runs on its own desk, and waits for the reply. The agent's command comes over another
/// connection, which the compositor may read first, so only the reply says the
/// shell will hear it.
fn listening_for_shell_commands(chrome: &mut test_chrome::Chrome, id: u32) {
    chrome
        .say(&ChromeMessage::SystemRequest {
            id,
            request: SystemRequest::ShellCommands {
                commands: vec![
                    ShellCommandHelp {
                        usage: "kill".into(),
                        description: "Close the window.".into(),
                        window: true,
                        agent: false,
                    },
                    ShellCommandHelp {
                        usage: "workspace <name>".into(),
                        description: "Go to a workspace.".into(),
                        window: false,
                        agent: true,
                    },
                ],
                bindings: Vec::new(),
                completes: false,
            },
        })
        .expect("the chrome socket takes a request");
    chrome
        .wait_for(|message| {
            matches!(
                message,
                HostMessage::SystemReply { id: of, reply: SystemReply::Started } if *of == id
            )
        })
        .expect("the shell listens for commands");
}

/// Sends shell command `command` on `window` for agent `session`, as
/// `domicile send-shell --agent` does, naming the window after the command's
/// first word, and returns how it ended.
fn shell_command_as_the_agent(
    compositor: &Compositor,
    session: u32,
    window: Option<&str>,
    command: &[&str],
) -> std::thread::JoinHandle<SystemReply> {
    let mut asking = UnixStream::connect(compositor.socket()).expect("the chrome socket is up");
    let said = serde_json::to_string(&ChromeMessage::SystemRequest {
        id: 1,
        request: SystemRequest::SendShell {
            command: command[..1]
                .iter()
                .copied()
                .chain(window.into_iter().flat_map(|window| ["--window", window]))
                .chain(command[1..].iter().copied())
                .map(str::to_string)
                .collect(),
            agent: Some(session),
        },
    })
    .unwrap();
    writeln!(asking, "{said}").expect("the compositor reads the command");
    std::thread::spawn(move || {
        let mut answer = String::new();
        BufReader::new(asking)
            .read_line(&mut answer)
            .expect("the compositor answers");
        match serde_json::from_str(&answer) {
            Ok(HostMessage::SystemReply { reply, .. }) => reply,
            _ => panic!("not an answer to a shell command: {answer}"),
        }
    })
}

/// An agent's shell command on a window its seat holds reaches the shell
/// aimed at that window, by the id the shell knows it by, so the shell acts
/// on it and not on the user's focus.
#[test]
fn an_agents_shell_command_acts_on_a_window_it_holds() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    listening_for_shell_commands(&mut desk.chrome, 7);
    assert_eq!(
        as_the_agent(
            &compositor,
            session,
            vec![EmulatedInput::Focus {
                window: desk.other_listed.clone()
            }]
        ),
        None
    );

    let sent = shell_command_as_the_agent(
        &compositor,
        session,
        Some(&desk.other_listed),
        &["move", "container", "to", "workspace", "3"],
    );

    let heard = desk
        .chrome
        .wait_for(|message| {
            matches!(
                message,
                HostMessage::SystemEvent {
                    id: 7,
                    event: SystemEvent::ShellCommand { .. },
                }
            )
        })
        .expect("the shell hears the agent's command");
    let HostMessage::SystemEvent {
        event:
            SystemEvent::ShellCommand {
                command,
                sent: number,
                window,
                agent,
            },
        ..
    } = heard
    else {
        unreachable!("the wait matched on this variant")
    };
    assert_eq!(window, Some(desk.other.1.clone()));
    assert_eq!(agent, Some(format!("agent-{session}")));
    assert_eq!(command, ["move", "container", "to", "workspace", "3"]);
    desk.chrome
        .say(&ChromeMessage::SystemRequest {
            id: 8,
            request: SystemRequest::AnswerShellCommand {
                sent: number,
                refused: None,
                output: None,
            },
        })
        .expect("the chrome socket takes an answer");
    assert_eq!(
        sent.join().expect("the agent's call ends"),
        SystemReply::Sent { output: None }
    );
}

/// An agent's shell command that names no window reaches the shell with the
/// agent's seat and the window the agent's own keyboard is in, not the user's
/// focus, or no window while its keyboard is in none.
#[test]
fn an_agents_shell_command_naming_no_window_acts_on_its_own_focus() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    listening_for_shell_commands(&mut desk.chrome, 7);
    let agent = Some(format!("agent-{session}"));

    let _unfocused = shell_command_as_the_agent(&compositor, session, None, &["workspace", "7"]);
    assert_eq!(
        heard_shell_command(&mut desk.chrome),
        (
            vec!["workspace".to_string(), "7".to_string()],
            None,
            agent.clone()
        )
    );

    assert_eq!(
        as_the_agent(
            &compositor,
            session,
            vec![EmulatedInput::Focus {
                window: desk.other_listed.clone()
            }]
        ),
        None
    );
    let _sent = shell_command_as_the_agent(&compositor, session, None, &["floating", "toggle"]);
    assert_eq!(
        heard_shell_command(&mut desk.chrome),
        (
            vec!["floating".to_string(), "toggle".to_string()],
            Some(desk.other.1.clone()),
            agent
        )
    );
}

/// The words, window and agent of the next shell command the shell listening
/// under id 7 hears.
fn heard_shell_command(
    chrome: &mut test_chrome::Chrome,
) -> (Vec<String>, Option<String>, Option<String>) {
    let heard = chrome
        .wait_for(|message| {
            matches!(
                message,
                HostMessage::SystemEvent {
                    id: 7,
                    event: SystemEvent::ShellCommand { .. },
                }
            )
        })
        .expect("the shell hears the agent's command");
    let HostMessage::SystemEvent {
        event:
            SystemEvent::ShellCommand {
                command,
                window,
                agent,
                ..
            },
        ..
    } = heard
    else {
        unreachable!("the wait matched on this variant")
    };
    (command, window, agent)
}

/// An agent's shell command on a window its seat doesn't hold, such as the
/// user's, is refused before the shell hears it.
#[test]
fn an_agents_shell_command_on_a_window_it_does_not_hold_is_refused() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);

    let sent = shell_command_as_the_agent(&compositor, session, Some(&desk.users.1), &["kill"]);

    let SystemReply::Failed { error } = sent.join().expect("the agent's call ends") else {
        panic!("the agent's command on the user's window was sent");
    };
    assert_eq!(
        error.message,
        format!(
            "your seat doesn't hold window {}: focus_window it first, or act on it by ref",
            desk.users.1
        )
    );
}

/// An agent let reach some windows acts on them by ref, through its tools. It
/// has no seat to reach any window with, one the user shared or not, whichever
/// id names it.
#[test]
fn an_agent_let_reach_one_window_has_no_input_on_any() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let shared = desk.other_listed.clone();
    let (_held, session) = an_agent_let_reach(&compositor, &mut desk.chrome, &shared);

    let not_the_seat = |did: &str, refused: Option<String>| {
        assert_eq!(
            refused.as_deref(),
            Some(
                "the user let this agent reach some windows, by ref: not the pointer or the \
                 keyboard"
            ),
            "{did}"
        );
    };
    for window in [&desk.users.1, &desk.other.1, &shared] {
        for input in [
            EmulatedInput::Focus {
                window: window.clone(),
            },
            EmulatedInput::Hold {
                window: window.clone(),
            },
        ] {
            let did = format!("{input:?}");
            not_the_seat(&did, as_the_agent(&compositor, session, vec![input]));
        }
        not_the_seat(
            &format!("asked for {window}"),
            asking_for(&compositor, session, window)
                .join()
                .expect("the agent's call ends"),
        );
        let sent = shell_command_as_the_agent(&compositor, session, Some(window), &["kill"]);
        let SystemReply::Failed { error } = sent.join().expect("the agent's call ends") else {
            panic!("the agent's command on {window} was sent");
        };
        assert!(
            error.message.contains("your seat doesn't hold window"),
            "{}",
            error.message
        );
    }
    for (did, input) in [
        ("clicked in the user's window", click_at(10.0, 10.0)),
        ("clicked in the shared one", click_at(1010.0, 10.0)),
        ("typed", tap("a")),
    ] {
        not_the_seat(did, as_the_agent(&compositor, session, input));
    }
}

/// The agent clicks and types in the other window while the user's pointer
/// and keyboard stay in theirs: the user's window hears none of it, and the
/// user's next key still reaches their own window.
#[test]
fn an_agent_clicks_and_types_in_another_window_without_moving_the_user() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);

    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    assert_eq!(as_the_agent(&compositor, session, tap("a")), None);

    let (other, users) = (&mut desk.other.0, &mut desk.users.0);
    for (what, tail) in [
        ("the agent's click", format!(", {BTN_LEFT}, 1)")),
        ("the agent's key", format!(", {EVDEV_KEY_A}, 1)")),
        ("the agent's key's release", format!(", {EVDEV_KEY_A}, 0)")),
    ] {
        assert!(
            other.wait_for_trace(&tail, 1),
            "{what} never reached the window it went to; it traced:\n{}",
            other.trace()
        );
    }
    desk.chrome
        .say(&ChromeMessage::Key {
            app_id: desk.users.1.clone(),
            keycode: EVDEV_KEY_B,
            pressed: true,
            modifiers: None,
        })
        .expect("the chrome forwards the user's key");
    assert!(
        users.wait_for_trace(&format!(", {EVDEV_KEY_B}, 1)"), 1),
        "the user's key went elsewhere after the agent typed; their window traced:\n{}",
        users.trace()
    );
    let traced = users.trace();
    assert!(
        !traced.contains(&format!(", {EVDEV_KEY_A}, 1)"))
            && !traced.contains(&format!(", {BTN_LEFT}, 1)")),
        "the agent's input reached the user's window:\n{traced}"
    );
}

/// The user and an agent hold the same key at once, each in their own window.
#[test]
fn an_agents_held_keys_are_not_the_users() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let users = desk.users.1.clone();
    let mut user = |keycode: u32, pressed: bool| {
        desk.chrome
            .say(&ChromeMessage::Key {
                app_id: users.clone(),
                keycode,
                pressed,
                modifiers: None,
            })
            .expect("the chrome forwards the user's key");
    };
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );

    user(EVDEV_KEY_A, true);
    user(EVDEV_KEY_B, true);
    // What an agent holds comes up as its call ends. It lets go of `b` twice.
    let held = [("Shift_L", true), ("b", true), ("b", false), ("b", false)]
        .into_iter()
        .flat_map(|(key, pressed)| press(key, pressed))
        .collect();
    assert_eq!(as_the_agent(&compositor, session, held), None);
    user(EVDEV_KEY_B, false);
    user(EVDEV_KEY_A, false);

    let (other, users) = (&mut desk.other.0, &mut desk.users.0);
    assert!(users.wait_for_trace(&format!(", {EVDEV_KEY_A}, 0)"), 1));
    assert!(other.wait_for_trace(&format!(", {EVDEV_LEFT_SHIFT}, 0)"), 1));
    let traces = [(&*users, EVDEV_KEY_A), (&*other, EVDEV_LEFT_SHIFT)];
    for (window, own) in traces {
        let trace = window.trace();
        for keycode in [own, EVDEV_KEY_B] {
            for state in [1, 0] {
                assert_eq!(
                    trace.matches(&format!(", {keycode}, {state})")).count(),
                    1,
                    "key {keycode} to state {state}; the window traced:\n{trace}"
                );
            }
        }
    }
    assert!(
        !users.trace().contains(&format!(", {EVDEV_LEFT_SHIFT}, 1)")),
        "the agent's Shift is the user's too:\n{}",
        users.trace()
    );
}

/// An app the user is in is theirs: the agent is told to act on it by ref.
/// So is the shell, under the agent's pointer, which the browser refuses.
#[test]
fn an_agent_is_refused_the_users_app_and_the_empty_desk() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);

    let refused = as_the_agent(&compositor, session, click_at(100.0, 100.0));
    assert!(
        refused
            .as_deref()
            .is_some_and(|why| why.contains("the user is using this app")),
        "the agent clicked in the user's window: {refused:?}"
    );
    let refused = as_the_agent_over_pages(
        &compositor,
        &mut desk.chrome,
        session,
        click_at(900.0, 900.0),
        1,
        |_, _| Err(THE_SHELL.to_string()),
    );
    assert_eq!(refused.as_deref(), Some(THE_SHELL));
    let refused = as_the_agent(&compositor, session, tap("a"));
    assert!(
        refused
            .as_deref()
            .is_some_and(|why| why.contains("in no window")),
        "the agent typed with no window of its own: {refused:?}"
    );
}

/// A pointer that left a window between calls is not still over it: a click
/// on the empty desk after one in a window is refused, and the window hears
/// one click.
#[test]
fn an_agents_pointer_that_moved_off_a_window_clicks_nothing_there() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );

    let refused = as_the_agent_over_pages(
        &compositor,
        &mut desk.chrome,
        session,
        click_at(900.0, 900.0),
        1,
        |_, _| Err(THE_SHELL.to_string()),
    );

    assert_eq!(refused.as_deref(), Some(THE_SHELL));
    let other = &mut desk.other.0;
    assert!(other.wait_for_trace(&format!(", {BTN_LEFT}, 0)"), 1));
    assert_eq!(
        other.trace().matches(&format!(", {BTN_LEFT}, 1)")).count(),
        1,
        "the window under the agent's last call was clicked again:\n{}",
        other.trace()
    );
}

/// The surface a client's menu is, from its trace.
fn menu_surface(client: &mut Client) -> String {
    assert!(
        client.wait_for_trace(".opened(", 1),
        "no menu opened:\n{}",
        client.trace()
    );
    client
        .trace()
        .lines()
        .find_map(|line| line.split_once(".opened(").map(|(_, rest)| rest))
        .and_then(|rest| rest.strip_suffix(')'))
        .expect("the client says which surface its menu is")
        .to_string()
}

/// A menu the agent opens grabs the agent's keyboard, not the user's: the
/// user keeps typing in their window, and the agent's clicks reach the menu.
#[test]
fn a_menu_an_agent_opens_takes_the_agents_keyboard_and_pointer() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows_with(&compositor, &["--grabbing-menu"]);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    let menu = menu_surface(&mut desk.other.0);
    assert!(
        desk.other.0.wait_for_trace(&format!("enter({menu})"), 1),
        "the agent's keyboard did not go to its menu:\n{}",
        desk.other.0.trace()
    );

    desk.chrome
        .say(&ChromeMessage::Key {
            app_id: desk.users.1.clone(),
            keycode: EVDEV_KEY_B,
            pressed: true,
            modifiers: None,
        })
        .expect("the chrome forwards the user's key");
    assert!(
        desk.users
            .0
            .wait_for_trace(&format!(", {EVDEV_KEY_B}, 1)"), 1),
        "the agent's menu took the user's keyboard; their window traced:\n{}",
        desk.users.0.trace()
    );

    // The menu is at 10,20 in its window, 120 by 80.
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1050.0, 60.0)),
        None
    );
    assert!(
        desk.other.0.wait_for_trace(&format!("{menu}, 40, 40)"), 1),
        "the agent's pointer did not enter its menu:\n{}",
        desk.other.0.trace()
    );
}

/// A menu stays open, with the agent's keyboard, when the agent names its
/// window again, as it does with each key it sends.
#[test]
fn an_agents_menu_stays_as_the_agent_names_its_window() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows_with(&compositor, &["--grabbing-menu"]);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    let menu = menu_surface(&mut desk.other.0);
    assert!(desk.other.0.wait_for_trace(&format!("enter({menu})"), 1));

    let window = desk.other.1.clone();
    let mut named = vec![EmulatedInput::Focus { window }];
    named.extend(tap("b"));
    assert_eq!(as_the_agent(&compositor, session, named), None);

    assert!(desk
        .other
        .0
        .wait_for_trace(&format!(", {EVDEV_KEY_B}, 1)"), 1));
    let trace = desk.other.0.trace();
    assert!(
        !trace.contains(".popup_done()"),
        "the menu closed:\n{trace}"
    );
}

/// A menu an agent left open closes when the agent goes to another window,
/// and takes nothing from it.
#[test]
fn an_agents_menu_closes_as_its_keyboard_goes_to_another_window() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows_with(&compositor, &["--grabbing-menu"]);
    let mut third = compositor.client("third");
    let appeared = desk
        .chrome
        .wait_for(|message| {
            matches!(message, HostMessage::AppAppeared { title: Some(t), .. } if t == "third")
        })
        .expect("the third window opens");
    let HostMessage::AppAppeared {
        app_id: third_window,
        ..
    } = appeared
    else {
        unreachable!("the wait matched on this variant")
    };
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    let menu = menu_surface(&mut desk.other.0);
    assert!(desk.other.0.wait_for_trace(&format!("enter({menu})"), 1));

    assert_eq!(
        as_the_agent(
            &compositor,
            session,
            vec![EmulatedInput::Focus {
                window: third_window
            }]
        ),
        None
    );

    assert!(
        desk.other.0.wait_for_trace(".popup_done()", 1),
        "the menu stayed open:\n{}",
        desk.other.0.trace()
    );
    assert_eq!(as_the_agent(&compositor, session, tap("b")), None);
    assert!(
        third.wait_for_trace(&format!(", {EVDEV_KEY_B}, 1)"), 1),
        "the agent's key went elsewhere:\n{}",
        third.trace()
    );
}

/// The user's keyboard passing over a window an agent drives, as Alt-Tab's
/// does, takes nothing: a modifier held on the way, the focus on it and off
/// again. The agent types there all along.
#[test]
fn the_users_focus_passing_over_an_agents_window_takes_nothing() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    let (users, other) = (desk.users.1.clone(), desk.other.1.clone());

    the_user_keys(&mut desk.chrome, &users, EVDEV_LEFT_ALT, true);
    the_user_focuses(&compositor, &mut desk.chrome, &other, 2);
    assert_eq!(
        as_the_agent(&compositor, session, tap("a")),
        None,
        "the user's focus alone took the window"
    );
    the_user_focuses(&compositor, &mut desk.chrome, &users, 3);
    the_user_keys(&mut desk.chrome, &users, EVDEV_LEFT_ALT, false);

    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None,
        "the user's focus passing over took the window"
    );
}

/// The user's keyboard waiting on a window an agent drives goes in once the
/// agent leaves.
#[test]
fn the_users_keyboard_goes_into_a_window_the_agent_leaves() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    let other = desk.other.1.clone();
    the_user_focuses(&compositor, &mut desk.chrome, &other, 2);

    drop(held);

    assert!(
        desk.other.0.wait_for_trace(".enter(wl_surface", 2),
        "the user's keyboard never went into the window the agent left; it traced:\n{}",
        desk.other.0.trace()
    );
}

/// An agent that leaves a locked desk gives the user's waiting keyboard to no
/// window: the lock screen has it.
#[test]
fn an_agent_that_leaves_a_locked_desk_lets_no_keyboard_in() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    let other = desk.other.1.clone();
    the_user_focuses(&compositor, &mut desk.chrome, &other, 2);
    desk.chrome
        .say(&ChromeMessage::Lock)
        .expect("the chrome locks the desk");
    desk.chrome
        .wait_for(|message| matches!(message, HostMessage::Locked { locked: true }))
        .expect("the desk locks");

    drop(held);
    compositor.wait_for_log("an agent's seat went with its session");

    // Opened again, the user's pointer reaches the window: anything sent it
    // while the desk was locked came first.
    desk.chrome
        .say(&ChromeMessage::Unlock {
            passphrase: Passphrase::from(THE_PASSPHRASE),
        })
        .expect("the chrome offers the passphrase");
    compositor.wait_for_log("the passphrase opened this desktop");
    desk.chrome
        .say(&ChromeMessage::PointerMotion {
            app_id: other,
            x: 77.0,
            y: 10.0,
            moved: true,
        })
        .expect("the chrome forwards the user's pointer");
    assert!(
        desk.other.0.wait_for_trace("77", 1),
        "the user's pointer never reached the window; it traced:\n{}",
        desk.other.0.trace()
    );
    assert_eq!(
        desk.other.0.trace().matches(".enter(wl_surface").count(),
        1,
        "a keyboard besides the agent's went into the window under the lock screen:\n{}",
        desk.other.0.trace()
    );
}

/// The user's key into a window an agent drives takes it: the key reaches
/// the window, and the agent's next input there is refused.
#[test]
fn the_user_takes_a_window_from_an_agent_by_typing_in_it() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    let other = desk.other.1.clone();
    the_user_focuses(&compositor, &mut desk.chrome, &other, 2);

    the_user_keys(&mut desk.chrome, &other, EVDEV_KEY_B, true);

    assert!(
        desk.other
            .0
            .wait_for_trace(&format!(", {EVDEV_KEY_B}, 1)"), 1),
        "the user's key never reached the window they typed in; it traced:\n{}",
        desk.other.0.trace()
    );
    let refused = as_the_agent(&compositor, session, click_at(1100.0, 100.0));
    assert!(
        refused
            .as_deref()
            .is_some_and(|why| why.contains("took over")),
        "the agent clicked in the window the user typed in: {refused:?}"
    );
}

/// `domicile key --window` into a window an agent drives takes it, as the
/// user's own key does.
#[test]
fn a_key_command_takes_the_window_it_names_from_an_agent() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    let window = desk.other_listed.clone();
    let socket = compositor.socket().to_path_buf();
    let typed = std::thread::spawn(move || {
        emulated_on(
            &socket,
            None,
            [vec![EmulatedInput::Focus { window }], tap("a")].concat(),
        )
    });
    desk.chrome
        .wait_for(|message| matches!(message, HostMessage::FocusRequested { .. }))
        .expect("the shell is asked to give the window the keyboard");

    desk.chrome
        .say(&ChromeMessage::FocusApp {
            app_id: desk.other.1.clone(),
        })
        .expect("the chrome gives the window the keyboard");

    assert_eq!(typed.join().expect("the command ends"), None);
    assert!(
        desk.other
            .0
            .wait_for_trace(&format!(", {EVDEV_KEY_A}, 1)"), 1),
        "the key never reached the window named; it traced:\n{}",
        desk.other.0.trace()
    );
}

/// A page's text field gives the browser a stand-in client that holds the
/// keyboard whenever no window does, as when the user's waits outside an app
/// an agent is in. The keyboard still counts as in that app's window, so a
/// key command finds it there with no further word from the shell.
#[test]
fn a_key_command_finds_the_window_the_users_keyboard_waits_on() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    desk.chrome
        .say(&ChromeMessage::TextInput {
            field: TextField {
                enabled: true,
                surrounding: None,
                hint: 0,
                purpose: 0,
                cursor: None,
            },
        })
        .expect("the browser says a page's field has the focus");
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    let other = desk.other.1.clone();
    the_user_focuses(&compositor, &mut desk.chrome, &other, 2);
    compositor.wait_for_log("its stand-in editor takes it");

    let focus = EmulatedInput::Focus {
        window: desk.other_listed.clone(),
    };
    assert_eq!(
        emulated_on(compositor.socket(), None, [vec![focus], tap("a")].concat()),
        None
    );
    assert!(
        desk.other
            .0
            .wait_for_trace(&format!(", {EVDEV_KEY_A}, 1)"), 1),
        "the key never reached the window named; it traced:\n{}",
        desk.other.0.trace()
    );
}

/// The user's click in a window an agent drives takes it, wherever the
/// shell's focus came first.
#[test]
fn the_user_takes_a_window_from_an_agent_by_clicking_in_it() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    let other = desk.other.1.clone();
    the_user_focuses(&compositor, &mut desk.chrome, &other, 2);
    let released = format!(", {BTN_LEFT}, 0)");
    let was_released = desk.other.0.trace().matches(&released).count();

    the_user_presses_in(&mut desk.chrome, &other);

    // The chrome and the agent talk on separate sockets: until the user's
    // click has reached the window, the agent may still be the one in it.
    assert!(
        desk.other.0.wait_for_trace(&released, was_released + 1),
        "the user's click never reached the window they clicked in; it traced:\n{}",
        desk.other.0.trace()
    );
    let refused = as_the_agent(&compositor, session, click_at(1100.0, 100.0));
    assert!(
        refused
            .as_deref()
            .is_some_and(|why| why.contains("took over")),
        "the agent clicked in the window the user clicked in: {refused:?}"
    );
}

/// The user's finger on a window an agent drives takes it.
#[test]
fn the_user_takes_a_window_from_an_agent_by_touching_it() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    let framed = "touch_frame()";
    let was_framed = desk.other.0.trace().matches(framed).count();

    desk.chrome
        .say(&ChromeMessage::Touch {
            app_id: desk.other.1.clone(),
            touch: Touch::Down {
                id: 0,
                time: 0,
                x: 100.0,
                y: 100.0,
            },
        })
        .expect("the chrome forwards the user's finger");

    // The chrome and the agent talk on separate sockets: until the user's
    // finger has reached the window, the agent may still be the one in it.
    assert!(
        desk.other.0.wait_for_trace(framed, was_framed + 1),
        "the user's finger never reached the window they touched; it traced:\n{}",
        desk.other.0.trace()
    );
    let refused = as_the_agent(&compositor, session, click_at(1100.0, 100.0));
    assert!(
        refused
            .as_deref()
            .is_some_and(|why| why.contains("took over")),
        "the agent clicked in the window the user touched: {refused:?}"
    );
}

/// The user's pointer moving and scrolling over a window an agent drives
/// takes nothing: once it moves on, the agent clicks there again.
#[test]
fn the_users_pointer_over_an_agents_window_takes_nothing() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    let (users, other) = (desk.users.1.clone(), desk.other.1.clone());
    let back_in_users = ", 10, 10)";
    let was_in_users = desk.users.0.trace().matches(back_in_users).count();

    for message in [
        ChromeMessage::PointerMotion {
            app_id: other.clone(),
            x: 100.0,
            y: 100.0,
            moved: true,
        },
        ChromeMessage::PointerAxis {
            app_id: other.clone(),
            dx: 0.0,
            dy: 40.0,
            v120_x: 0,
            v120_y: 120,
            source: PointerAxisSource::Wheel,
            stop_x: false,
            stop_y: false,
        },
        ChromeMessage::PointerMotion {
            app_id: users,
            x: 10.0,
            y: 10.0,
            moved: true,
        },
    ] {
        desk.chrome
            .say(&message)
            .expect("the chrome forwards the user's pointer");
    }
    // The chrome and the agent talk on separate sockets: until the pointer
    // is back in the user's window, the user is still in the agent's app.
    assert!(
        desk.users.0.wait_for_trace(back_in_users, was_in_users + 1),
        "the user's pointer came back to their window:\n{}",
        desk.users.0.trace()
    );

    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None,
        "the user's pointer passing over took the window"
    );
    assert_eq!(as_the_agent(&compositor, session, tap("a")), None);
}

/// The user's key `keycode`, which the shell forwards to `app_id`.
fn the_user_keys(chrome: &mut test_chrome::Chrome, app_id: &str, keycode: u32, pressed: bool) {
    chrome
        .say(&ChromeMessage::Key {
            app_id: app_id.to_string(),
            keycode,
            pressed,
            modifiers: None,
        })
        .expect("the chrome forwards the user's key");
}

/// The user's pointer moves into `app_id` and clicks there.
fn the_user_presses_in(chrome: &mut test_chrome::Chrome, app_id: &str) {
    for message in [
        ChromeMessage::PointerMotion {
            app_id: app_id.to_string(),
            x: 100.0,
            y: 100.0,
            moved: true,
        },
        ChromeMessage::PointerButton {
            app_id: app_id.to_string(),
            button: BTN_LEFT,
            pressed: true,
        },
        ChromeMessage::PointerButton {
            app_id: app_id.to_string(),
            button: BTN_LEFT,
            pressed: false,
        },
    ] {
        chrome
            .say(&message)
            .expect("the chrome forwards the user's click");
    }
}

/// An agent that has gone has no seat to send on.
#[test]
fn an_agent_that_left_sends_nothing() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );

    drop(held);
    compositor.wait_for_log("an agent's seat went with its session");

    let refused = as_the_agent(&compositor, session, tap("a"));
    assert!(
        refused
            .as_deref()
            .is_some_and(|why| why.contains("no agent is in")),
        "a gone agent still typed: {refused:?}"
    );
}

/// Opens a window titled `title` whose client is started with `extra`, and
/// returns it with its app id.
fn a_window(
    compositor: &Compositor,
    chrome: &mut test_chrome::Chrome,
    title: &str,
    extra: &[&str],
) -> (Client, String) {
    let client = compositor.client_with(title, extra);
    let appeared = chrome
        .wait_for(|message| {
            matches!(message, HostMessage::AppAppeared { title: Some(t), .. } if t == title)
        })
        .expect("a client that opened a window is announced to the chrome");
    let HostMessage::AppAppeared { app_id, .. } = appeared else {
        unreachable!("the wait matched on this variant")
    };
    (client, app_id)
}

/// Gives the user's keyboard to `app_id`, as the shell does on a click.
fn the_user_focuses(
    compositor: &Compositor,
    chrome: &mut test_chrome::Chrome,
    app_id: &str,
    times: usize,
) {
    chrome
        .say(&ChromeMessage::FocusApp {
            app_id: app_id.to_string(),
        })
        .expect("the chrome forwards the user's focus");
    compositor.wait_for_log_times("keyboard focus -> client", times);
}

/// An agent copies and pastes on a clipboard of its own: its copy reaches
/// the window it pastes in, never the user's clipboard, and the user's copy
/// never reaches the agent.
#[test]
fn an_agent_copies_and_pastes_on_its_own_clipboard() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let (mut users_copying, users_copier) = a_window(
        &compositor,
        &mut chrome,
        "users copier",
        &[
            "--copy",
            "the user's copy",
            "--copy-primary",
            "the user's selection",
        ],
    );
    let (mut agents_copying, agents_copier) = a_window(
        &compositor,
        &mut chrome,
        "agents copier",
        &[
            "--copy",
            "the agent's copy",
            "--copy-primary",
            "the agent's selection",
        ],
    );
    let (mut agents_paste, agents_pasting) =
        a_window(&compositor, &mut chrome, "agents paste", &["--paste"]);
    let (mut users_paste, users_pasting) =
        a_window(&compositor, &mut chrome, "users paste", &["--paste"]);
    // The protocol denies `set_selection` from a client without the
    // keyboard, so each copier must have its copy handled (as
    // `tests/selection.rs` waits for it) before the
    // keyboard that let it copy moves on.
    the_user_focuses(&compositor, &mut chrome, &users_copier, 1);
    assert!(
        users_copying.wait_for_trace("copy handled", 1),
        "the window the user focused could not copy; it traced:\n{}",
        users_copying.trace()
    );
    let (_held, session) = an_agent_let_in(&compositor, &mut chrome);

    let agent_focuses = |window: &str| {
        assert_eq!(
            as_the_agent(
                &compositor,
                session,
                vec![EmulatedInput::Focus {
                    window: window.to_string()
                }]
            ),
            None
        );
    };
    agent_focuses(&agents_copier);
    assert!(
        agents_copying.wait_for_trace("copy handled", 1),
        "the window the agent focused could not copy; it traced:\n{}",
        agents_copying.trace()
    );
    agent_focuses(&agents_pasting);
    for (what, line) in [
        ("clipboard", "clipboard: the agent's copy"),
        ("middle-click selection", "primary: the agent's selection"),
    ] {
        assert!(
            agents_paste.wait_for_trace(line, 1),
            "the agent's {what} never reached the window it pasted in; it traced:\n{}",
            agents_paste.trace()
        );
    }

    the_user_focuses(&compositor, &mut chrome, &users_pasting, 2);
    for (what, line) in [
        ("clipboard", "clipboard: the user's copy"),
        ("middle-click selection", "primary: the user's selection"),
    ] {
        assert!(
            users_paste.wait_for_trace(line, 1),
            "the user's {what} did not survive the agent's copy; their window traced:\n{}",
            users_paste.trace()
        );
    }
    let (agents, users) = (agents_paste.trace(), users_paste.trace());
    assert!(
        !agents.contains("the user's"),
        "the user's clipboard reached the agent:\n{agents}"
    );
    assert!(
        !users.contains("the agent's"),
        "the agent's clipboard reached the user:\n{users}"
    );
}

/// A menu the user opens in the app an agent types in takes the app from the
/// agent: the agent's keys there are refused, rather than both keyboards
/// sharing the app and its clipboard.
#[test]
fn a_menu_the_user_opens_takes_the_app_from_the_agents_keyboard() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows_with(&compositor, &["--grabbing-menu"]);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(
            &compositor,
            session,
            vec![EmulatedInput::Focus {
                window: desk.other.1.clone()
            }]
        ),
        None
    );

    let app_id = desk.other.1.clone();
    desk.chrome
        .say(&ChromeMessage::PointerMotion {
            app_id: app_id.clone(),
            x: 100.0,
            y: 100.0,
            moved: true,
        })
        .expect("the chrome forwards the user's pointer");
    for pressed in [true, false] {
        desk.chrome
            .say(&ChromeMessage::PointerButton {
                app_id: app_id.clone(),
                button: BTN_LEFT,
                pressed,
            })
            .expect("the chrome forwards the user's click");
    }
    let menu = menu_surface(&mut desk.other.0);
    assert!(
        desk.other.0.wait_for_trace(&format!("enter({menu})"), 1),
        "the user's keyboard did not go to their menu:\n{}",
        desk.other.0.trace()
    );
    let traced = desk.other.0.trace();
    let left = traced.find("keys_left(");
    let menu_entered = traced.find(&format!("enter({menu})"));
    assert!(
        left.is_some() && left < menu_entered,
        "the agent's keyboard stayed in the app while the user's entered it:\n{traced}"
    );

    let refused = as_the_agent(&compositor, session, tap("a"));
    assert!(
        refused.is_some(),
        "the agent kept typing in the app the user opened a menu in"
    );
}

/// The seats the shell was last told of.
fn told_seats(
    chrome: &mut test_chrome::Chrome,
    until: impl Fn(&[domicile_protocol::AgentSeat]) -> bool,
) -> Vec<domicile_protocol::AgentSeat> {
    let told = chrome
        .wait_for(|message| matches!(message, HostMessage::Seats { seats } if until(seats)))
        .expect("the shell is told the agent seats");
    let HostMessage::Seats { seats } = told else {
        unreachable!("the wait matched on this variant")
    };
    seats
}

/// The shell hears where an agent's pointer is and which window it holds,
/// to draw it.
#[test]
fn the_shell_is_told_what_an_agents_seat_holds() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );

    let other = desk.other.1.clone();
    let seats = told_seats(&mut desk.chrome, |seats| {
        seats
            .iter()
            .any(|seat| seat.focused.as_deref() == Some(other.as_str()))
    });
    assert_eq!(
        seats,
        vec![domicile_protocol::AgentSeat {
            id: format!("agent-{session}"),
            name: "Claude Code".to_string(),
            pointer: Some([1100.0, 100.0]),
            focused: Some(other.clone()),
            holds: vec![other],
            taken: Vec::new(),
            asking: None,
        }]
    );
}

/// The shell takes a window from an agent: the agent's input there is
/// refused until the shell gives it back.
#[test]
fn the_shell_takes_a_window_from_an_agent_and_gives_it_back() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    let other = desk.other.1.clone();

    desk.chrome
        .say(&ChromeMessage::TakeOver {
            app_id: other.clone(),
        })
        .expect("the chrome takes the window");
    let seats = told_seats(&mut desk.chrome, |seats| {
        seats.iter().any(|seat| !seat.taken.is_empty())
    });
    assert_eq!(seats[0].taken, vec![other.clone()]);
    assert!(
        seats[0].holds.is_empty(),
        "the agent still holds what was taken: {seats:?}"
    );
    let refused = as_the_agent(&compositor, session, click_at(1100.0, 100.0));
    assert!(
        refused
            .as_deref()
            .is_some_and(|why| why.contains("took over")),
        "the agent clicked in a window the user took: {refused:?}"
    );

    // Seats from before the takeover also have nothing taken.
    desk.chrome.pass_over_heard();
    desk.chrome
        .say(&ChromeMessage::GiveBack {
            app_id: other.clone(),
        })
        .expect("the chrome gives the window back");
    told_seats(&mut desk.chrome, |seats| {
        seats.iter().all(|seat| seat.taken.is_empty())
    });
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
}

/// Asks the user for `window` as agent `session`, as `domicile
/// ask-for-window` does, on a thread of its own: the answer waits on the
/// user. Joining it returns why the user did not hand it over.
fn asking_for(
    compositor: &Compositor,
    session: u32,
    window: &str,
) -> std::thread::JoinHandle<Option<String>> {
    let socket = compositor.socket().to_path_buf();
    let window = window.to_string();
    std::thread::spawn(move || {
        let mut asking = UnixStream::connect(socket).expect("the chrome socket is up");
        let said = serde_json::to_string(&ChromeMessage::AskForWindow {
            agent: session,
            window,
            why: "To fill in the form.".to_string(),
        })
        .unwrap();
        writeln!(asking, "{said}").expect("the compositor reads the ask");
        let mut answer = String::new();
        BufReader::new(asking)
            .read_line(&mut answer)
            .expect("the compositor answers");
        match serde_json::from_str(&answer) {
            Ok(HostMessage::WindowAsked { refused }) => refused,
            _ => panic!("not an answer to an ask: {answer}"),
        }
    })
}

/// The shell's answer to agent `session` asking for `window`, once the shell
/// hears the ask.
fn the_user_answers(chrome: &mut test_chrome::Chrome, session: u32, window: &str, hand_over: bool) {
    let seats = told_seats(chrome, |seats| {
        seats.iter().any(|seat| seat.asking.is_some())
    });
    assert_eq!(
        seats[0].asking,
        Some(domicile_protocol::WindowAsk {
            window: window.to_string(),
            why: "To fill in the form.".to_string(),
        })
    );
    if hand_over {
        // The shell moves the user's keyboard off it first.
        chrome
            .say(&ChromeMessage::FocusChrome)
            .expect("the chrome takes the user's focus");
    }
    chrome
        .say(&ChromeMessage::AnswerAgent {
            seat: format!("agent-{session}"),
            window: window.to_string(),
            hand_over,
        })
        .expect("the chrome answers the ask");
}

/// An agent asks for the window the user is in, by its listed id, and the
/// user hands it over: the agent clicks and types there.
#[test]
fn the_user_hands_an_agent_the_window_it_asked_for() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let other = desk.other.1.clone();
    the_user_focuses(&compositor, &mut desk.chrome, &other, 2);
    assert!(as_the_agent(&compositor, session, click_at(1100.0, 100.0)).is_some());

    let asked = asking_for(&compositor, session, &desk.other_listed);
    the_user_answers(&mut desk.chrome, session, &other, true);

    assert_eq!(asked.join().unwrap(), None);
    told_seats(&mut desk.chrome, |seats| {
        seats.iter().all(|seat| seat.asking.is_none())
    });
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    assert_eq!(as_the_agent(&compositor, session, tap("a")), None);
    assert!(
        desk.other
            .0
            .wait_for_trace(&format!(", {EVDEV_KEY_A}, 1)"), 1),
        "the agent's key never reached the window it was handed; it traced:\n{}",
        desk.other.0.trace()
    );
}

/// The user's pointer passes over a window they handed an agent, which
/// keeps its pointer there, until the user clicks in it.
#[test]
fn the_users_pointer_passes_over_a_window_they_handed_an_agent() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let other = desk.other.1.clone();
    the_user_focuses(&compositor, &mut desk.chrome, &other, 2);
    let asked = asking_for(&compositor, session, &desk.other_listed);
    the_user_answers(&mut desk.chrome, session, &other, true);
    assert_eq!(asked.join().unwrap(), None);

    desk.chrome
        .say(&ChromeMessage::PointerMotion {
            app_id: other.clone(),
            x: 100.0,
            y: 100.0,
            moved: true,
        })
        .expect("the chrome forwards the user's pointer");
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None,
        "the user's pointer passing over took the window back"
    );

    the_user_focuses(&compositor, &mut desk.chrome, &other, 3);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None,
        "the user's focus alone took the window back"
    );
    the_user_presses_in(&mut desk.chrome, &other);
    // The chrome and the agent talk on separate sockets: until the user's
    // click has taken the window back, the agent may still be the one in it.
    compositor.wait_for_log("the user took back a window they handed an agent");
    assert!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)).is_some(),
        "the user's click left the window with the agent"
    );
}

/// The user says not now: the agent is told so, and may not ask for the
/// same window again at once.
#[test]
fn an_agent_the_user_turned_away_may_not_ask_again_at_once() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let users = desk.users.1.clone();

    let asked = asking_for(&compositor, session, &users);
    the_user_answers(&mut desk.chrome, session, &users, false);

    let refused = asked.join().unwrap();
    assert!(
        refused
            .as_deref()
            .is_some_and(|why| why.contains("not now")),
        "the agent was not told the user said no: {refused:?}"
    );
    let again = asking_for(&compositor, session, &users).join().unwrap();
    assert!(
        again
            .as_deref()
            .is_some_and(|why| why.contains("in a minute")),
        "the agent asked again at once: {again:?}"
    );
}

/// Handing over a window the user took from an agent gives it back.
#[test]
fn handing_over_a_window_the_user_took_gives_it_back() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    let other = desk.other.1.clone();
    desk.chrome
        .say(&ChromeMessage::TakeOver {
            app_id: other.clone(),
        })
        .expect("the chrome takes the window");
    told_seats(&mut desk.chrome, |seats| {
        seats.iter().any(|seat| !seat.taken.is_empty())
    });

    let asked = asking_for(&compositor, session, &other);
    the_user_answers(&mut desk.chrome, session, &other, true);

    assert_eq!(asked.join().unwrap(), None);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
}

/// An agent that leaves stops asking.
#[test]
fn an_agent_that_leaves_stops_asking() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let users = desk.users.1.clone();
    let asked = asking_for(&compositor, session, &users);
    told_seats(&mut desk.chrome, |seats| {
        seats.iter().any(|seat| seat.asking.is_some())
    });

    drop(held);

    assert!(asked.join().unwrap().is_some());
    told_seats(&mut desk.chrome, <[_]>::is_empty);
}

/// The user's keyboard taking an app from an agent keeps it theirs after they
/// move on, until they give it back.
#[test]
fn a_window_the_user_took_stays_theirs_after_they_leave_it() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    the_user_focuses(&compositor, &mut desk.chrome, &desk.other.1, 2);
    the_user_keys(&mut desk.chrome, &desk.other.1, EVDEV_KEY_B, true);
    the_user_keys(&mut desk.chrome, &desk.other.1, EVDEV_KEY_B, false);
    the_user_focuses(&compositor, &mut desk.chrome, &desk.users.1, 3);

    let refused = as_the_agent(&compositor, session, click_at(1100.0, 100.0));
    assert!(
        refused
            .as_deref()
            .is_some_and(|why| why.contains("took over")),
        "the agent took back a window the user took: {refused:?}"
    );
}

/// The user working on in a window they took leaves the agent's input
/// elsewhere alone: a click there, while the agent waits on the browser,
/// refuses it nothing.
#[test]
fn the_users_next_click_in_a_window_they_took_stops_no_other_input() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    let other = desk.other.1.clone();
    the_user_presses_in(&mut desk.chrome, &other);
    told_seat(&mut desk.chrome, session, |seat| {
        seat.taken == [other.clone()]
    });

    let socket = compositor.socket().to_path_buf();
    let sent = std::thread::spawn(move || {
        as_the_agent_on(
            &socket,
            session,
            vec![EmulatedInput::PointTo { x: 900.0, y: 900.0 }],
        )
    });
    let asked = desk
        .chrome
        .wait_for(|message| matches!(message, HostMessage::AgentInput { quiet: false, .. }))
        .expect("the browser is asked");
    let HostMessage::AgentInput { serial, .. } = asked else {
        unreachable!("the wait matched on this variant")
    };
    the_user_presses_in(&mut desk.chrome, &other);
    desk.chrome
        .say(&ChromeMessage::AgentInputReached {
            serial,
            window: Some("7".to_string()),
            refused: None,
        })
        .expect("the browser answers");

    assert_eq!(sent.join().expect("the agent's call ends"), None);
}

/// The user focusing another window of the app an agent types in moves the
/// agent's keyboard off it, but takes nothing: once the user moves on, the
/// agent drives its window again.
#[test]
fn the_users_focus_on_another_window_of_the_app_takes_nothing() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows_with(&compositor, &["--dialog"]);
    let other = desk.other.1.clone();
    let dialog = desk
        .chrome
        .wait_for(|message| {
            matches!(message, HostMessage::AppTransientFor { transient_for: Some(of), .. }
                if *of == other)
        })
        .expect("the other app opens its dialog");
    let HostMessage::AppTransientFor { app_id: dialog, .. } = dialog else {
        unreachable!("the wait matched on this variant")
    };
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );

    the_user_focuses(&compositor, &mut desk.chrome, &dialog, 2);
    the_user_focuses(&compositor, &mut desk.chrome, &desk.users.1, 3);

    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
}

/// A window the user took is taken with its popups: the agent's pointer is
/// refused a popup over it.
#[test]
fn a_popup_over_a_taken_window_is_taken_too() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows_with(&compositor, &["--popup"]);
    desk.chrome
        .wait_for(|message| matches!(message, HostMessage::PopupPlaced { .. }))
        .expect("the other app opens its popup");
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 300.0)),
        None
    );

    desk.chrome
        .say(&ChromeMessage::TakeOver {
            app_id: desk.other.1.clone(),
        })
        .expect("the chrome takes the window");
    told_seats(&mut desk.chrome, |seats| {
        seats.iter().any(|seat| !seat.taken.is_empty())
    });

    // The popup is at 10,20 in its window, 120 by 80.
    let refused = as_the_agent(&compositor, session, click_at(1050.0, 60.0));
    assert!(
        refused
            .as_deref()
            .is_some_and(|why| why.contains("took over")),
        "the agent clicked a popup over a window the user took: {refused:?}"
    );
}

/// A window the user took from one agent is theirs: no other agent drives it
/// either.
#[test]
fn a_window_the_user_took_is_refused_every_agent() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_first, first) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, first, click_at(1100.0, 100.0)),
        None
    );
    desk.chrome
        .say(&ChromeMessage::TakeOver {
            app_id: desk.other.1.clone(),
        })
        .expect("the chrome takes the window");
    told_seats(&mut desk.chrome, |seats| {
        seats.iter().any(|seat| !seat.taken.is_empty())
    });

    let (_second, second) = an_agent_let_in(&compositor, &mut desk.chrome);
    let refused = as_the_agent(&compositor, second, click_at(1100.0, 100.0));
    assert!(
        refused
            .as_deref()
            .is_some_and(|why| why.contains("took over")),
        "another agent clicked in a window the user took: {refused:?}"
    );
}

/// A window that closes leaves every agent's seat: the shell stops drawing
/// it as held, or as taken.
#[test]
fn a_closed_window_leaves_the_agents_seats() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let TwoWindows {
        mut chrome,
        users,
        other,
        ..
    } = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    let (closing, closing_id) = other;
    told_seats(&mut chrome, |seats| {
        seats.iter().any(|seat| seat.holds.contains(&closing_id))
    });

    // Seats from before the agent's click also hold nothing.
    chrome.pass_over_heard();
    drop(closing);
    let seats = told_seats(&mut chrome, |seats| {
        !seats.is_empty() && seats.iter().all(|seat| seat.holds.is_empty())
    });
    assert_eq!(seats[0].focused, None);
    drop(users);
}

/// Starts `test-client --title <title>` as `domicile exec --agent
/// <session>` does, under a shell so the window is the started program's
/// child's, and returns why it was refused.
fn the_agent_starts(compositor: &Compositor, session: u32, title: &str) -> Option<String> {
    let client = format!("{} --title {title}", env!("CARGO_BIN_EXE_test-client"));
    the_agent_runs(compositor, session, &client)
}

/// Runs the shell command `line` for the agent, as [`the_agent_starts`] does.
fn the_agent_runs(compositor: &Compositor, session: u32, line: &str) -> Option<String> {
    let mut asking = UnixStream::connect(compositor.socket()).expect("the chrome socket is up");
    let said = serde_json::to_string(&ChromeMessage::Exec {
        command: vec!["sh".to_string(), "-c".to_string(), format!("{line}; true")],
        agent: Some(session),
    })
    .unwrap();
    writeln!(asking, "{said}").expect("the compositor reads the exec");
    let mut answer = String::new();
    BufReader::new(asking)
        .read_line(&mut answer)
        .expect("the compositor answers");
    match serde_json::from_str(&answer) {
        Ok(HostMessage::Executed { refused }) => refused,
        _ => panic!("not an answer to exec: {answer}"),
    }
}

/// A window from a program an agent started is held by the agent from its
/// first frame, before the shell hears of it, so the shell need not give it
/// the user's keyboard: the agent types in it at once, and the user's
/// keyboard stays where it was.
#[test]
fn a_window_an_agent_starts_is_held_by_it_from_the_start() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);

    assert_eq!(the_agent_starts(&compositor, session, "started"), None);
    let known = [desk.users.1.clone(), desk.other.1.clone()];
    let first = desk
        .chrome
        .wait_for(|message| match message {
            HostMessage::AppAppeared { title: Some(t), .. } => t == "started",
            HostMessage::Seats { seats } => seats.iter().any(|seat| {
                seat.focused
                    .as_ref()
                    .is_some_and(|focused| !known.contains(focused))
            }),
            _ => false,
        })
        .expect("the started program's window is announced");
    assert!(
        matches!(first, HostMessage::Seats { .. }),
        "the shell heard of the agent's window before it was held: {first:?}"
    );

    assert_eq!(as_the_agent(&compositor, session, tap("a")), None);
}

/// An app that was already running, such as an Emacs daemon, opens the window
/// an agent's program asked it for: the agent's, though the user types in
/// another window of that app. Its next window is the user's.
#[test]
fn a_running_app_opens_an_agents_programs_window_held_by_the_agent() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let appeared = |chrome: &mut test_chrome::Chrome| {
        let heard = chrome
            .wait_for(|message| matches!(message, HostMessage::AppAppeared { .. }))
            .expect("the app's window is announced");
        match heard {
            HostMessage::AppAppeared { app_id, .. } => app_id,
            _ => unreachable!("the wait matched on this variant"),
        }
    };
    let mut app = Raw::connected(&compositor);
    let _first = app.drawn_window((100, 100));
    app.roundtrip();
    let users = appeared(&mut chrome);
    chrome
        .say(&ChromeMessage::FocusApp { app_id: users })
        .expect("the chrome can move the keyboard");
    compositor.wait_for_log("keyboard focus -> client");
    let (_held, session) = an_agent_let_in(&compositor, &mut chrome);

    // The app's own socket, which the agent's program asks on. The test client
    // dials the socket it is told is its display, and waits for an answer.
    let directory = tempfile::tempdir().expect("a directory for the app's socket");
    let socket = directory.path().join("app.sock");
    let listening = UnixListener::bind(&socket).expect("the app listens");
    let asks = format!(
        "WAYLAND_DISPLAY={} {}",
        socket.display(),
        env!("CARGO_BIN_EXE_test-client")
    );
    assert_eq!(the_agent_runs(&compositor, session, &asks), None);
    let (_asked, _) = listening.accept().expect("the agent's program asks");

    let _second = app.drawn_window((100, 100));
    app.roundtrip();
    let held = chrome
        .wait_for(|message| match message {
            HostMessage::AppAppeared { .. } => true,
            HostMessage::Seats { seats } => seats.iter().any(|seat| !seat.holds.is_empty()),
            _ => false,
        })
        .expect("the agent's window is announced");
    let HostMessage::Seats { seats } = held else {
        panic!("the shell heard of the agent's window before it was held: {held:?}")
    };
    assert_eq!(seats[0].holds, [appeared(&mut chrome)]);
    // The user types in the app, so its one keyboard stays theirs.
    assert_eq!(seats[0].focused, None);

    let _third = app.drawn_window((100, 100));
    app.roundtrip();
    let next = chrome
        .wait_for(|message| match message {
            HostMessage::AppAppeared { .. } => true,
            HostMessage::Seats { seats } => seats.iter().any(|seat| seat.holds.len() > 1),
            _ => false,
        })
        .expect("the user's window is announced");
    assert!(
        matches!(next, HostMessage::AppAppeared { .. }),
        "the user's next window went to the agent: {next:?}"
    );
}

/// A window an agent started takes its keyboard out of the browser's pages,
/// so its next key goes to that window.
#[test]
fn a_window_an_agent_starts_takes_its_keyboard_from_the_pages() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let refused = as_the_agent_over_pages(
        &compositor,
        &mut desk.chrome,
        session,
        click_at(900.0, 900.0),
        2,
        |_, _| Ok("7".to_string()),
    );
    assert_eq!(refused, None);
    quietly_told(&mut desk.chrome);

    assert_eq!(the_agent_starts(&compositor, session, "started"), None);

    assert_eq!(quietly_told(&mut desk.chrome), AgentPageInput::Blur);
    assert_eq!(as_the_agent(&compositor, session, tap("a")), None);
}

/// A shell that starts again hears each agent's seat before the windows open
/// then, so it hears an agent's window held as it hears of it, as at the
/// window's first frame.
#[test]
fn a_shell_that_starts_again_hears_an_agents_window_held_before_it_hears_of_it() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    assert_eq!(the_agent_starts(&compositor, session, "started"), None);
    told_seat(&mut desk.chrome, session, |seat| seat.focused.is_some());

    let mut again = compositor.chrome();
    let first = again
        .wait_for(|message| {
            matches!(
                message,
                HostMessage::AppAppeared { title: Some(t), .. } if t == "started"
            ) || matches!(message, HostMessage::Seats { seats } if !seats.is_empty())
        })
        .expect("the shell that started again hears of the agent's window");
    assert!(
        matches!(first, HostMessage::Seats { .. }),
        "the shell heard of the agent's window before it was held: {first:?}"
    );
}

/// Agent session `session`'s seat as the shell was last told it, once
/// `until` holds for it.
fn told_seat(
    chrome: &mut test_chrome::Chrome,
    session: u32,
    until: impl Fn(&domicile_protocol::AgentSeat) -> bool,
) -> domicile_protocol::AgentSeat {
    let id = format!("agent-{session}");
    told_seats(chrome, |seats| {
        seats.iter().any(|seat| seat.id == id && until(seat))
    })
    .into_iter()
    .find(|seat| seat.id == id)
    .expect("the wait matched on this seat")
}

/// Off every native window the agent's pointer is over the shell's page: the
/// browser takes its clicks and keys there, and the window it says they
/// reached is held by the agent's seat.
#[test]
fn an_agent_clicks_and_types_in_a_browser_window_at_a_desk_position() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);

    let mut asked = Vec::new();
    let refused = as_the_agent_over_pages(
        &compositor,
        &mut desk.chrome,
        session,
        click_at(900.0, 900.0),
        2,
        |input, _| {
            asked.push(input.clone());
            Ok("7".to_string())
        },
    );
    assert_eq!(refused, None);
    assert_eq!(
        asked,
        vec![
            AgentPageInput::Pointer { x: 900.0, y: 900.0 },
            AgentPageInput::Button {
                button: BTN_LEFT,
                pressed: true
            },
        ]
    );
    assert_eq!(
        quietly_told(&mut desk.chrome),
        AgentPageInput::Button {
            button: BTN_LEFT,
            pressed: false
        }
    );
    let seat = told_seat(&mut desk.chrome, session, |seat| {
        seat.focused.as_deref() == Some("7")
    });
    assert_eq!(seat.pointer, Some([900.0, 900.0]));
    assert_eq!(seat.holds, vec!["7".to_string()]);

    let mut asked = Vec::new();
    let refused = as_the_agent_over_pages(
        &compositor,
        &mut desk.chrome,
        session,
        tap("a"),
        1,
        |input, _| {
            asked.push(input.clone());
            Ok("7".to_string())
        },
    );
    assert_eq!(refused, None);
    assert_eq!(
        asked,
        vec![AgentPageInput::Key {
            keycode: EVDEV_KEY_A,
            pressed: true
        }]
    );
    assert_eq!(
        quietly_told(&mut desk.chrome),
        AgentPageInput::Key {
            keycode: EVDEV_KEY_A,
            pressed: false
        }
    );
    // The user's windows heard none of it.
    assert!(
        !desk.users.0.trace().contains(&format!(", {BTN_LEFT}, 1)")),
        "the user's window was clicked:\n{}",
        desk.users.0.trace()
    );
}

/// Moving from a browser window onto a native window tells the browser the
/// pointer left its pages, and clicking there takes the agent's keyboard out
/// of them.
#[test]
fn an_agents_pointer_leaves_the_pages_for_a_native_window() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let refused = as_the_agent_over_pages(
        &compositor,
        &mut desk.chrome,
        session,
        click_at(900.0, 900.0),
        2,
        |_, _| Ok("7".to_string()),
    );
    assert_eq!(refused, None);
    quietly_told(&mut desk.chrome);

    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );

    assert_eq!(quietly_told(&mut desk.chrome), AgentPageInput::Leave);
    assert_eq!(quietly_told(&mut desk.chrome), AgentPageInput::Blur);
    let other = desk.other.1.clone();
    let seat = told_seat(&mut desk.chrome, session, |seat| {
        seat.focused.as_deref() == Some(other.as_str())
    });
    // The browser window it clicked in first stays held: it used it.
    assert_eq!(seat.holds, vec![other, "7".to_string()]);
}

/// The person wins in a browser window too: the browser says their keyboard
/// went to the window the agent types in, which is then theirs. The agent is
/// refused it, and the browser is told never to let it in, until it is given
/// back.
#[test]
fn the_user_takes_a_browser_window_from_an_agent() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let refused = as_the_agent_over_pages(
        &compositor,
        &mut desk.chrome,
        session,
        click_at(900.0, 900.0),
        2,
        |_, _| Ok("7".to_string()),
    );
    assert_eq!(refused, None);
    quietly_told(&mut desk.chrome);

    desk.chrome
        .say(&ChromeMessage::PersonInAgentsWindow {
            seat: format!("agent-{session}"),
            window: "7".to_string(),
            keyboard: true,
        })
        .expect("the browser says the user is in the window");

    assert_eq!(quietly_told(&mut desk.chrome), AgentPageInput::Leave);
    assert_eq!(quietly_told(&mut desk.chrome), AgentPageInput::Blur);
    let seat = told_seat(&mut desk.chrome, session, |seat| !seat.taken.is_empty());
    assert_eq!(seat.taken, vec!["7".to_string()]);
    assert!(seat.holds.is_empty(), "the agent still holds it: {seat:?}");
    let refused = as_the_agent(
        &compositor,
        session,
        vec![EmulatedInput::Focus {
            window: "7".to_string(),
        }],
    );
    assert!(
        refused
            .as_deref()
            .is_some_and(|why| why.contains("took over")),
        "the agent focused a window the user took: {refused:?}"
    );
    let mut barred = Vec::new();
    as_the_agent_over_pages(
        &compositor,
        &mut desk.chrome,
        session,
        vec![EmulatedInput::PointTo { x: 800.0, y: 800.0 }],
        1,
        |_, told| {
            barred = told.to_vec();
            Ok("8".to_string())
        },
    );
    assert_eq!(barred, vec!["7".to_string()]);
    // It is the user's from every agent, not only the one they took it from.
    let (_also_held, another) = an_agent_let_in(&compositor, &mut desk.chrome);
    as_the_agent_over_pages(
        &compositor,
        &mut desk.chrome,
        another,
        vec![EmulatedInput::PointTo { x: 700.0, y: 700.0 }],
        1,
        |_, told| {
            barred = told.to_vec();
            Ok("9".to_string())
        },
    );
    assert!(barred.contains(&"7".to_string()), "{barred:?}");
}

/// The user's press or key in a browser window the agent only used, its
/// pointer and keyboard gone elsewhere, takes it as any real use does: no
/// longer held, but taken, so the shell offers to give it back, and the
/// agent can't act on it even by ref until then.
#[test]
fn the_user_takes_a_browser_window_an_agent_only_used() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let refused = as_the_agent_over_pages(
        &compositor,
        &mut desk.chrome,
        session,
        click_at(900.0, 900.0),
        2,
        |_, _| Ok("7".to_string()),
    );
    assert_eq!(refused, None);
    quietly_told(&mut desk.chrome);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    assert_eq!(quietly_told(&mut desk.chrome), AgentPageInput::Leave);
    assert_eq!(quietly_told(&mut desk.chrome), AgentPageInput::Blur);
    let other = desk.other.1.clone();
    told_seat(&mut desk.chrome, session, |seat| {
        seat.holds == [other.clone(), "7".to_string()]
    });

    desk.chrome
        .say(&ChromeMessage::PersonInAgentsWindow {
            seat: format!("agent-{session}"),
            window: "7".to_string(),
            keyboard: true,
        })
        .expect("the browser says the user is in the window");

    let seat = told_seat(&mut desk.chrome, session, |seat| {
        seat.holds == [other.clone()]
    });
    assert_eq!(seat.taken, vec!["7".to_string()]);
    assert_eq!(seat.focused.as_deref(), Some(other.as_str()));
    let refused = hold(&compositor, session, "7");
    assert!(
        refused
            .as_deref()
            .is_some_and(|why| why.contains("wait until they give it back")),
        "the agent held a window the user took: {refused:?}"
    );
}

/// An agent can focus a browser window by its id, as it does a native one;
/// the browser says whether it has it.
#[test]
fn an_agent_focuses_a_browser_window() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let focus = |window: &str| {
        vec![EmulatedInput::Focus {
            window: window.to_string(),
        }]
    };

    let refused = as_the_agent_over_pages(
        &compositor,
        &mut desk.chrome,
        session,
        focus("nine"),
        1,
        |_, _| Err("no browser window is nine".to_string()),
    );
    assert_eq!(refused.as_deref(), Some("no browser window is nine"));

    let refused = as_the_agent_over_pages(
        &compositor,
        &mut desk.chrome,
        session,
        focus("7"),
        1,
        |input, _| match input {
            AgentPageInput::Focus { window } => Ok(window.clone()),
            other => Err(format!("asked {other:?}")),
        },
    );
    assert_eq!(refused, None);
    told_seat(&mut desk.chrome, session, |seat| {
        seat.focused.as_deref() == Some("7")
    });
}

/// An agent that leaves lets go of everything in the browser's pages too.
#[test]
fn an_agent_that_leaves_is_gone_from_the_pages() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let refused = as_the_agent_over_pages(
        &compositor,
        &mut desk.chrome,
        session,
        vec![EmulatedInput::PointTo { x: 900.0, y: 900.0 }],
        1,
        |_, _| Ok("7".to_string()),
    );
    assert_eq!(refused, None);

    drop(held);

    assert_eq!(quietly_told(&mut desk.chrome), AgentPageInput::Gone);
}

/// An agent that only drove pages by DevTools has no seat, and leaving still
/// tells the browser: the clipboard its pages copied to goes with it.
#[test]
fn an_agent_with_no_seat_that_leaves_is_gone_from_the_pages() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (held, session) = an_agent_let_in(&compositor, &mut desk.chrome);

    drop(held);

    let told = desk
        .chrome
        .wait_for(|message| matches!(message, HostMessage::AgentInput { quiet: true, .. }))
        .expect("the browser is told");
    let HostMessage::AgentInput {
        seat,
        input,
        barred,
        ..
    } = told
    else {
        unreachable!("the wait matched on this variant")
    };
    assert_eq!(
        (seat, input, barred),
        (format!("agent-{session}"), AgentPageInput::Gone, Vec::new())
    );
}

/// The shell takes a browser window from an agent as it does a native one.
#[test]
fn the_shell_takes_a_browser_window_from_an_agent() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let refused = as_the_agent_over_pages(
        &compositor,
        &mut desk.chrome,
        session,
        click_at(900.0, 900.0),
        2,
        |_, _| Ok("7".to_string()),
    );
    assert_eq!(refused, None);
    quietly_told(&mut desk.chrome);

    desk.chrome
        .say(&ChromeMessage::TakeOver {
            app_id: "7".to_string(),
        })
        .expect("the chrome takes the window");

    assert_eq!(quietly_told(&mut desk.chrome), AgentPageInput::Leave);
    assert_eq!(quietly_told(&mut desk.chrome), AgentPageInput::Blur);
    let seat = told_seat(&mut desk.chrome, session, |seat| !seat.taken.is_empty());
    assert_eq!(seat.taken, vec!["7".to_string()]);
    assert!(seat.holds.is_empty(), "the agent still holds it: {seat:?}");
}

/// Holds `window` as agent `session`, as `domicile hold-window --agent` does
/// before the agent acts on it by ref, and returns why it was refused.
fn hold(compositor: &Compositor, session: u32, window: &str) -> Option<String> {
    as_the_agent(
        compositor,
        session,
        vec![EmulatedInput::Hold {
            window: window.to_string(),
        }],
    )
}

/// A window an agent acts on by ref is held by its seat, so the shell marks
/// it, though neither its keyboard nor its pointer is there: even one the
/// user is in, where they can't go.
#[test]
fn a_window_an_agent_acts_on_by_ref_is_held_by_its_seat() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let users = desk.users.1.clone();

    assert_eq!(hold(&compositor, session, &users), None);

    let seat = told_seat(&mut desk.chrome, session, |seat| {
        seat.holds.contains(&users)
    });
    assert_eq!(seat.focused, None);
    assert_eq!(seat.pointer, None);
}

/// A window an agent acts on by ref may be named by the id `list-windows`
/// gives it, as its MCP tools name windows.
#[test]
fn an_agent_holds_a_window_by_its_listed_id() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let other = desk.other.1.clone();

    assert_eq!(hold(&compositor, session, &desk.other_listed.clone()), None);

    told_seat(&mut desk.chrome, session, |seat| {
        seat.holds == [other.clone()]
    });
}

/// An agent holds every window it used, not only the one its keyboard is in
/// now, until it leaves: moving on from one leaves it marked.
#[test]
fn an_agent_holds_every_window_it_used_until_it_leaves() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let (users, other) = (desk.users.1.clone(), desk.other.1.clone());

    assert_eq!(hold(&compositor, session, &users), None);
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );

    let seat = told_seat(&mut desk.chrome, session, |seat| {
        seat.holds.contains(&other)
    });
    assert_eq!(seat.focused.as_deref(), Some(other.as_str()));
    assert!(
        seat.holds.contains(&users),
        "the window the agent used first was let go when it moved on: {seat:?}"
    );

    drop(held);
    told_seats(&mut desk.chrome, <[_]>::is_empty);
}

/// A window an agent scrolled in stays held after its pointer leaves it.
#[test]
fn an_agent_holds_a_window_it_scrolled_in() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let other = desk.other.1.clone();

    assert_eq!(
        as_the_agent(
            &compositor,
            session,
            vec![
                EmulatedInput::PointTo {
                    x: 1100.0,
                    y: 100.0
                },
                EmulatedInput::Scroll { dx: 0.0, dy: 40.0 },
            ]
        ),
        None
    );
    let refused = as_the_agent_over_pages(
        &compositor,
        &mut desk.chrome,
        session,
        vec![EmulatedInput::PointTo { x: 900.0, y: 900.0 }],
        1,
        |_, _| Err(THE_SHELL.to_string()),
    );
    assert_eq!(refused.as_deref(), Some(THE_SHELL));

    told_seat(&mut desk.chrome, session, |seat| {
        seat.pointer == Some([900.0, 900.0]) && seat.holds == [other.clone()]
    });
}

/// Holding a window that isn't there is refused, saying so.
#[test]
fn an_agent_is_refused_a_window_that_is_not_there() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);

    let refused = hold(&compositor, session, "nine");
    assert!(
        refused
            .as_deref()
            .is_some_and(|why| why.contains("there is no window nine")),
        "the agent held a window that isn't there: {refused:?}"
    );
}

/// Only an agent's own seat holds a window: input with no agent is refused.
#[test]
fn input_with_no_agent_holds_nothing() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let desk = two_windows(&compositor);
    let mut asking = UnixStream::connect(compositor.socket()).expect("the chrome socket is up");
    let said = serde_json::to_string(&ChromeMessage::Emulate {
        input: vec![EmulatedInput::Hold {
            window: desk.other.1.clone(),
        }],
        agent: None,
    })
    .unwrap();
    writeln!(asking, "{said}").expect("the compositor reads the input");
    let mut answer = String::new();
    BufReader::new(asking)
        .read_line(&mut answer)
        .expect("the compositor answers");
    let refused = match serde_json::from_str(&answer) {
        Ok(HostMessage::Emulated { refused }) => refused,
        _ => panic!("not an answer to emulated input: {answer}"),
    };
    assert!(
        refused
            .as_deref()
            .is_some_and(|why| why.contains("only an agent's own seat")),
        "input with no agent held a window: {refused:?}"
    );
}

/// The shell takes a window an agent used only by ref: it is shown taken,
/// not held, until the shell gives it back, when it is the agent's again.
#[test]
fn the_shell_takes_a_window_an_agent_used_by_ref_and_gives_it_back() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let other = desk.other.1.clone();
    assert_eq!(hold(&compositor, session, &other), None);
    told_seat(&mut desk.chrome, session, |seat| {
        seat.holds == [other.clone()]
    });

    desk.chrome
        .say(&ChromeMessage::TakeOver {
            app_id: other.clone(),
        })
        .expect("the chrome takes the window");
    let seat = told_seat(&mut desk.chrome, session, |seat| !seat.taken.is_empty());
    assert_eq!(seat.taken, std::slice::from_ref(&other));
    assert!(
        seat.holds.is_empty(),
        "a taken window is still held: {seat:?}"
    );

    desk.chrome
        .say(&ChromeMessage::GiveBack {
            app_id: other.clone(),
        })
        .expect("the chrome gives the window back");
    told_seat(&mut desk.chrome, session, |seat| {
        seat.taken.is_empty() && seat.holds == [other.clone()]
    });
}

/// A window one agent used by ref is the next agent's once that one acts on
/// it: a window is in one seat's `holds` at most.
#[test]
fn a_window_is_held_by_the_last_agent_to_act_on_it() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_first_held, first) = an_agent_let_in(&compositor, &mut desk.chrome);
    let (_second_held, second) = an_agent_let_in(&compositor, &mut desk.chrome);
    let users = desk.users.1.clone();

    assert_eq!(hold(&compositor, first, &users), None);
    told_seat(&mut desk.chrome, first, |seat| {
        seat.holds == [users.clone()]
    });
    assert_eq!(hold(&compositor, second, &users), None);

    let seats = told_seats(&mut desk.chrome, |seats| {
        seats
            .iter()
            .any(|seat| seat.id == format!("agent-{second}") && seat.holds == [users.clone()])
    });
    let holding: Vec<&str> = seats
        .iter()
        .filter(|seat| seat.holds.contains(&users))
        .map(|seat| seat.id.as_str())
        .collect();
    assert_eq!(holding, [format!("agent-{second}")]);
}

/// A window an agent only used by ref is marked, but its seat doesn't drive
/// it: a shell command on it is refused, as on any it doesn't hold.
#[test]
fn a_window_an_agent_used_by_ref_takes_no_shell_command() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let users = desk.users.1.clone();
    assert_eq!(hold(&compositor, session, &users), None);
    told_seat(&mut desk.chrome, session, |seat| {
        seat.holds == [users.clone()]
    });

    let sent = shell_command_as_the_agent(&compositor, session, Some(&users), &["kill"]);

    let SystemReply::Failed { error } = sent.join().expect("the agent's call ends") else {
        panic!("the agent's command on a window it only used by ref was sent");
    };
    assert!(
        error.message.contains("your seat doesn't hold window"),
        "{}",
        error.message
    );
}

/// The user keying in a window an agent only used by ref takes it: no
/// longer marked, but taken, so the shell offers to give it back.
#[test]
fn the_user_keying_in_a_window_an_agent_used_by_ref_takes_it() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let other = desk.other.1.clone();
    assert_eq!(hold(&compositor, session, &other), None);
    told_seat(&mut desk.chrome, session, |seat| {
        seat.holds == [other.clone()]
    });
    the_user_focuses(&compositor, &mut desk.chrome, &other, 2);
    // Focus passing over it, as Alt-Tab's does, leaves it marked: the shell
    // is told so with the next change.
    let users = desk.users.1.clone();
    assert_eq!(hold(&compositor, session, &users), None);
    let seat = told_seat(&mut desk.chrome, session, |seat| {
        seat.holds.contains(&users)
    });
    assert!(seat.holds.contains(&other), "{seat:?}");

    the_user_keys(&mut desk.chrome, &other, EVDEV_KEY_B, true);

    let seat = told_seat(&mut desk.chrome, session, |seat| {
        seat.holds == [users.clone()]
    });
    assert_eq!(seat.taken, std::slice::from_ref(&other));
}

/// The user typing in the window their keyboard is already in, which an
/// agent acted on by ref meanwhile, takes it.
#[test]
fn the_user_typing_where_an_agent_acted_by_ref_takes_it() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let users = desk.users.1.clone();
    assert_eq!(hold(&compositor, session, &users), None);
    told_seat(&mut desk.chrome, session, |seat| {
        seat.holds == [users.clone()]
    });

    the_user_keys(&mut desk.chrome, &users, EVDEV_KEY_B, true);

    let seat = told_seat(&mut desk.chrome, session, |seat| seat.holds.is_empty());
    assert_eq!(seat.taken, std::slice::from_ref(&users));
}

/// The user's pointer taking a window from an agent's takes its drive
/// rights there, though the windows the seat holds stay as they were: the
/// agent's shell command on it is refused.
#[test]
fn the_users_pointer_takes_drive_rights_though_the_holds_stay() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let third = compositor.client_with("third", &[]);
    let appeared = desk
        .chrome
        .wait_for(|message| {
            matches!(message, HostMessage::AppAppeared { title: Some(t), .. } if t == "third")
        })
        .expect("the third window is announced");
    let HostMessage::AppAppeared {
        app_id: third_id, ..
    } = appeared
    else {
        unreachable!("the wait matched on this variant")
    };
    desk.chrome
        .say(&ChromeMessage::SetAppBounds {
            app_id: third_id.clone(),
            position: [1000.0, 700.0],
            size: [800.0, 300.0],
        })
        .expect("the chrome places the window");
    let (_held, session) = an_agent_let_in(&compositor, &mut desk.chrome);
    let other = desk.other.1.clone();
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 100.0)),
        None
    );
    assert_eq!(
        as_the_agent(&compositor, session, click_at(1100.0, 800.0)),
        None
    );
    assert_eq!(
        as_the_agent(
            &compositor,
            session,
            vec![EmulatedInput::PointTo {
                x: 1100.0,
                y: 100.0
            }]
        ),
        None
    );
    told_seat(&mut desk.chrome, session, |seat| {
        seat.focused.as_deref() == Some(third_id.as_str()) && seat.pointer == Some([1100.0, 100.0])
    });

    desk.chrome
        .say(&ChromeMessage::PointerMotion {
            app_id: other.clone(),
            x: 100.0,
            y: 100.0,
            moved: true,
        })
        .expect("the chrome forwards the user's pointer");
    compositor.wait_for_log("the user's pointer took an app from an agent's");

    let sent = shell_command_as_the_agent(&compositor, session, Some(&other), &["kill"]);
    let SystemReply::Failed { error } = sent.join().expect("the agent's call ends") else {
        panic!("the agent's command on the window the user's pointer took was sent");
    };
    assert!(
        error.message.contains("your seat doesn't hold window"),
        "{}",
        error.message
    );
    drop(third);
}

/// A window one agent used by ref and another's keyboard went into is the
/// second's alone.
#[test]
fn a_window_an_agent_types_in_is_held_by_no_other_seat() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut desk = two_windows(&compositor);
    let (_first_held, first) = an_agent_let_in(&compositor, &mut desk.chrome);
    let (_second_held, second) = an_agent_let_in(&compositor, &mut desk.chrome);
    let other = desk.other.1.clone();
    assert_eq!(hold(&compositor, first, &other), None);
    told_seat(&mut desk.chrome, first, |seat| {
        seat.holds == [other.clone()]
    });

    assert_eq!(
        as_the_agent(&compositor, second, click_at(1100.0, 100.0)),
        None
    );

    let seats = told_seats(&mut desk.chrome, |seats| {
        seats
            .iter()
            .any(|seat| seat.focused.as_deref() == Some(other.as_str()))
    });
    let holding: Vec<&str> = seats
        .iter()
        .filter(|seat| seat.holds.contains(&other))
        .map(|seat| seat.id.as_str())
        .collect();
    assert_eq!(holding, [format!("agent-{second}")]);
}

#[test]
fn a_script_stops_when_the_config_turns_debugging_off() {
    let compositor = Compositor::started_with(r#"{ "agents": { "debugging": true } }"#);
    let mut chrome = compositor.chrome();
    let (held, _) = let_in(&compositor, &mut chrome, true, |_| AgentReach::Desk);

    compositor.reconfigure(r#"{ "agents": { "debugging": false } }"#);

    let mut said = String::new();
    BufReader::new(held)
        .read_line(&mut said)
        .expect("the script hears it was stopped");
    assert!(said.contains("system_end"), "{said}");
}

#[test]
fn a_script_is_refused_without_debugging_in_the_config() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let _chrome = compositor.chrome();
    let mut asking = UnixStream::connect(compositor.socket()).expect("the chrome socket is up");
    let asked = serde_json::to_string(&ChromeMessage::SystemRequest {
        id: 1,
        request: SystemRequest::Agent {
            agent: "Playwright".to_string(),
            sign_in: None,
            debugging: true,
        },
    })
    .unwrap();
    writeln!(asking, "{asked}").expect("the compositor reads the ask");

    let mut said = String::new();
    BufReader::new(asking)
        .read_line(&mut said)
        .expect("the script hears why");
    assert!(said.contains("agents.debugging is off"), "{said}");
}

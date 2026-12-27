//! Wire shapes for the shell's system access: files, processes and watches.
//!
//! Pinned as JSON because the SDK hard-codes them. See
//! `docs/SHELL-SYSTEM-ACCESS.md`.

use std::collections::BTreeMap;

use domicile_protocol::{
    named_window, AppName, Bus, ChromeMessage, Delta, DirEntry, FileType, FilledPassword,
    FilledUsername, FoundIcon, HostMessage, InhibitorAction, InstalledApp, KeymapChoice,
    ListedKeymap, Opener, PointerButton, PointerInput, PreviewedWindow, RecordMicrophone,
    RecordedSource, ResizeEdges, Scale, ScriptedRecording, ShellBinding, ShellCommandHelp,
    ShotRect, Signal, Stream, SystemEnd, SystemError, SystemErrorKind, SystemEvent, SystemReply,
    SystemRequest, TerminalSize, UnlockRefusal, WindowRequest, WindowState,
};

fn chrome(json: &str) -> ChromeMessage {
    serde_json::from_str(json).expect("a chrome message")
}

fn host(message: &HostMessage) -> String {
    serde_json::to_string(message).expect("it serializes")
}

#[test]
fn file_calls_name_a_path() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":1,"request":{"call":"read_file","path":"/sys/x"}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 1,
            request: SystemRequest::ReadFile {
                path: "/sys/x".into(),
                offset: 0,
                length: None,
            },
        }
    );
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":1,"request":{"call":"read_file","path":"a","offset":10,"length":4}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 1,
            request: SystemRequest::ReadFile {
                path: "a".into(),
                offset: 10,
                length: Some(4),
            },
        }
    );
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":2,"request":{"call":"write_file","path":"a","data":"aGk=","atomic":true}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 2,
            request: SystemRequest::WriteFile {
                path: "a".into(),
                data: "aGk=".into(),
                atomic: true,
            },
        }
    );
    assert_eq!(
        chrome(r#"{"type":"system_request","id":3,"request":{"call":"read_dir","path":"/"}}"#),
        ChromeMessage::SystemRequest {
            id: 3,
            request: SystemRequest::ReadDir { path: "/".into() },
        }
    );
    assert_eq!(
        chrome(r#"{"type":"system_request","id":4,"request":{"call":"stat","path":"/"}}"#),
        ChromeMessage::SystemRequest {
            id: 4,
            request: SystemRequest::Stat { path: "/".into() },
        }
    );
    assert_eq!(
        chrome(r#"{"type":"system_request","id":5,"request":{"call":"create_dir","path":"new"}}"#),
        ChromeMessage::SystemRequest {
            id: 5,
            request: SystemRequest::CreateDir { path: "new".into() },
        }
    );
}

/// An editor that opens text, as the desk lists it.
fn editor() -> InstalledApp {
    InstalledApp {
        id: "editor.desktop".into(),
        name: "Editor".into(),
        generic_name: Some("Text Editor".into()),
        keywords: vec!["text".into()],
        comment: None,
        icon: Some("editor".into()),
        preview: None,
        window_class: None,
        mime_types: vec!["text/plain".into()],
        terminal: false,
        no_display: false,
        command: vec!["editor".into()],
        origin: None,
    }
}

const EDITOR: &str = r#"{"id":"editor.desktop","name":"Editor","generic_name":"Text Editor","keywords":["text"],"icon":"editor","mime_types":["text/plain"],"terminal":false,"no_display":false,"command":["editor"]}"#;

#[test]
fn the_desk_lists_its_applications_and_what_opens_a_file() {
    assert_eq!(
        chrome(r#"{"type":"system_request","id":1,"request":{"call":"apps"}}"#),
        ChromeMessage::SystemRequest {
            id: 1,
            request: SystemRequest::Apps,
        }
    );
    assert_eq!(
        chrome(r#"{"type":"system_request","id":2,"request":{"call":"openers","path":"a.txt"}}"#),
        ChromeMessage::SystemRequest {
            id: 2,
            request: SystemRequest::Openers {
                path: "a.txt".into()
            },
        }
    );
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":3,"request":{"call":"default_apps","content_type":"text/plain"}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 3,
            request: SystemRequest::DefaultApps {
                content_type: "text/plain".into()
            },
        }
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 1,
            reply: SystemReply::Apps {
                apps: vec![editor()]
            },
        }),
        format!(r#"{{"type":"system_reply","id":1,"reply":{{"kind":"apps","apps":[{EDITOR}]}}}}"#)
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 2,
            reply: SystemReply::Openers {
                content_type: "text/plain".into(),
                openers: vec![Opener {
                    app: editor(),
                    command: vec!["editor".into(), "/home/me/a.txt".into()],
                }],
            },
        }),
        format!(
            r#"{{"type":"system_reply","id":2,"reply":{{"kind":"openers","content_type":"text/plain","openers":[{{"app":{EDITOR},"command":["editor","/home/me/a.txt"]}}]}}}}"#
        )
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 3,
            reply: SystemReply::DefaultApps {
                ids: vec!["editor.desktop".into()]
            },
        }),
        r#"{"type":"system_reply","id":3,"reply":{"kind":"default_apps","ids":["editor.desktop"]}}"#
    );
}

#[test]
fn the_desk_names_and_draws_applications_and_names_its_terminal() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":1,"request":{"call":"app_names","ids":["org.gnome.Nautilus"]}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 1,
            request: SystemRequest::AppNames {
                ids: vec!["org.gnome.Nautilus".into()]
            },
        }
    );
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":2,"request":{"call":"icons","names":["files"],"contexts":["apps"],"size":48,"theme":"Papirus"}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 2,
            request: SystemRequest::Icons {
                names: vec!["files".into()],
                contexts: vec!["apps".into()],
                size: 48,
                theme: Some("Papirus".into()),
            },
        }
    );
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":3,"request":{"call":"icons","names":[],"contexts":[],"size":16}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 3,
            request: SystemRequest::Icons {
                names: vec![],
                contexts: vec![],
                size: 16,
                theme: None,
            },
        }
    );
    assert_eq!(
        chrome(r#"{"type":"system_request","id":4,"request":{"call":"desk_terminal"}}"#),
        ChromeMessage::SystemRequest {
            id: 4,
            request: SystemRequest::DeskTerminal,
        }
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 1,
            reply: SystemReply::AppNames {
                apps: vec![AppName {
                    id: "org.gnome.Nautilus".into(),
                    name: "Files".into(),
                    icon: "org.gnome.Nautilus".into(),
                }],
            },
        }),
        r#"{"type":"system_reply","id":1,"reply":{"kind":"app_names","apps":[{"id":"org.gnome.Nautilus","name":"Files","icon":"org.gnome.Nautilus"}]}}"#
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 2,
            reply: SystemReply::Icons {
                icons: vec![FoundIcon {
                    name: "files".into(),
                    url: "data:image/png;base64,eA==".into(),
                    symbolic: false,
                }],
            },
        }),
        r#"{"type":"system_reply","id":2,"reply":{"kind":"icons","icons":[{"name":"files","url":"data:image/png;base64,eA==","symbolic":false}]}}"#
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 4,
            reply: SystemReply::DeskTerminal {
                argv: Some(vec!["kitty".into()]),
            },
        }),
        r#"{"type":"system_reply","id":4,"reply":{"kind":"desk_terminal","argv":["kitty"]}}"#
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 4,
            reply: SystemReply::DeskTerminal { argv: None },
        }),
        r#"{"type":"system_reply","id":4,"reply":{"kind":"desk_terminal"}}"#
    );
}

#[test]
fn a_watch_is_started_and_stopped_by_its_id() {
    assert_eq!(
        chrome(r#"{"type":"system_request","id":5,"request":{"call":"watch","path":"/tmp"}}"#),
        ChromeMessage::SystemRequest {
            id: 5,
            request: SystemRequest::Watch {
                path: "/tmp".into()
            },
        }
    );
    assert_eq!(
        chrome(r#"{"type":"system_request","id":5,"request":{"call":"unwatch"}}"#),
        ChromeMessage::SystemRequest {
            id: 5,
            request: SystemRequest::Unwatch,
        }
    );
}

#[test]
fn a_device_watch_names_its_subsystems_and_hears_each_change() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":5,"request":{"call":"watch_devices","subsystems":["net","sound"]}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 5,
            request: SystemRequest::WatchDevices {
                subsystems: vec!["net".into(), "sound".into()],
            },
        }
    );
    assert_eq!(
        host(&HostMessage::SystemEvent {
            id: 5,
            event: SystemEvent::DeviceChanged {
                subsystem: "sound".into()
            },
        }),
        r#"{"type":"system_event","id":5,"event":{"kind":"device_changed","subsystem":"sound"}}"#
    );
    assert_eq!(
        host(&HostMessage::SystemEvent {
            id: 5,
            event: SystemEvent::Missed,
        }),
        r#"{"type":"system_event","id":5,"event":{"kind":"missed"}}"#
    );
}

#[test]
fn a_process_is_an_argv_and_is_driven_by_its_id() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":6,"request":{"call":"spawn","argv":["pactl","subscribe"],"cwd":"/tmp","env":{"LANG":"C"},"stdin":true}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 6,
            request: SystemRequest::Spawn {
                argv: vec!["pactl".into(), "subscribe".into()],
                cwd: Some("/tmp".into()),
                env: BTreeMap::from([("LANG".into(), "C".into())]),
                stdin: true,
                terminal: None,
            },
        }
    );
    assert_eq!(
        chrome(r#"{"type":"system_request","id":6,"request":{"call":"stdin","data":"aGk="}}"#),
        ChromeMessage::SystemRequest {
            id: 6,
            request: SystemRequest::Stdin {
                data: "aGk=".into()
            },
        }
    );
    assert_eq!(
        chrome(r#"{"type":"system_request","id":6,"request":{"call":"close_stdin"}}"#),
        ChromeMessage::SystemRequest {
            id: 6,
            request: SystemRequest::CloseStdin,
        }
    );
    assert_eq!(
        chrome(r#"{"type":"system_request","id":6,"request":{"call":"kill","signal":"term"}}"#),
        ChromeMessage::SystemRequest {
            id: 6,
            request: SystemRequest::Kill {
                signal: Signal::Term
            },
        }
    );
}

/// `cwd` and `env` may be left out; the process then runs in the home with the
/// compositor's environment.
#[test]
fn a_spawn_needs_only_its_argv() {
    assert_eq!(
        chrome(r#"{"type":"system_request","id":7,"request":{"call":"spawn","argv":["true"]}}"#),
        ChromeMessage::SystemRequest {
            id: 7,
            request: SystemRequest::Spawn {
                argv: vec!["true".into()],
                cwd: None,
                env: BTreeMap::new(),
                stdin: false,
                terminal: None,
            },
        }
    );
}

#[test]
fn a_process_on_a_terminal_names_its_size_and_is_resized_by_its_id() {
    let size = TerminalSize { cols: 80, rows: 24 };
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":8,"request":{"call":"spawn","argv":["sh"],"env":{},"terminal":{"cols":80,"rows":24}}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 8,
            request: SystemRequest::Spawn {
                argv: vec!["sh".into()],
                cwd: None,
                env: BTreeMap::new(),
                stdin: false,
                terminal: Some(size),
            },
        }
    );
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":8,"request":{"call":"resize_terminal","size":{"cols":80,"rows":24}}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 8,
            request: SystemRequest::ResizeTerminal { size },
        }
    );
}

#[test]
fn replies_carry_the_requests_id() {
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 1,
            reply: SystemReply::Read {
                data: "aGk=".into()
            },
        }),
        r#"{"type":"system_reply","id":1,"reply":{"kind":"read","data":"aGk="}}"#
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 2,
            reply: SystemReply::Written,
        }),
        r#"{"type":"system_reply","id":2,"reply":{"kind":"written"}}"#
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 5,
            reply: SystemReply::Created,
        }),
        r#"{"type":"system_reply","id":5,"reply":{"kind":"created"}}"#
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 3,
            reply: SystemReply::Entries {
                entries: vec![DirEntry {
                    name: "BAT0".into(),
                    file_type: FileType::Symlink,
                }],
            },
        }),
        r#"{"type":"system_reply","id":3,"reply":{"kind":"entries","entries":[{"name":"BAT0","file_type":"symlink"}]}}"#
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 4,
            reply: SystemReply::Stat {
                file_type: FileType::Directory,
                size: 4096,
                modified_ms: Some(1_700_000_000_000),
                real_path: Some("/home/me".into()),
            },
        }),
        r#"{"type":"system_reply","id":4,"reply":{"kind":"stat","file_type":"directory","size":4096,"modified_ms":1700000000000,"real_path":"/home/me"}}"#
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 6,
            reply: SystemReply::Started,
        }),
        r#"{"type":"system_reply","id":6,"reply":{"kind":"started"}}"#
    );
}

#[test]
fn a_failure_says_what_kind_it_was() {
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 1,
            reply: SystemReply::Failed {
                error: SystemError {
                    kind: SystemErrorKind::NotFound,
                    message: "No such file or directory (os error 2)".into(),
                },
            },
        }),
        r#"{"type":"system_reply","id":1,"reply":{"kind":"failed","error":{"kind":"not_found","message":"No such file or directory (os error 2)"}}}"#
    );
}

#[test]
fn a_stream_sends_events_then_one_end() {
    assert_eq!(
        host(&HostMessage::SystemEvent {
            id: 6,
            event: SystemEvent::Output {
                stream: Stream::Stdout,
                data: "aGk=".into(),
            },
        }),
        r#"{"type":"system_event","id":6,"event":{"kind":"output","stream":"stdout","data":"aGk="}}"#
    );
    assert_eq!(
        host(&HostMessage::SystemEvent {
            id: 5,
            event: SystemEvent::Changed {
                path: "/tmp/a".into()
            },
        }),
        r#"{"type":"system_event","id":5,"event":{"kind":"changed","path":"/tmp/a"}}"#
    );
    assert_eq!(
        host(&HostMessage::SystemEnd {
            id: 6,
            end: SystemEnd::Exited {
                code: None,
                signal: Some(15),
            },
        }),
        r#"{"type":"system_end","id":6,"end":{"kind":"exited","code":null,"signal":15}}"#
    );
    assert_eq!(
        host(&HostMessage::SystemEnd {
            id: 5,
            end: SystemEnd::Stopped,
        }),
        r#"{"type":"system_end","id":5,"end":{"kind":"stopped"}}"#
    );
    assert_eq!(
        host(&HostMessage::SystemEnd {
            id: 5,
            end: SystemEnd::Failed {
                error: SystemError {
                    kind: SystemErrorKind::Other,
                    message: "the watch broke".into(),
                },
            },
        }),
        r#"{"type":"system_end","id":5,"end":{"kind":"failed","error":{"kind":"other","message":"the watch broke"}}}"#
    );
}

/// D-Bus bodies cross as JSON text, read against the D-Bus signature beside
/// them, so this crate stays serde-only.
#[test]
fn a_d_bus_call_names_its_method_and_carries_a_typed_body() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":8,"request":{"call":"dbus_call","bus":"system","destination":"org.freedesktop.UPower","path":"/org/freedesktop/UPower/devices/DisplayDevice","interface":"org.freedesktop.DBus.Properties","member":"GetAll","signature":"s","body":"[\"org.freedesktop.UPower.Device\"]"}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 8,
            request: SystemRequest::DbusCall {
                bus: Bus::System,
                destination: "org.freedesktop.UPower".into(),
                path: "/org/freedesktop/UPower/devices/DisplayDevice".into(),
                interface: "org.freedesktop.DBus.Properties".into(),
                member: "GetAll".into(),
                signature: "s".into(),
                body: r#"["org.freedesktop.UPower.Device"]"#.into(),
            },
        }
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 8,
            reply: SystemReply::Returned {
                signature: "a{sv}".into(),
                body: "[{}]".into(),
            },
        }),
        r#"{"type":"system_reply","id":8,"reply":{"kind":"returned","signature":"a{sv}","body":"[{}]"}}"#
    );
}

/// A match names any of the four fields a signal is routed by; the rest are
/// left open.
#[test]
fn a_d_bus_match_streams_the_signals_it_names() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":9,"request":{"call":"dbus_match","bus":"session","interface":"org.freedesktop.DBus.Properties","member":"PropertiesChanged"}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 9,
            request: SystemRequest::DbusMatch {
                bus: Bus::Session,
                sender: None,
                path: None,
                interface: Some("org.freedesktop.DBus.Properties".into()),
                member: Some("PropertiesChanged".into()),
            },
        }
    );
    assert_eq!(
        host(&HostMessage::SystemEvent {
            id: 9,
            event: SystemEvent::Signal {
                sender: ":1.4".into(),
                path: "/org/mpris/MediaPlayer2".into(),
                interface: "org.freedesktop.DBus.Properties".into(),
                member: "PropertiesChanged".into(),
                signature: "sa{sv}as".into(),
                body: r#"["org.mpris.MediaPlayer2.Player",{},[]]"#.into(),
            },
        }),
        r#"{"type":"system_event","id":9,"event":{"kind":"signal","sender":":1.4","path":"/org/mpris/MediaPlayer2","interface":"org.freedesktop.DBus.Properties","member":"PropertiesChanged","signature":"sa{sv}as","body":"[\"org.mpris.MediaPlayer2.Player\",{},[]]"}}"#
    );
}

/// A picker previews a window it cannot see on the frozen desk: a client's
/// window by host app id, or a browser window by the engine's id.
#[test]
fn a_window_preview_is_answered_with_its_frame() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":12,"request":{"call":"preview_window","window":{"type":"app","id":"app-3"}}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 12,
            request: SystemRequest::PreviewWindow {
                window: PreviewedWindow::App { id: "app-3".into() },
            },
        }
    );
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":13,"request":{"call":"preview_window","window":{"type":"browser","id":"7"}}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 13,
            request: SystemRequest::PreviewWindow {
                window: PreviewedWindow::Browser { id: "7".into() },
            },
        }
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 12,
            reply: SystemReply::Preview {
                frame: "data:image/png;base64,AA==".into(),
            },
        }),
        r#"{"type":"system_reply","id":12,"reply":{"kind":"preview","frame":"data:image/png;base64,AA=="}}"#
    );
}

/// The shell finds an app's login fields, then fills them with what the
/// password manager gave it.
#[test]
fn a_login_form_is_found_then_filled() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":14,"request":{"call":"login_form","app_id":"app-3"}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 14,
            request: SystemRequest::LoginForm {
                app_id: "app-3".into()
            },
        }
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 14,
            reply: SystemReply::LoginForm {
                username: None,
                password: Some(":1.7/pass".into()),
            },
        }),
        r#"{"type":"system_reply","id":14,"reply":{"kind":"login_form","password":":1.7/pass"}}"#
    );
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":15,"request":{"call":"fill_login","app_id":"app-3","username":{"field":":1.7/user","value":"alex"},"password":{"field":":1.7/pass","value":"s3cret"}}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 15,
            request: SystemRequest::FillLogin {
                app_id: "app-3".into(),
                username: Some(FilledUsername {
                    field: ":1.7/user".into(),
                    value: "alex".into(),
                }),
                password: Some(FilledPassword {
                    field: ":1.7/pass".into(),
                    value: "s3cret".into(),
                }),
            },
        }
    );
}

/// A request logged for debugging must not hold the password.
#[test]
fn a_filled_password_is_never_printed() {
    let filled = SystemRequest::FillLogin {
        app_id: "app-3".into(),
        username: None,
        password: Some(FilledPassword {
            field: ":1.7/pass".into(),
            value: "s3cret".into(),
        }),
    };
    assert!(!format!("{filled:?}").contains("s3cret"));
}

/// Without a file the shell's dialog picks the area; with one the whole desk
/// is written there. Either way the reply names the PNG.
#[test]
fn a_screenshot_is_answered_with_where_it_was_saved() {
    assert_eq!(
        chrome(r#"{"type":"system_request","id":10,"request":{"call":"screenshot"}}"#),
        ChromeMessage::SystemRequest {
            id: 10,
            request: SystemRequest::Screenshot { file: None },
        }
    );
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":11,"request":{"call":"screenshot","file":"/tmp/shot.png"}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 11,
            request: SystemRequest::Screenshot {
                file: Some("/tmp/shot.png".into())
            },
        }
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 10,
            reply: SystemReply::Saved {
                path: "/home/me/Pictures/Screenshots/a.png".into(),
            },
        }),
        r#"{"type":"system_reply","id":10,"reply":{"kind":"saved","path":"/home/me/Pictures/Screenshots/a.png"}}"#
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 10,
            reply: SystemReply::Copied,
        }),
        r#"{"type":"system_reply","id":10,"reply":{"kind":"copied"}}"#
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 10,
            reply: SystemReply::Failed {
                error: SystemError {
                    kind: SystemErrorKind::Canceled,
                    message: "the dialog was dismissed".into(),
                },
            },
        }),
        r#"{"type":"system_reply","id":10,"reply":{"kind":"failed","error":{"kind":"canceled","message":"the dialog was dismissed"}}}"#
    );
}

/// The browser ends a call whose compositor exited in these words. See
/// "A compositor restart" in docs/architecture/ENGINE-FORK.md.
#[test]
fn a_call_whose_compositor_exited_ends_with_compositor_gone() {
    assert_eq!(
        host(&HostMessage::SystemEnd {
            id: 3,
            end: SystemEnd::Failed {
                error: SystemError {
                    kind: SystemErrorKind::CompositorGone,
                    message: "the compositor exited".into(),
                },
            },
        }),
        r#"{"type":"system_end","id":3,"end":{"kind":"failed","error":{"kind":"compositor_gone","message":"the compositor exited"}}}"#
    );
}

/// `domicile send-shell` sends a command to every page listening for one.
#[test]
fn a_shell_command_goes_to_each_page_that_listens_for_one() {
    assert_eq!(
        chrome(r#"{"type":"system_request","id":12,"request":{"call":"shell_commands"}}"#),
        ChromeMessage::SystemRequest {
            id: 12,
            request: SystemRequest::ShellCommands {
                commands: Vec::new(),
                bindings: Vec::new(),
                completes: false,
            },
        }
    );
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":12,"request":{"call":"shell_commands","commands":[{"usage":"lock","description":"Lock the desktop."}]}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 12,
            request: SystemRequest::ShellCommands {
                commands: vec![ShellCommandHelp {
                    usage: "lock".into(),
                    description: "Lock the desktop.".into(),
                    window: false,
                    agent: false,
                }],
                bindings: Vec::new(),
                completes: false,
            },
        }
    );
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":13,"request":{"call":"answer_shell_command","sent":4,"refused":"no command `x`"}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 13,
            request: SystemRequest::AnswerShellCommand {
                sent: 4,
                refused: Some("no command `x`".into()),
                output: None,
            },
        }
    );
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":1,"request":{"call":"send_shell","command":["focus","right"]}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 1,
            request: SystemRequest::SendShell {
                command: vec!["focus".into(), "right".into()],
                agent: None,
            },
        }
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 1,
            reply: SystemReply::Sent { output: None },
        }),
        r#"{"type":"system_reply","id":1,"reply":{"kind":"sent"}}"#
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 1,
            reply: SystemReply::Sent {
                output: Some("[]".into())
            },
        }),
        r#"{"type":"system_reply","id":1,"reply":{"kind":"sent","output":"[]"}}"#
    );
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":12,"request":{"call":"shell_commands","bindings":[{"mode":"default","chord":"Meta+l","action":"send-shell lock"}]}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 12,
            request: SystemRequest::ShellCommands {
                commands: Vec::new(),
                bindings: vec![ShellBinding {
                    mode: "default".into(),
                    chord: "Meta+l".into(),
                    action: "send-shell lock".into(),
                }],
                completes: false,
            },
        }
    );
    assert_eq!(
        host(&HostMessage::SystemEvent {
            id: 12,
            event: SystemEvent::ShellCommand {
                command: vec!["focus".into(), "right".into()],
                sent: 4,
                window: None,
                agent: None,
            },
        }),
        r#"{"type":"system_event","id":12,"event":{"kind":"shell_command","command":["focus","right"],"sent":4}}"#
    );
}

/// A shell says which of its commands act on a window; `send-shell` names the
/// window among a command's words, and the page hears it named as the shell
/// knows it.
#[test]
fn a_shell_command_can_act_on_a_window_it_names() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":12,"request":{"call":"shell_commands","commands":[{"usage":"kill","description":"Close the window.","window":true}]}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 12,
            request: SystemRequest::ShellCommands {
                commands: vec![ShellCommandHelp {
                    usage: "kill".into(),
                    description: "Close the window.".into(),
                    window: true,
                    agent: false,
                }],
                bindings: Vec::new(),
                completes: false,
            },
        }
    );
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":1,"request":{"call":"send_shell","command":["move","--window","Xy7pQ2mN","right"],"agent":4}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 1,
            request: SystemRequest::SendShell {
                command: ["move", "--window", "Xy7pQ2mN", "right"]
                    .map(String::from)
                    .to_vec(),
                agent: Some(4),
            },
        }
    );
    assert_eq!(
        host(&HostMessage::SystemEvent {
            id: 12,
            event: SystemEvent::ShellCommand {
                command: vec!["kill".into()],
                sent: 5,
                window: Some("app-3".into()),
                agent: None,
            },
        }),
        r#"{"type":"system_event","id":12,"event":{"kind":"shell_command","command":["kill"],"sent":5,"window":"app-3"}}"#
    );
}

/// A shell says which of its commands an agent runs on its own desk; the page
/// hears which agent's seat sent a command, as `DomicileSeat.id` names it.
#[test]
fn a_shell_command_names_the_agent_that_sent_it() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":12,"request":{"call":"shell_commands","commands":[{"usage":"workspace <name>","description":"Go to a workspace.","agent":true}]}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 12,
            request: SystemRequest::ShellCommands {
                commands: vec![ShellCommandHelp {
                    usage: "workspace <name>".into(),
                    description: "Go to a workspace.".into(),
                    window: false,
                    agent: true,
                }],
                bindings: Vec::new(),
                completes: false,
            },
        }
    );
    assert_eq!(
        host(&HostMessage::SystemEvent {
            id: 12,
            event: SystemEvent::ShellCommand {
                command: vec!["workspace".into(), "7".into()],
                sent: 6,
                window: None,
                agent: Some("agent-4".into()),
            },
        }),
        r#"{"type":"system_event","id":12,"event":{"kind":"shell_command","command":["workspace","7"],"sent":6,"agent":"agent-4"}}"#
    );
}

fn words(said: &[&str]) -> Vec<String> {
    said.iter().map(|word| word.to_string()).collect()
}

/// `--window <id>` can be anywhere among a command's words, once.
#[test]
fn a_commands_words_name_its_window_anywhere() {
    assert_eq!(
        named_window(&words(&["move", "--window", "w1", "right"])),
        Ok((Some("w1".to_string()), words(&["move", "right"])))
    );
    assert_eq!(
        named_window(&words(&["kill", "--window", "w1"])),
        Ok((Some("w1".to_string()), words(&["kill"])))
    );
    assert_eq!(
        named_window(&words(&["focus", "left"])),
        Ok((None, words(&["focus", "left"])))
    );
    assert_eq!(
        named_window(&words(&["kill", "--window"])),
        Err("--window takes a window's id from `domicile list-windows`".to_string())
    );
    assert_eq!(
        named_window(&words(&["kill", "--window", "w1", "--window", "w2"])),
        Err("--window names one window".to_string())
    );
}

/// A command that acts on a window shows `--window` after its first word.
#[test]
fn a_command_on_a_window_shows_it_takes_one() {
    let help = |usage: &str, window| ShellCommandHelp {
        usage: usage.into(),
        description: String::new(),
        window,
        agent: false,
    };
    assert_eq!(
        help("move left|right", true).shown_usage(),
        "move [--window <id>] left|right"
    );
    assert_eq!(help("kill", true).shown_usage(), "kill [--window <id>]");
    assert_eq!(
        help("workspace <name>", false).shown_usage(),
        "workspace <name>"
    );
}

/// A page that completes commands hears the words typed so far, and answers
/// with the words that can come next as a JSON list.
#[test]
fn a_page_that_completes_commands_hears_the_words_typed() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":1,"request":{"call":"complete_shell","command":["workspace"]}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 1,
            request: SystemRequest::CompleteShell {
                command: vec!["workspace".into()],
            },
        }
    );
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":12,"request":{"call":"shell_commands","completes":true}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 12,
            request: SystemRequest::ShellCommands {
                commands: Vec::new(),
                bindings: Vec::new(),
                completes: true,
            },
        }
    );
    assert_eq!(
        host(&HostMessage::SystemEvent {
            id: 12,
            event: SystemEvent::CompleteShellCommand {
                command: vec!["workspace".into()],
                sent: 6,
            },
        }),
        r#"{"type":"system_event","id":12,"event":{"kind":"complete_shell_command","command":["workspace"],"sent":6}}"#
    );
}

/// A page hears when nobody has been at the desktop for a time it chose, and
/// when somebody is again. See `docs/IDLE.md`.
#[test]
fn a_page_hears_the_desktop_go_idle_after_a_time_it_chose() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":13,"request":{"call":"idle_after","seconds":120}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 13,
            request: SystemRequest::IdleAfter { seconds: 120 },
        }
    );
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":14,"request":{"call":"idle_before_blanking","seconds":30}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 14,
            request: SystemRequest::IdleBeforeBlanking { seconds: 30 },
        }
    );
    assert_eq!(
        host(&HostMessage::SystemEvent {
            id: 13,
            event: SystemEvent::Idle { idle: true },
        }),
        r#"{"type":"system_event","id":13,"event":{"kind":"idle","idle":true}}"#
    );
}

/// A lock screen hears why each passphrase did not open the desktop.
#[test]
fn a_refused_unlock_goes_to_each_page_that_listens_for_one() {
    assert_eq!(
        chrome(r#"{"type":"system_request","id":13,"request":{"call":"unlock_refusals"}}"#),
        ChromeMessage::SystemRequest {
            id: 13,
            request: SystemRequest::UnlockRefusals,
        }
    );
    for (refusal, wire) in [
        (UnlockRefusal::WrongPassphrase, "wrong_passphrase"),
        (UnlockRefusal::Unverifiable, "unverifiable"),
        (UnlockRefusal::TooSoon, "too_soon"),
    ] {
        assert_eq!(
            host(&HostMessage::SystemEvent {
                id: 13,
                event: SystemEvent::UnlockRefused {
                    refusal,
                    failures: 3,
                    retry_in_ms: 5000,
                },
            }),
            format!(
                r#"{{"type":"system_event","id":13,"event":{{"kind":"unlock_refused","refusal":"{wire}","failures":3,"retry_in_ms":5000}}}}"#
            )
        );
    }
}
/// The shell sets a window's `xdg_toplevel` states and hears what its client
/// asks for.
#[test]
fn a_link_goes_to_the_page_that_claims_its_scheme() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":3,"request":{"call":"claim_links","schemes":["mailto"]}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 3,
            request: SystemRequest::ClaimLinks {
                schemes: vec!["mailto".into()],
            },
        }
    );
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":4,"request":{"call":"open_link","url":"mailto:a@example.com"}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 4,
            request: SystemRequest::OpenLink {
                url: "mailto:a@example.com".into(),
                app_id: None,
            },
        }
    );
    assert_eq!(
        host(&HostMessage::SystemEvent {
            id: 3,
            event: SystemEvent::Link {
                url: "mailto:a@example.com".into(),
                app_id: Some("org.gnome.Evince".into()),
            },
        }),
        r#"{"type":"system_event","id":3,"event":{"kind":"link","url":"mailto:a@example.com","app_id":"org.gnome.Evince"}}"#
    );
}

#[test]
fn the_shell_sets_window_states_and_hears_what_clients_ask_for() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":3,"request":{"call":"set_window_states","app_id":"app-1","states":["tiled_left","tiled_right","tiled_top","tiled_bottom","maximized","fullscreen","resizing"]}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 3,
            request: SystemRequest::SetWindowStates {
                app_id: "app-1".into(),
                states: vec![
                    WindowState::TiledLeft,
                    WindowState::TiledRight,
                    WindowState::TiledTop,
                    WindowState::TiledBottom,
                    WindowState::Maximized,
                    WindowState::Fullscreen,
                    WindowState::Resizing,
                ],
            },
        }
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 3,
            reply: SystemReply::Set,
        }),
        r#"{"type":"system_reply","id":3,"reply":{"kind":"set"}}"#
    );
    assert_eq!(
        chrome(r#"{"type":"system_request","id":4,"request":{"call":"window_requests"}}"#),
        ChromeMessage::SystemRequest {
            id: 4,
            request: SystemRequest::WindowRequests,
        }
    );
    for (request, json) in [
        (WindowRequest::Maximize, r#"{"kind":"maximize"}"#),
        (WindowRequest::Unmaximize, r#"{"kind":"unmaximize"}"#),
        (
            WindowRequest::Fullscreen { display: None },
            r#"{"kind":"fullscreen","display":null}"#,
        ),
        (
            WindowRequest::Fullscreen {
                display: Some("left".into()),
            },
            r#"{"kind":"fullscreen","display":"left"}"#,
        ),
        (WindowRequest::Unfullscreen, r#"{"kind":"unfullscreen"}"#),
        (WindowRequest::Minimize, r#"{"kind":"minimize"}"#),
        (WindowRequest::Move, r#"{"kind":"move"}"#),
        (
            WindowRequest::Resize {
                edges: ResizeEdges::BottomRight,
            },
            r#"{"kind":"resize","edges":"bottom_right"}"#,
        ),
    ] {
        assert_eq!(
            host(&HostMessage::SystemEvent {
                id: 4,
                event: SystemEvent::WindowRequest {
                    app_id: "app-1".into(),
                    request,
                },
            }),
            format!(
                r#"{{"type":"system_event","id":4,"event":{{"kind":"window_request","app_id":"app-1","request":{json}}}}}"#
            )
        );
    }
}

/// The shell adds a monitor with no connector to cast the desk to a TV.
#[test]
fn the_shell_adds_a_virtual_monitor() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":5,"request":{"call":"virtual_monitor","name":"Living Room TV","width":1920,"height":1080,"refresh_mhz":60000}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 5,
            request: SystemRequest::VirtualMonitor {
                name: "Living Room TV".into(),
                width: 1920,
                height: 1080,
                refresh_mhz: 60_000,
                // Left out, so one device pixel a logical one.
                scale: Scale::ONE,
            },
        }
    );
    assert_eq!(
        host(&HostMessage::SystemReply {
            id: 5,
            reply: SystemReply::VirtualMonitor {
                output: "virtual-1".into(),
            },
        }),
        r#"{"type":"system_reply","id":5,"reply":{"kind":"virtual_monitor","output":"virtual-1"}}"#
    );
}

/// The shell resizes a virtual monitor it added, under the id that added it.
#[test]
fn the_shell_borrows_the_pointer_and_moves_it() {
    assert_eq!(
        chrome(r#"{"type":"system_request","id":6,"request":{"call":"screen_pointer"}}"#),
        ChromeMessage::SystemRequest {
            id: 6,
            request: SystemRequest::ScreenPointer,
        }
    );
    let delta = |d: f64| Delta::try_from(d).unwrap();
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":6,"request":{"call":"screen_pointer_input","input":[{"kind":"move","dx":2.5,"dy":-1},{"kind":"button","button":"left","pressed":true},{"kind":"scroll","dx":0,"dy":40}]}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 6,
            request: SystemRequest::ScreenPointerInput {
                input: vec![
                    PointerInput::Move {
                        dx: delta(2.5),
                        dy: delta(-1.0),
                    },
                    PointerInput::Button {
                        button: PointerButton::Left,
                        pressed: true,
                    },
                    PointerInput::Scroll {
                        dx: delta(0.0),
                        dy: delta(40.0),
                    },
                ],
            },
        }
    );
}

#[test]
fn a_distance_is_finite() {
    assert!(Delta::try_from(f64::NAN).is_err());
    assert!(Delta::try_from(f64::INFINITY).is_err());
    assert_eq!(Delta::try_from(-3.5).map(Delta::get), Ok(-3.5));
}

#[test]
fn the_shell_resizes_a_virtual_monitor() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":5,"request":{"call":"resize_virtual_monitor","width":1280,"height":720,"refresh_mhz":30000}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 5,
            request: SystemRequest::ResizeVirtualMonitor {
                width: 1280,
                height: 720,
                refresh_mhz: 30_000,
                scale: Scale::ONE,
            },
        }
    );
}

/// A virtual monitor stands in for a window on another desktop, which can be
/// at any density, such as Windows at 150%.
#[test]
fn a_virtual_monitor_takes_a_fractional_scale() {
    let at = |scale: f64| Scale::try_from(scale).expect("a scale");
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":5,"request":{"call":"virtual_monitor","name":"Pane","width":806,"height":539,"refresh_mhz":60000,"scale":1.25}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 5,
            request: SystemRequest::VirtualMonitor {
                name: "Pane".into(),
                width: 806,
                height: 539,
                refresh_mhz: 60_000,
                scale: at(1.25),
            },
        }
    );
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":5,"request":{"call":"resize_virtual_monitor","width":1280,"height":720,"refresh_mhz":60000,"scale":1.5}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 5,
            request: SystemRequest::ResizeVirtualMonitor {
                width: 1280,
                height: 720,
                refresh_mhz: 60_000,
                scale: at(1.5),
            },
        }
    );
}

/// A scale no monitor can have is no request at all.
#[test]
fn a_virtual_monitor_refuses_a_scale_no_monitor_has() {
    for scale in [0.0, -1.5, 0.009, 101.0, 1e30, f64::INFINITY, f64::NAN] {
        assert!(Scale::try_from(scale).is_err(), "{scale}");
    }
    let resize = |scale: &str| {
        serde_json::from_str::<ChromeMessage>(&format!(
            r#"{{"type":"system_request","id":5,"request":{{"call":"resize_virtual_monitor","width":1280,"height":720,"refresh_mhz":60000,"scale":{scale}}}}}"#
        ))
    };
    assert!(resize("0").is_err());
    assert!(resize("-2").is_err());
    assert!(resize("2").is_ok());
}

/// The shell hears what holds the desktop awake.
#[test]
fn the_shell_hears_what_holds_the_desktop_awake() {
    assert_eq!(
        chrome(r#"{"type":"system_request","id":5,"request":{"call":"idle_holds"}}"#),
        ChromeMessage::SystemRequest {
            id: 5,
            request: SystemRequest::IdleHolds,
        }
    );
    assert_eq!(
        host(&HostMessage::SystemEvent {
            id: 5,
            event: SystemEvent::IdleHolds {
                holders: vec!["mpv".into(), "slack".into()],
            },
        }),
        r#"{"type":"system_event","id":5,"event":{"kind":"idle_holds","holders":["mpv","slack"]}}"#
    );
}

/// The shell hears whether the screens sleep on demand.
#[test]
fn the_shell_hears_whether_the_displays_sleep() {
    assert_eq!(
        chrome(r#"{"type":"system_request","id":5,"request":{"call":"displays_asleep"}}"#),
        ChromeMessage::SystemRequest {
            id: 5,
            request: SystemRequest::DisplaysAsleep,
        }
    );
    assert_eq!(
        host(&HostMessage::SystemEvent {
            id: 5,
            event: SystemEvent::DisplaysAsleep { asleep: true },
        }),
        r#"{"type":"system_event","id":5,"event":{"kind":"displays_asleep","asleep":true}}"#
    );
}

/// The shell hears the keymaps the desktop switches between, and switches it.
#[test]
fn the_shell_hears_the_keymaps_and_switches_between_them() {
    assert_eq!(
        chrome(r#"{"type":"system_request","id":5,"request":{"call":"keymaps"}}"#),
        ChromeMessage::SystemRequest {
            id: 5,
            request: SystemRequest::Keymaps,
        }
    );
    assert_eq!(
        host(&HostMessage::SystemEvent {
            id: 5,
            event: SystemEvent::Keymaps {
                keymaps: vec![
                    ListedKeymap {
                        name: "dvp".into(),
                        description: Some("English (programmer Dvorak)".into()),
                    },
                    ListedKeymap {
                        name: "odd".into(),
                        description: None,
                    },
                ],
                active: "odd".into(),
            },
        }),
        r#"{"type":"system_event","id":5,"event":{"kind":"keymaps","keymaps":[{"name":"dvp","description":"English (programmer Dvorak)"},{"name":"odd"}],"active":"odd"}}"#
    );
    for (json, keymap) in [
        (r#"{"kind":"next"}"#, KeymapChoice::Next),
        (
            r#"{"kind":"named","name":"us"}"#,
            KeymapChoice::Named { name: "us".into() },
        ),
    ] {
        assert_eq!(
            chrome(&format!(
                r#"{{"type":"system_request","id":6,"request":{{"call":"select_keymap","keymap":{json}}}}}"#
            )),
            ChromeMessage::SystemRequest {
                id: 6,
                request: SystemRequest::SelectKeymap { keymap },
            }
        );
    }
}

/// The shell switches the keyboard window's shortcuts inhibitor, as sway's
/// `seat shortcuts_inhibitor` does.
#[test]
fn the_shell_switches_the_shortcuts_inhibitor() {
    for (wire, action) in [
        ("activate", InhibitorAction::Activate),
        ("deactivate", InhibitorAction::Deactivate),
        ("toggle", InhibitorAction::Toggle),
    ] {
        assert_eq!(
            chrome(&format!(
                r#"{{"type":"system_request","id":6,"request":{{"call":"shortcuts_inhibitor","action":"{wire}"}}}}"#
            )),
            ChromeMessage::SystemRequest {
                id: 6,
                request: SystemRequest::ShortcutsInhibitor { action },
            }
        );
    }
}

/// `domicile screen-record` asks for a recording. The shell's picker chooses
/// what to record, and the reply names the file once the user stops it.
#[test]
fn a_screen_recording_is_answered_with_where_it_was_saved() {
    assert_eq!(
        chrome(r#"{"type":"system_request","id":12,"request":{"call":"screen_record"}}"#),
        ChromeMessage::SystemRequest {
            id: 12,
            request: SystemRequest::ScreenRecord { scripted: None },
        }
    );
}

/// `domicile screen-record --window kD3m --area 0,0,640x480 --microphone
/// default` names a part of a window and a microphone, as the picker would.
#[test]
fn a_screen_recording_can_name_what_it_records_with_no_picker() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":12,"request":{"call":"screen_record","scripted":{"source":{"type":"window","id":"kD3m","area":{"x":0,"y":0,"width":640,"height":480}},"microphone":{"own_track":false}}}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 12,
            request: SystemRequest::ScreenRecord {
                scripted: Some(ScriptedRecording {
                    source: RecordedSource::Window {
                        id: "kD3m".into(),
                        area: Some(ShotRect {
                            x: 0,
                            y: 0,
                            width: 640,
                            height: 480,
                        }),
                    },
                    silent: false,
                    microphone: Some(RecordMicrophone {
                        node: None,
                        own_track: false,
                    }),
                    seconds: None,
                }),
            },
        }
    );
}

/// `domicile sleep-displays` turns every monitor off, and `wake-displays`
/// lights them again.
#[test]
fn the_displays_sleep_and_wake_on_demand() {
    for (call, request) in [
        (
            "sleep_displays",
            SystemRequest::SleepDisplays { display: None },
        ),
        (
            "wake_displays",
            SystemRequest::WakeDisplays { display: None },
        ),
    ] {
        assert_eq!(
            chrome(&format!(
                r#"{{"type":"system_request","id":5,"request":{{"call":"{call}"}}}}"#
            )),
            ChromeMessage::SystemRequest { id: 5, request }
        );
    }
}

/// `domicile sleep-displays DP-1` turns one monitor off, leaving the others.
#[test]
fn one_display_sleeps_and_wakes_by_name() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":5,"request":{"call":"sleep_displays","display":"DP-1"}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 5,
            request: SystemRequest::SleepDisplays {
                display: Some("DP-1".into())
            },
        }
    );
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":5,"request":{"call":"wake_displays","display":"DP-1"}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 5,
            request: SystemRequest::WakeDisplays {
                display: Some("DP-1".into())
            },
        }
    );
}

/// The shell warms every monitor, as a night light does.
#[test]
fn the_shell_sets_the_color_temperature() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":5,"request":{"call":"set_color_temperature","kelvin":3400}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 5,
            request: SystemRequest::SetColorTemperature {
                kelvin: 3400,
                display: None,
            },
        }
    );
}

/// The shell warms one monitor, leaving the others as they are.
#[test]
fn the_shell_sets_one_displays_color_temperature() {
    assert_eq!(
        chrome(
            r#"{"type":"system_request","id":5,"request":{"call":"set_color_temperature","kelvin":3400,"display":"eDP-2"}}"#
        ),
        ChromeMessage::SystemRequest {
            id: 5,
            request: SystemRequest::SetColorTemperature {
                kelvin: 3400,
                display: Some("eDP-2".into()),
            },
        }
    );
}

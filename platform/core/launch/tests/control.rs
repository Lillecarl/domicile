//! Tests for the control socket protocol.

use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use domicile_config::AdBlocking;
use domicile_control::desk_keys::{DeskKeys, ShellKey};
use domicile_control::engine_flags::{EngineFlag, EngineFlags, FlagChoice};
use domicile_control::extensions::{
    BlockedKeys, ExtensionCommand, ExtensionSettings, InstalledExtension, SiteAccess,
    SiteAccessMode,
};
use domicile_control::history::{BrowsingData, HistoryItem, HistoryQuery, ImportedVisit};
use domicile_control::media_devices::{MediaDevice, MediaDevices, MediaKind};
use domicile_control::shell_origin::ShellOrigin;
use domicile_control::site_data::SiteData;
use domicile_control::site_permissions::{Permission, Setting, SitePermission, SiteSettings};
use domicile_control::site_privacy::{SitePrivacy, SitePrivacyChange, SiteProtection};
use domicile_control::{parse_response, AppReuse, Response, SettingsFiles};
use domicile_host::system::DisplayPower;
use domicile_launch::command::{BrowserWindowLayout, PrivateArea};
use domicile_launch::command_socket::CommandError;
use domicile_launch::control::{
    answer, Desktop, IdleTimes, LoadShell, OpenUrl, Screenshot, SendShell, Shot,
};
use domicile_launch::recent_log::Said;
use domicile_launch::shell_path::{Shell, ShellFiles};
use domicile_log::journal::Priority;
use domicile_protocol::{
    focused_window, AdaptiveSync, ChromeMessage, ConfigKey, ConfigOverride, DeskRect, DeskShot,
    DesktopStatus, DisplayChange, DisplayHdr, DisplayInfo, DisplayTransform, EmulatedInput,
    InputConnection, InputKind, ListedDisplay, ListedInput, ListedView, ListedWindow, LogLevel,
    LogLevels, MonitorInfo, RecordedSource, ScriptedRecording, ShellBinding, ShellCommandHelp,
    Subsystem, Theme, WindowAct, WindowKind,
};

#[test]
fn a_desktop_says_which_shell_it_is_running() {
    // Written out rather than serialized from `Request::WhichShell`, so the
    // test checks the wire format rather than `serde` against itself.
    assert_eq!(
        answered(
            "{\"type\":\"which_shell\"}",
            Path::new("/desktops/mine/shell.js"),
            &|_| panic!("a question is answered where it lands, not dialed on"),
        ),
        Response::Shell {
            module: PathBuf::from("/desktops/mine/shell.js"),
            root: PathBuf::from("/desktops/mine"),
            dev_server: false,
            origins: Vec::new(),
        }
    );
}

#[test]
fn a_desktop_says_when_its_shell_comes_from_a_dev_server() {
    // `domicile dev` loads the shell it replaced again from this answer, so
    // it must say where that shell's files come from.
    assert_eq!(
        reply_to(
            "{\"type\":\"which_shell\"}",
            &Desktop {
                shell: &Shell {
                    files: ShellFiles::DevServer,
                    origins: Vec::new(),
                    module: PathBuf::from("domicile-dev-shell.js"),
                    root: PathBuf::from("/run/dev.sock"),
                },
                ..nothing_dialed()
            },
        ),
        Response::Shell {
            module: PathBuf::from("/run/dev.sock/domicile-dev-shell.js"),
            root: PathBuf::from("/run/dev.sock"),
            dev_server: true,
            origins: Vec::new(),
        }
    );
}

#[test]
fn a_desktop_told_to_load_a_shell_tells_the_engine_and_says_what_it_serves() {
    // The supervisor forwards this to the engine. The dial is injected so no
    // engine is needed.
    let told = Cell::new(None);
    let answered = answered(
        "{\"type\":\"load_shell\",\"root\":\"/desktops/other\",\"module\":\"shell.js\",\
         \"origins\":[\"https://api.example.com\"]}",
        Path::new("/desktops/mine/shell.js"),
        &|shell| {
            told.set(Some(shell.clone()));
            Ok(())
        },
    );

    assert_eq!(
        told.take(),
        Some(Shell {
            root: PathBuf::from("/desktops/other"),
            module: PathBuf::from("shell.js"),
            files: ShellFiles::Directory,
            origins: vec![
                ShellOrigin::try_from("https://api.example.com".to_string()).expect("an origin")
            ],
        })
    );
    // Replies with the new shell, as `which-shell` would.
    assert_eq!(
        answered,
        Response::Shell {
            module: PathBuf::from("/desktops/other/shell.js"),
            root: PathBuf::from("/desktops/other"),
            dev_server: false,
            origins: vec![
                ShellOrigin::try_from("https://api.example.com".to_string()).expect("an origin")
            ],
        }
    );
}

#[test]
fn a_desktop_told_to_load_a_shell_from_a_dev_server_tells_the_engine_so() {
    // `domicile dev` sends this: the root is the dev server's socket.
    let told = Cell::new(None);
    answered(
        "{\"type\":\"load_shell\",\"root\":\"/run/user/1000/domicile-dev.7.sock\",\
         \"module\":\"domicile-dev-shell.js\",\"dev_server\":true}",
        Path::new("/desktops/mine/shell.js"),
        &|shell| {
            told.set(Some(shell.clone()));
            Ok(())
        },
    );

    assert_eq!(
        told.take(),
        Some(Shell {
            root: PathBuf::from("/run/user/1000/domicile-dev.7.sock"),
            module: PathBuf::from("domicile-dev-shell.js"),
            files: ShellFiles::DevServer,
            origins: Vec::new(),
        })
    );
}

#[test]
fn an_engine_that_refused_the_shell_is_quoted_to_whoever_typed_the_command() {
    // Pass the engine's reason through verbatim; the user cannot see the
    // engine's log.
    let Response::Refused { why } = answered(
        "{\"type\":\"load_shell\",\"root\":\"/desktops/other\",\"module\":\"shell.js\"}",
        Path::new("/desktops/mine/shell.js"),
        &|_| {
            Err(CommandError::Refused {
                why: "the module has no Shell export".to_string(),
            })
        },
    ) else {
        panic!("an engine that refused the shell is not a desktop that loaded it");
    };
    assert!(
        why.contains("no Shell export"),
        "the refusal did not carry the engine's own words: {why}"
    );
}

#[test]
fn a_shell_asked_for_while_the_engine_restarts_may_be_asked_for_again() {
    let path = "/run/command.sock".to_string();
    // A frozen or dying engine takes the command and never answers.
    for lost in [
        CommandError::NoEngine { path: path.clone() },
        CommandError::NoAnswer { path },
    ] {
        let answered = answered(
            "{\"type\":\"load_shell\",\"root\":\"/desktops/other\",\"module\":\"shell.js\"}",
            Path::new("/desktops/mine/shell.js"),
            &|_| Err(lost.clone()),
        );
        let Response::EngineStarting { why } = answered else {
            panic!("a missing engine is not a refused shell: {answered:?}");
        };
        assert!(why.contains("/run/command.sock"), "{why}");
    }
}

#[test]
fn a_line_that_is_not_a_request_is_refused_and_quoted_back() {
    // The refusal quotes the line so the client sees what was rejected.
    let Response::Refused { why } =
        answered("{\"type\":\"reboot\"}", Path::new("/shell.js"), &|_| {
            panic!("a line that is not a request reaches no engine")
        })
    else {
        panic!("a request this desktop has never heard of is not a request");
    };
    assert!(
        why.contains("reboot"),
        "the refusal did not quote the line: {why}"
    );
}

#[test]
fn a_desktop_told_to_open_an_address_tells_the_engine() {
    // Forwarded to the engine, like `load_shell`.
    let told = Cell::new(None);
    let answered = answered_opening(
        "{\"type\":\"open_url\",\"url\":\"https://example.com/\"}",
        &|url, profile, agent| {
            told.set(Some((url.to_string(), profile.map(str::to_string))));
            assert_eq!(agent, None);
            Ok(Some("7".to_string()))
        },
    );

    assert_eq!(
        told.take(),
        Some(("https://example.com/".to_string(), None))
    );
    assert_eq!(answered, Response::Opened);
}

#[test]
fn a_desktop_hands_the_engine_the_profile_an_address_opens_in() {
    let told = Cell::new(None);
    answered_opening(
        "{\"type\":\"open_url\",\"url\":\"https://example.com/\",\"profile\":\"work\"}",
        &|_, profile, _| {
            told.set(profile.map(str::to_string));
            Ok(None)
        },
    );

    assert_eq!(told.take(), Some("work".to_string()));
}

#[test]
fn an_address_opened_for_an_agent_puts_its_seats_keyboard_in_the_window() {
    // So the seat holds the window from the start, and the user's focus stays
    // where it was.
    let opened = Cell::new(None);
    let sent = RefCell::new(None);
    let answered = reply_to(
        "{\"type\":\"open_url\",\"url\":\"https://example.com/\",\"agent\":3}",
        &Desktop {
            status: &|| status(false),
            open: &|_, _, agent| {
                opened.set(agent);
                Ok(Some("7".to_string()))
            },
            emulate: &|input, agent| {
                *sent.borrow_mut() = Some((input.to_vec(), agent));
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(answered, Response::Opened);
    assert_eq!(opened.take(), Some(3));
    assert_eq!(
        sent.take(),
        Some((
            vec![EmulatedInput::Focus {
                window: "7".to_string()
            }],
            Some(3)
        ))
    );
}

#[test]
fn an_agent_opens_no_address_while_the_desktop_is_locked() {
    // `nothing_dialed` panics if the engine is told to open it.
    assert_eq!(
        reply_to(
            "{\"type\":\"open_url\",\"url\":\"https://example.com/\",\"agent\":3}",
            &Desktop {
                status: &|| status(true),
                ..nothing_dialed()
            },
        ),
        Response::Refused {
            why: "the desktop is locked".to_string()
        }
    );
}

#[test]
fn an_agents_ask_for_a_window_answers_as_the_user_did() {
    let asked = RefCell::new(None);
    let desktop = Desktop {
        ask_for_window: &|agent, window, why| {
            *asked.borrow_mut() = Some((agent, window.to_string(), why.to_string()));
            Err("the user said not now".to_string())
        },
        ..nothing_dialed()
    };

    let answered = reply_to(
        r#"{"type":"ask_for_window","agent":3,"window":"n2","why":"To fill in the form."}"#,
        &desktop,
    );

    assert_eq!(
        answered,
        Response::Refused {
            why: "the user said not now".to_string()
        }
    );
    assert_eq!(
        asked.take(),
        Some((3, "n2".to_string(), "To fill in the form.".to_string()))
    );
}

#[test]
fn an_agent_whose_engine_names_no_window_is_told_it_opened_unheld() {
    let Response::Refused { why } = reply_to(
        "{\"type\":\"open_url\",\"url\":\"https://example.com/\",\"agent\":3}",
        &Desktop {
            status: &|| status(false),
            open: &|_, _, _| Ok(None),
            ..nothing_dialed()
        },
    ) else {
        panic!("a window no seat holds is not what the agent asked for");
    };
    assert_eq!(
        why,
        "the address opened, but the engine didn't name its window, so your seat can't hold \
         it. Don't open it again"
    );
}

#[test]
fn an_agent_whose_seat_cannot_take_the_window_is_told_it_opened_and_why() {
    let Response::Refused { why } = reply_to(
        "{\"type\":\"open_url\",\"url\":\"https://example.com/\",\"agent\":3}",
        &Desktop {
            status: &|| status(false),
            open: &|_, _, _| Ok(Some("7".to_string())),
            emulate: &|_, _| Err("no agent is in as session 3".to_string()),
            ..nothing_dialed()
        },
    ) else {
        panic!("the seat never took the window");
    };
    assert_eq!(
        why,
        "the address opened in browser window 7, but your seat can't hold it yet: no agent \
         is in as session 3. Don't open it again; act in window 7 once you can"
    );
}

#[test]
fn a_desktop_told_to_run_an_app_tells_the_engine() {
    let told = RefCell::new(None);
    let answered = reply_to(
        "{\"type\":\"run_app\",\"root\":\"/opt/notes\",\"module\":\"notes.js\"}",
        &Desktop {
            run_app: &|root, module, fragment| {
                *told.borrow_mut() = Some((
                    root.to_path_buf(),
                    module.to_path_buf(),
                    fragment.map(str::to_string),
                ));
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(
        told.take(),
        Some((PathBuf::from("/opt/notes"), PathBuf::from("notes.js"), None))
    );
    assert_eq!(answered, Response::Opened);
}

#[test]
fn a_desktop_told_to_run_an_app_at_a_fragment_passes_it_on() {
    let told = RefCell::new(None);
    let answered = reply_to(
        "{\"type\":\"run_app\",\"root\":\"/opt/notes\",\"module\":\"notes.js\",\"fragment\":\"today\"}",
        &Desktop {
            run_app: &|_, _, fragment| {
                *told.borrow_mut() = Some(fragment.map(str::to_string));
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(told.take(), Some(Some("today".to_string())));
    assert_eq!(answered, Response::Opened);
}

#[test]
fn a_desktop_told_to_launch_a_program_has_the_compositor_start_it() {
    // Started as the launcher starts an app, whoever asked: an engine's
    // `xdg-open` has none of an app's environment.
    let told = RefCell::new(None);
    let answered = reply_to(
        "{\"type\":\"launch\",\"command\":[\"slack\",\"slack://T1\"]}",
        &Desktop {
            launch: &|command, agent| {
                *told.borrow_mut() = Some((command.to_vec(), agent));
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(
        told.take(),
        Some((vec!["slack".to_string(), "slack://T1".to_string()], None))
    );
    assert_eq!(answered, Response::Opened);
}

#[test]
fn a_program_launched_for_an_agent_names_its_session_to_the_compositor() {
    let told = RefCell::new(None);
    reply_to(
        "{\"type\":\"launch\",\"command\":[\"kitty\"],\"agent\":3}",
        &Desktop {
            launch: &|_, agent| {
                *told.borrow_mut() = Some(agent);
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(told.take(), Some(Some(3)));
}

#[test]
fn a_desktop_hands_a_link_to_the_shell_that_claims_it() {
    let told = RefCell::new(None);
    let answered = reply_to(
        "{\"type\":\"open_link\",\"url\":\"mailto:a@example.com\"}",
        &Desktop {
            open_link: &|url| {
                *told.borrow_mut() = Some(url.to_string());
                Ok(true)
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(told.take(), Some("mailto:a@example.com".to_string()));
    assert_eq!(answered, Response::Opened);
}

#[test]
fn a_link_no_shell_claims_is_unclaimed() {
    let answered = reply_to(
        "{\"type\":\"open_link\",\"url\":\"zoommtg://zoom.us/join\"}",
        &Desktop {
            open_link: &|_| Ok(false),
            ..nothing_dialed()
        },
    );

    assert_eq!(answered, Response::Unclaimed);
}

#[test]
fn a_desktop_told_to_open_an_app_tells_the_engine() {
    let told = Cell::new(None);
    let answered = reply_to(
        "{\"type\":\"open_app\",\"url\":\"https://example.com/\"}",
        &Desktop {
            open_app: &|url, id, reuse, _| {
                told.set(Some((url.to_string(), id.map(str::to_string), reuse)));
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(
        told.take(),
        Some(("https://example.com/".to_string(), None, AppReuse::New))
    );
    assert_eq!(answered, Response::Opened);
}

#[test]
fn a_desktop_told_to_reuse_an_app_window_tells_the_engine_which() {
    let told = Cell::new(None);
    let answered = reply_to(
        "{\"type\":\"open_app\",\"url\":\"https://example.com/\",\"id\":\"mail\",\
         \"reuse\":\"navigate\"}",
        &Desktop {
            open_app: &|url, id, reuse, _| {
                told.set(Some((url.to_string(), id.map(str::to_string), reuse)));
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(
        told.take(),
        Some((
            "https://example.com/".to_string(),
            Some("mail".to_string()),
            AppReuse::Navigate
        ))
    );
    assert_eq!(answered, Response::Opened);
}

#[test]
fn an_engine_that_would_not_open_the_address_is_quoted() {
    let Response::Refused { why } = answered_opening(
        "{\"type\":\"open_url\",\"url\":\"https://example.com/\"}",
        &|_, _, _| Err("this engine has no shell page to open it in".to_string()),
    ) else {
        panic!("an engine that refused the address is not one that opened it");
    };
    assert!(
        why.contains("no shell page"),
        "the refusal did not carry the engine's own words: {why}"
    );
}

#[test]
fn a_desktop_told_to_take_a_screenshot_tells_the_compositor_and_says_where_it_is() {
    let told = Cell::new(None);
    let answered = answered_capturing(
        "{\"type\":\"screenshot\",\"file\":\"/home/me/shot.png\"}",
        &|file| {
            told.set(Some(file.map(Path::to_path_buf)));
            Ok(Shot::Saved(PathBuf::from("/home/me/shot.png")))
        },
    );

    assert_eq!(told.take(), Some(Some(PathBuf::from("/home/me/shot.png"))));
    assert_eq!(
        answered,
        Response::Captured {
            file: PathBuf::from("/home/me/shot.png")
        }
    );
}

#[test]
fn a_screenshot_with_no_file_is_the_shells_and_the_answer_is_where_it_saved_it() {
    let told = Cell::new(None);
    let answered = answered_capturing("{\"type\":\"screenshot\"}", &|file| {
        told.set(Some(file.map(Path::to_path_buf)));
        Ok(Shot::Saved(PathBuf::from(
            "/home/me/Pictures/Screenshots/Screenshot.png",
        )))
    });

    assert_eq!(told.take(), Some(None));
    assert_eq!(
        answered,
        Response::Captured {
            file: PathBuf::from("/home/me/Pictures/Screenshots/Screenshot.png")
        }
    );
}

#[test]
fn a_screenshot_the_user_copied_says_so() {
    assert_eq!(
        answered_capturing("{\"type\":\"screenshot\"}", &|_| Ok(Shot::Copied)),
        Response::Copied
    );
}

#[test]
fn a_screenshot_the_user_dismissed_is_canceled() {
    assert_eq!(
        answered_capturing("{\"type\":\"screenshot\"}", &|_| Ok(Shot::Canceled)),
        Response::Canceled
    );
}

#[test]
fn a_compositor_that_could_not_take_the_screenshot_is_quoted() {
    let Response::Refused { why } = answered_capturing(
        "{\"type\":\"screenshot\",\"file\":\"/home/me/shot.png\"}",
        &|_| Err("could not write /home/me/shot.png".to_string()),
    ) else {
        panic!("a compositor that refused the screenshot is not one that took it");
    };
    assert!(
        why.contains("could not write"),
        "the refusal did not carry the compositor's own words: {why}"
    );
}

#[test]
fn a_screen_recording_answers_with_its_file_once_it_stops() {
    assert_eq!(
        reply_to(
            "{\"type\":\"screen_record\"}",
            &Desktop {
                record: &|_| Ok(Some(PathBuf::from("/home/me/Videos/rec.webm"))),
                ..nothing_dialed()
            },
        ),
        Response::Captured {
            file: PathBuf::from("/home/me/Videos/rec.webm")
        }
    );
}

#[test]
fn a_screen_recording_passes_on_what_it_records_with_no_picker() {
    assert_eq!(
        reply_to(
            "{\"type\":\"screen_record\",\"scripted\":{\"source\":{\"type\":\"monitor\",\"name\":\"DP-1\"},\"silent\":true,\"seconds\":30}}",
            &Desktop {
                record: &|scripted| {
                    assert_eq!(
                        scripted,
                        Some(ScriptedRecording {
                            source: RecordedSource::Monitor {
                                name: "DP-1".into()
                            },
                            silent: true,
                            microphone: None,
                            seconds: Some(30),
                        })
                    );
                    Ok(Some(PathBuf::from("/home/me/Videos/rec.webm")))
                },
                ..nothing_dialed()
            },
        ),
        Response::Captured {
            file: PathBuf::from("/home/me/Videos/rec.webm")
        }
    );
}

#[test]
fn a_screen_recording_dismissed_or_discarded_is_canceled() {
    assert_eq!(
        reply_to(
            "{\"type\":\"screen_record\"}",
            &Desktop {
                record: &|_| Ok(None),
                ..nothing_dialed()
            },
        ),
        Response::Canceled
    );
}

#[test]
fn a_desktop_told_to_send_the_shell_a_command_tells_the_compositor() {
    let told = Cell::new(None);
    let answered = answered_sending(
        "{\"type\":\"send_shell\",\"command\":[\"focus\",\"right\"]}",
        &|command, agent| {
            told.set(Some((command.to_vec(), agent)));
            Ok(Some("[]".to_string()))
        },
    );

    assert_eq!(
        told.take(),
        Some((vec!["focus".to_string(), "right".to_string()], None))
    );
    // What the shell printed reaches the terminal.
    assert_eq!(
        answered,
        Response::Sent {
            output: Some("[]".to_string())
        }
    );
}

#[test]
fn an_agents_shell_command_tells_the_compositor_for_whom() {
    let told = RefCell::new(None);
    answered_sending(
        "{\"type\":\"send_shell\",\"command\":[\"kill\",\"--window\",\"w1\"],\"agent\":4}",
        &|command, agent| {
            told.replace(Some((command.to_vec(), agent)));
            Ok(None)
        },
    );

    assert_eq!(
        told.take(),
        Some((
            ["kill", "--window", "w1"].map(String::from).to_vec(),
            Some(4)
        ))
    );
}

#[test]
fn a_desktop_told_to_sleep_or_wake_the_displays_tells_the_compositor() {
    for (line, power, display) in [
        ("{\"type\":\"sleep_displays\"}", DisplayPower::Asleep, None),
        (
            "{\"type\":\"wake_displays\",\"display\":\"DP-1\"}",
            DisplayPower::Awake,
            Some("DP-1".to_string()),
        ),
    ] {
        let told = RefCell::new(None);
        let answered = reply_to(
            line,
            &Desktop {
                power_displays: &|power, display| {
                    told.replace(Some((power, display.map(str::to_string))));
                    Ok(())
                },
                ..nothing_dialed()
            },
        );

        assert_eq!(told.take(), Some((power, display)));
        assert_eq!(answered, Response::Powered);
    }
}

#[test]
fn a_desktop_asked_its_displays_or_windows_asks_the_compositor() {
    let display = ListedDisplay {
        display: DisplayInfo {
            name: "drm-1".to_string(),
            position: [0, 0],
            size: [1920, 1080],
            scale: 1,
            mode: [1920, 1080],
            refresh_mhz: 60_000,
            adaptive_sync: AdaptiveSync::Unsupported,
            hdr: DisplayHdr::Unsupported,
            peak_luminance: 0,
            sdr_white: 0,
            transform: DisplayTransform::Normal,
        },
        names: vec!["drm-1".to_string(), "DP-1".to_string()],
        lit: true,
    };
    let window = ListedWindow {
        id: "kD3mQ7nW1zT5yB8vC2xF6hJ9pL4sR0gA".to_string(),
        kind: WindowKind::Browser,
        title: "Inbox".to_string(),
        app: None,
        pid: None,
        size: None,
        focused: false,
        urgent: false,
        held_by: None,
        focused_by: None,
        url: None,
        private: false,
        engine_id: Some("3".to_string()),
        views: Vec::new(),
    };
    assert_eq!(
        reply_to(
            "{\"type\":\"displays\"}",
            &Desktop {
                displays: &|| Ok(vec![display.clone()]),
                ..nothing_dialed()
            },
        ),
        Response::Displays {
            displays: vec![display.clone()]
        }
    );
    assert_eq!(
        reply_to(
            "{\"type\":\"windows\"}",
            &Desktop {
                windows: &|| Ok(vec![window.clone()]),
                browser_layouts: &|| Ok(Vec::new()),
                ..nothing_dialed()
            },
        ),
        Response::Windows {
            windows: vec![window.clone()]
        }
    );
    let lock = ShellCommandHelp {
        usage: "lock".to_string(),
        description: "Lock the desktop.".to_string(),
        window: false,
        agent: false,
    };
    assert_eq!(
        reply_to(
            "{\"type\":\"shell_commands\"}",
            &Desktop {
                shell_commands: &|| Ok(vec![lock.clone()]),
                ..nothing_dialed()
            },
        ),
        Response::ShellCommands {
            commands: vec![lock]
        }
    );
    assert_eq!(
        reply_to(
            "{\"type\":\"complete_shell\",\"command\":[\"workspace\"]}",
            &Desktop {
                complete_shell: &|typed| {
                    assert_eq!(typed, ["workspace"]);
                    Ok(vec!["mail".to_string()])
                },
                ..nothing_dialed()
            },
        ),
        Response::ShellValues {
            values: vec!["mail".to_string()]
        }
    );
    let binding = ShellBinding {
        mode: "default".to_string(),
        chord: "Meta+l".to_string(),
        action: "send-shell lock".to_string(),
    };
    assert_eq!(
        reply_to(
            "{\"type\":\"shell_bindings\"}",
            &Desktop {
                shell_bindings: &|| Ok(vec![binding.clone()]),
                ..nothing_dialed()
            },
        ),
        Response::ShellBindings {
            bindings: vec![binding]
        }
    );
    let keys = DeskKeys {
        shell: vec![ShellKey {
            mode: "default".to_string(),
            chord: "Meta+l".to_string(),
            action: "send-shell lock".to_string(),
            description: Some("Lock the desktop.".to_string()),
        }],
        apps: vec![],
    };
    assert_eq!(
        reply_to(
            "{\"type\":\"desk_keys\"}",
            &Desktop {
                desk_keys: &|| Ok(keys.clone()),
                ..nothing_dialed()
            },
        ),
        Response::DeskKeys(keys)
    );
    assert_eq!(
        reply_to(
            "{\"type\":\"configure_display\",\"display\":\"DP-1\",\"change\":{\"scale\":1.5}}",
            &Desktop {
                configure_display: &|display, change| {
                    assert_eq!(display, "DP-1");
                    assert_eq!(
                        change,
                        &DisplayChange {
                            scale: Some(1.5),
                            ..DisplayChange::default()
                        }
                    );
                    Err("no monitor DP-1 is plugged in".to_string())
                },
                ..nothing_dialed()
            },
        ),
        Response::Refused {
            why: "no monitor DP-1 is plugged in".to_string()
        }
    );
    let set = std::cell::RefCell::new(LogLevels::default());
    let current = || set.borrow().clone();
    let apply = |levels: &LogLevels| {
        *set.borrow_mut() = levels.clone();
        Ok(())
    };
    let desktop = Desktop {
        log_levels: &current,
        set_log_levels: &apply,
        ..nothing_dialed()
    };
    let input_at_trace = LogLevels {
        all: None,
        subsystems: [(Subsystem::Input, LogLevel::Trace)].into(),
    };
    assert_eq!(
        reply_to(
            "{\"type\":\"set_log_level\",\"level\":\"trace\",\"subsystems\":[\"input\"]}",
            &desktop,
        ),
        Response::LogLevels {
            levels: input_at_trace.clone()
        }
    );
    assert_eq!(
        reply_to("{\"type\":\"log_levels\"}", &desktop),
        Response::LogLevels {
            levels: input_at_trace
        }
    );
    assert_eq!(
        reply_to("{\"type\":\"reset_log_levels\"}", &desktop),
        Response::LogLevels {
            levels: LogLevels::default()
        }
    );
    assert_eq!(*set.borrow(), LogLevels::default());
    assert_eq!(
        reply_to(
            "{\"type\":\"lock\"}",
            &Desktop {
                lock: &|| Ok(()),
                ..nothing_dialed()
            },
        ),
        Response::Done
    );
    assert_eq!(
        reply_to(
            "{\"type\":\"act_on_window\",\"id\":\"kD3m\",\"act\":\"close\"}",
            &Desktop {
                // A native window, which the compositor closes.
                windows: &|| Ok(Vec::new()),
                act_on_window: &|id, act| {
                    assert_eq!((id, act), ("kD3m", WindowAct::Close));
                    Err("the desktop is locked".to_string())
                },
                ..nothing_dialed()
            },
        ),
        Response::Refused {
            why: "the desktop is locked".to_string()
        }
    );
    let keyboard = ListedInput {
        id: 4,
        name: "AT Translated Set 2 keyboard".to_string(),
        kind: InputKind::Keyboard,
        connection: InputConnection::Internal,
        sys_path: String::new(),
        vendor: 1,
        product: 1,
    };
    assert_eq!(
        reply_to(
            "{\"type\":\"inputs\"}",
            &Desktop {
                inputs: &|| Ok(vec![keyboard.clone()]),
                ..nothing_dialed()
            },
        ),
        Response::Inputs {
            inputs: vec![keyboard]
        }
    );
    assert_eq!(
        reply_to(
            "{\"type\":\"idle_time\"}",
            &Desktop {
                idle_time: &|| {
                    Ok(IdleTimes {
                        seconds: 42,
                        local_seconds: 90,
                    })
                },
                ..nothing_dialed()
            },
        ),
        Response::IdleTime {
            seconds: 42,
            local_seconds: 90
        }
    );
    let status = DesktopStatus {
        theme: Theme::Light,
        locked: false,
        keymap: None,
        screens_off: false,
        held_awake_by: Vec::new(),
        capturing: Vec::new(),
    };
    assert_eq!(
        reply_to(
            "{\"type\":\"status\"}",
            &Desktop {
                status: &|| Ok(status.clone()),
                ..nothing_dialed()
            },
        ),
        Response::Status {
            shell: PathBuf::from("/shell.js"),
            status
        }
    );
    assert_eq!(
        reply_to(
            "{\"type\":\"windows\"}",
            &Desktop {
                windows: &|| Err("no compositor".to_string()),
                ..nothing_dialed()
            },
        ),
        Response::Refused {
            why: "no compositor".to_string()
        }
    );
}

#[test]
fn a_temporary_change_to_the_config_goes_to_the_compositor() {
    let changed = ConfigOverride {
        path: vec![
            ConfigKey::Name("theme".to_string()),
            ConfigKey::Name("mode".to_string()),
        ],
        value: "\"dark\"".to_string(),
        written: "\"light\"".to_string(),
    };
    for (request, sent) in [
        (
            r#"{"type":"set_config_override","path":["theme","mode"],"value":"\"dark\""}"#,
            ChromeMessage::SetConfigOverride {
                path: changed.path.clone(),
                value: changed.value.clone(),
            },
        ),
        (
            r#"{"type":"reset_config_overrides","paths":[["theme","mode"]]}"#,
            ChromeMessage::ResetConfigOverrides {
                paths: vec![changed.path.clone()],
            },
        ),
        (
            r#"{"type":"config_overrides"}"#,
            ChromeMessage::WhichConfigOverrides,
        ),
    ] {
        assert_eq!(
            reply_to(
                request,
                &Desktop {
                    config_overrides: &|asked| {
                        assert_eq!(asked, sent);
                        Ok(vec![changed.clone()])
                    },
                    ..nothing_dialed()
                },
            ),
            Response::ConfigOverrides {
                overrides: vec![changed.clone()]
            },
            "{request}"
        );
    }
    assert_eq!(
        reply_to(
            r#"{"type":"config_overrides"}"#,
            &Desktop {
                config_overrides: &|_| Err("no compositor".to_string()),
                ..nothing_dialed()
            },
        ),
        Response::Refused {
            why: "no compositor".to_string()
        }
    );
}

#[test]
fn a_desktop_asked_its_monitors_asks_the_compositor() {
    let lit = MonitorInfo {
        names: vec!["drm-1".to_string()],
        hdr: DisplayHdr::On,
        mode: [1920, 1080],
    };
    assert_eq!(
        reply_to(
            "{\"type\":\"monitors\"}",
            &Desktop {
                monitors: &|| Ok(vec![lit.clone()]),
                ..nothing_dialed()
            },
        ),
        Response::Monitors {
            monitors: vec![lit.clone()]
        }
    );
    assert_eq!(
        reply_to(
            "{\"type\":\"monitors\"}",
            &Desktop {
                monitors: &|| Err("no compositor".to_string()),
                ..nothing_dialed()
            },
        ),
        Response::Refused {
            why: "no compositor".to_string()
        }
    );
}

#[test]
fn a_compositor_that_did_not_sleep_the_displays_is_quoted() {
    assert_eq!(
        reply_to(
            "{\"type\":\"sleep_displays\"}",
            &Desktop {
                power_displays: &|_, _| Err("no compositor".to_string()),
                ..nothing_dialed()
            },
        ),
        Response::Refused {
            why: "no compositor".to_string()
        }
    );
}

#[test]
fn a_compositor_that_did_not_send_the_command_is_quoted() {
    let Response::Refused { why } = answered_sending(
        "{\"type\":\"send_shell\",\"command\":[\"focus\",\"right\"]}",
        &|_, _| Err("no page of this desktop listens for commands".to_string()),
    ) else {
        panic!("a compositor that refused the command is not one that sent it");
    };
    assert!(
        why.contains("no page"),
        "the refusal did not carry the compositor's own words: {why}"
    );
}

#[test]
fn a_desktop_says_which_files_the_settings_app_edits() {
    // The shell's declared options are beside the module it serves now, which
    // `load-shell` can change.
    let files = SettingsFiles {
        config: Some(PathBuf::from("/home/me/.config/domicile/domicile.json")),
        evaluated: None,
        shell: Some(PathBuf::from("/home/me/.config/domicile/shell.ts")),
        options: None,
    };
    assert_eq!(
        reply_to(
            "{\"type\":\"settings_files\"}",
            &Desktop {
                files: &files,
                shell: &served_from("/home/me/.cache/domicile/abc/shell.js"),
                ..nothing_dialed()
            }
        ),
        Response::SettingsFiles {
            files: SettingsFiles {
                options: Some(PathBuf::from("/home/me/.cache/domicile/abc/options.json")),
                ..files.clone()
            }
        }
    );
}

#[test]
fn a_desktop_asked_for_site_permissions_asks_the_engine() {
    assert_eq!(
        reply_to(
            "{\"type\":\"site_permissions\"}",
            &Desktop {
                permissions: &|| Ok(stored()),
                ..nothing_dialed()
            }
        ),
        Response::SitePermissions(stored())
    );
}

#[test]
fn a_desktop_told_to_set_a_site_permission_tells_the_engine() {
    let told = Cell::new(None);
    let answered = reply_to(
        "{\"type\":\"set_site_permission\",\"site\":{\"origin\":\"https://meet.example\",\"permission\":\"camera\",\"setting\":\"block\"}}",
        &Desktop {
            set_permission: &|site| {
                told.set(Some(site.clone()));
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(told.take(), Some(a_site(Setting::Block)));
    assert_eq!(answered, Response::Stored);
}

fn nytimes_off_in(profile: &str) -> SitePrivacy {
    SitePrivacy {
        profile: profile.to_string(),
        site: "nytimes.com".to_string(),
        block_ads_and_trackers: Some(AdBlocking::Off),
        protections: BTreeMap::new(),
        hidden: Vec::new(),
    }
}

#[test]
fn a_desktop_asked_for_the_sites_ad_blocking_asks_the_engine() {
    assert_eq!(
        reply_to(
            "{\"type\":\"site_privacy\"}",
            &Desktop {
                site_privacy: &|| Ok(vec![nytimes_off_in("work")]),
                ..nothing_dialed()
            }
        ),
        Response::SitePrivacy {
            sites: vec![nytimes_off_in("work")]
        }
    );
}

#[test]
fn a_desktop_told_to_clear_a_sites_ad_blocking_tells_the_engine() {
    let told = RefCell::new(None);
    let answered = reply_to(
        "{\"type\":\"set_site_privacy\",\"change\":{\"profile\":\"work\",\"site\":\"nytimes.com\",\"block_ads_and_trackers\":null}}",
        &Desktop {
            set_site_privacy: &|change| {
                told.replace(Some(change.clone()));
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(
        told.take(),
        Some(SitePrivacyChange {
            profile: "work".to_string(),
            site: "nytimes.com".to_string(),
            block_ads_and_trackers: Some(None),
            protections: BTreeMap::new(),
            show: Vec::new(),
        })
    );
    assert_eq!(answered, Response::Stored);
}

#[test]
fn a_desktop_told_to_change_a_sites_protections_tells_the_engine() {
    let told = RefCell::new(None);
    reply_to(
        "{\"type\":\"set_site_privacy\",\"change\":{\"profile\":\"work\",\"site\":\"zoom.us\",\"protections\":{\"hide_device_details\":false,\"remove_tracking_from_links\":null}}}",
        &Desktop {
            set_site_privacy: &|change| {
                told.replace(Some(change.clone()));
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    // Its ad blocking left out, so left as it is.
    assert_eq!(
        told.take(),
        Some(SitePrivacyChange {
            profile: "work".to_string(),
            site: "zoom.us".to_string(),
            block_ads_and_trackers: None,
            protections: BTreeMap::from([
                (SiteProtection::HideDeviceDetails, Some(false)),
                (SiteProtection::RemoveTrackingFromLinks, None),
            ]),
            show: Vec::new(),
        })
    );
}

#[test]
fn a_desktop_asked_for_media_devices_asks_the_engine() {
    assert_eq!(
        reply_to(
            "{\"type\":\"media_devices\"}",
            &Desktop {
                media_devices: &|| Ok(a_camera()),
                ..nothing_dialed()
            }
        ),
        Response::MediaDevices(a_camera())
    );
}

#[test]
fn a_desktop_told_to_prefer_a_media_device_tells_the_engine() {
    let told = RefCell::new(None);
    let answered = reply_to(
        "{\"type\":\"set_media_device\",\"kind\":\"camera\",\"id\":\"/dev/video2\"}",
        &Desktop {
            set_media_device: &|kind, id| {
                told.replace(Some((kind, id.to_string())));
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(
        told.take(),
        Some((MediaKind::Camera, "/dev/video2".to_string()))
    );
    assert_eq!(answered, Response::Stored);
}

#[test]
fn an_engine_that_would_not_set_a_site_permission_is_quoted() {
    let Response::Refused { why } = reply_to(
        "{\"type\":\"set_site_permission\",\"site\":{\"origin\":\"https://meet.example\",\"permission\":\"camera\",\"setting\":\"block\"}}",
        &Desktop {
            set_permission: &|_| Err("\"camera\" is not a permission".to_string()),
            ..nothing_dialed()
        },
    ) else {
        panic!("an engine that refused the setting is not one that stored it");
    };
    assert!(
        why.contains("not a permission"),
        "the refusal did not carry the engine's own words: {why}"
    );
}

#[test]
fn a_desktop_told_to_load_an_unpacked_extension_tells_the_engine() {
    let told = RefCell::new(None);
    let answered = reply_to(
        "{\"type\":\"load_unpacked\",\"directory\":\"/home/me/src/my-extension\"}",
        &Desktop {
            load_unpacked: &|directory| {
                told.replace(Some(directory.to_path_buf()));
                Ok("abcdefghijklmnopabcdefghijklmnop".to_string())
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(
        told.take(),
        Some(PathBuf::from("/home/me/src/my-extension"))
    );
    assert_eq!(
        answered,
        Response::LoadedUnpacked {
            id: "abcdefghijklmnopabcdefghijklmnop".to_string()
        }
    );
}

#[test]
fn a_desktop_told_to_uninstall_an_extension_tells_the_engine() {
    let told = RefCell::new(None);
    let answered = reply_to(
        "{\"type\":\"uninstall_extension\",\"id\":\"abcdefghijklmnopabcdefghijklmnop\"}",
        &Desktop {
            uninstall_extension: &|id| {
                told.replace(Some(id.to_string()));
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(
        told.take().as_deref(),
        Some("abcdefghijklmnopabcdefghijklmnop")
    );
    assert_eq!(answered, Response::Uninstalled);
}

#[test]
fn a_desktop_asked_which_extensions_the_config_installed_asks_the_engine() {
    assert_eq!(
        reply_to(
            "{\"type\":\"config_extensions\"}",
            &Desktop {
                config_extensions: &|| Ok(vec!["abcdefghijklmnopabcdefghijklmnop".to_string()]),
                ..nothing_dialed()
            }
        ),
        Response::ConfigExtensions {
            ids: vec!["abcdefghijklmnopabcdefghijklmnop".to_string()]
        }
    );
}

#[test]
fn a_desktop_asked_for_its_extensions_asks_the_engine() {
    assert_eq!(
        reply_to(
            "{\"type\":\"extensions\"}",
            &Desktop {
                extensions: &|| Ok(vec![an_extension()]),
                ..nothing_dialed()
            }
        ),
        Response::Extensions {
            extensions: vec![an_extension()]
        }
    );
}

#[test]
fn a_desktop_told_an_extension_s_settings_tells_the_engine() {
    let told = RefCell::new(None);
    let answered = reply_to(
        "{\"type\":\"configure_extension\",\"id\":\"abcdefghijklmnopabcdefghijklmnop\",\"settings\":{\"site_access\":[\"github.com\",\"*.example.com\"]}}",
        &Desktop {
            configure_extension: &|id, settings| {
                told.replace(Some((id.to_string(), settings.clone())));
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(
        told.take(),
        Some((
            "abcdefghijklmnopabcdefghijklmnop".to_string(),
            ExtensionSettings {
                site_access: Some(SiteAccess::Sites(vec![
                    "github.com".to_string(),
                    "*.example.com".to_string()
                ])),
                ..ExtensionSettings::default()
            }
        ))
    );
    assert_eq!(answered, Response::Stored);
}

#[test]
fn a_desktop_told_to_disable_an_extension_tells_the_engine() {
    let told = RefCell::new(None);
    let answered = reply_to(
        "{\"type\":\"set_extension_enabled\",\"id\":\"abcdefghijklmnopabcdefghijklmnop\",\"enabled\":false}",
        &Desktop {
            set_extension_enabled: &|id, enabled, profile| {
                assert_eq!(profile, None, "no profile is the shell's");
                told.replace(Some((id.to_string(), enabled)));
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(
        told.take(),
        Some(("abcdefghijklmnopabcdefghijklmnop".to_string(), false))
    );
    assert_eq!(answered, Response::Stored);
}

#[test]
fn a_desktop_asked_to_search_history_asks_the_engine() {
    let asked = RefCell::new(None);
    let answered = reply_to(
        "{\"type\":\"history\",\"text\":\"a\",\"end_time\":1700000000123.5,\"max_results\":10}",
        &Desktop {
            history: &|query| {
                asked.replace(Some(query.clone()));
                Ok(vec![a_row()])
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(
        asked.take(),
        Some(HistoryQuery {
            text: "a".to_string(),
            end_time: 1_700_000_000_123.5,
            max_results: 10,
        })
    );
    assert_eq!(
        answered,
        Response::History {
            items: vec![a_row()]
        }
    );
}

#[test]
fn a_desktop_asked_for_a_page_s_visits_asks_the_engine() {
    assert_eq!(
        reply_to(
            "{\"type\":\"visits\",\"url\":\"https://a.example/\"}",
            &Desktop {
                visits: &|url| {
                    assert_eq!(url, "https://a.example/");
                    Ok(vec![1_700_000_000_123.5])
                },
                ..nothing_dialed()
            }
        ),
        Response::Visits {
            times: vec![1_700_000_000_123.5]
        }
    );
}

#[test]
fn a_desktop_told_to_delete_visits_tells_the_engine() {
    let told = RefCell::new(Vec::new());
    let answered = reply_to(
        "{\"type\":\"delete_history\",\"visits\":[1700000000123.5]}",
        &Desktop {
            delete_history: &|visits| {
                told.replace(visits.to_vec());
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(told.take(), vec![1_700_000_000_123.5]);
    assert_eq!(answered, Response::Deleted);
}

#[test]
fn a_desktop_told_to_import_visits_tells_the_engine() {
    let told = RefCell::new(Vec::new());
    let answered = reply_to(
        "{\"type\":\"import_visits\",\"visits\":[{\"url\":\"https://a.example/\",\
         \"title\":\"A\",\"time\":1700000000123.5,\"typed\":true}]}",
        &Desktop {
            import_visits: &|visits| {
                told.replace(visits.to_vec());
                Ok(1)
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(told.take(), vec![an_imported_visit()]);
    assert_eq!(answered, Response::ImportedVisits { added: 1 });
}

#[test]
fn a_desktop_whose_engine_adds_no_visits_says_why() {
    let answered = reply_to(
        "{\"type\":\"import_visits\",\"visits\":[]}",
        &Desktop {
            import_visits: &|_| Err("no history".into()),
            ..nothing_dialed()
        },
    );

    assert_eq!(
        answered,
        Response::Refused {
            why: "no history".into()
        }
    );
}

#[test]
fn a_desktop_told_to_remove_imported_visits_tells_the_engine() {
    let told = Cell::new(false);
    let answered = reply_to(
        "{\"type\":\"remove_imported_visits\"}",
        &Desktop {
            remove_imported_visits: &|| {
                told.set(true);
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    assert!(told.get());
    assert_eq!(answered, Response::Deleted);
}

/// A visit made in another browser.
fn an_imported_visit() -> ImportedVisit {
    ImportedVisit {
        url: "https://a.example/".into(),
        title: "A".into(),
        time: 1_700_000_000_123.5,
        typed: true,
    }
}

#[test]
fn a_desktop_told_to_clear_browsing_data_tells_the_engine() {
    let told = RefCell::new(None);
    let answered = reply_to(
        "{\"type\":\"clear_browsing_data\",\"since\":0,\"types\":[\"cookies\"]}",
        &Desktop {
            clear_browsing_data: &|data| {
                told.replace(Some(data.clone()));
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    // No `origins` is every origin.
    assert_eq!(
        told.take(),
        Some(BrowsingData {
            since: 0.0,
            types: vec!["cookies".to_string()],
            origins: None,
        })
    );
    assert_eq!(answered, Response::Cleared);
}

#[test]
fn a_desktop_asked_for_site_data_asks_the_engine() {
    let answered = reply_to(
        "{\"type\":\"site_data\"}",
        &Desktop {
            site_data: &|| {
                Ok(vec![SiteData {
                    host: "a.example".to_string(),
                    bytes: 2048.0,
                    cookies: 1,
                }])
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(
        answered,
        Response::SiteData {
            sites: vec![SiteData {
                host: "a.example".to_string(),
                bytes: 2048.0,
                cookies: 1,
            }],
        }
    );
}

#[test]
fn a_desktop_told_to_clear_a_host_s_site_data_tells_the_engine() {
    let told = RefCell::new(None);
    let answered = reply_to(
        "{\"type\":\"clear_site_data\",\"host\":\"a.example\"}",
        &Desktop {
            clear_site_data: &|host| {
                told.replace(Some(host.to_string()));
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(told.take(), Some("a.example".to_string()));
    assert_eq!(answered, Response::Cleared);
}

#[test]
fn a_desktop_asked_about_disable_while_typing_asks_the_engine() {
    let answered = reply_to(
        "{\"type\":\"disable_while_typing\"}",
        &Desktop {
            disable_while_typing: &|enabled| {
                assert_eq!(enabled, None, "a question sets nothing");
                Ok(true)
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(answered, Response::DisableWhileTyping { enabled: true });
}

#[test]
fn a_desktop_told_to_turn_disable_while_typing_off_tells_the_engine() {
    let answered = reply_to(
        "{\"type\":\"disable_while_typing\",\"to\":\"off\"}",
        &Desktop {
            disable_while_typing: &|enabled| Ok(enabled.expect("off sets it")),
            ..nothing_dialed()
        },
    );

    assert_eq!(answered, Response::DisableWhileTyping { enabled: false });
}

#[test]
fn a_desktop_told_to_toggle_disable_while_typing_sets_the_opposite() {
    let told = RefCell::new(Vec::new());
    let answered = reply_to(
        "{\"type\":\"disable_while_typing\",\"to\":\"toggle\"}",
        &Desktop {
            disable_while_typing: &|enabled| {
                told.borrow_mut().push(enabled);
                Ok(enabled.unwrap_or(true))
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(told.take(), vec![None, Some(false)]);
    assert_eq!(answered, Response::DisableWhileTyping { enabled: false });
}

#[test]
fn a_desktop_carries_back_why_the_engine_refused_disable_while_typing() {
    let answered = reply_to(
        "{\"type\":\"disable_while_typing\",\"to\":\"toggle\"}",
        &Desktop {
            disable_while_typing: &|_| Err("no touchpad".to_string()),
            ..nothing_dialed()
        },
    );

    assert_eq!(
        answered,
        Response::Refused {
            why: "no touchpad".to_string()
        }
    );
}

#[test]
fn a_desktop_asked_its_theme_asks_the_compositor() {
    let answered = reply_to(
        "{\"type\":\"theme\"}",
        &Desktop {
            theme: &|to| {
                assert_eq!(to, None, "a question sets nothing");
                Ok(Theme::Dark)
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(answered, Response::Theme { theme: Theme::Dark });
}

#[test]
fn a_desktop_told_to_go_light_tells_the_compositor() {
    let answered = reply_to(
        "{\"type\":\"theme\",\"to\":\"light\"}",
        &Desktop {
            theme: &|to| Ok(to.expect("light sets it")),
            ..nothing_dialed()
        },
    );

    assert_eq!(
        answered,
        Response::Theme {
            theme: Theme::Light
        }
    );
}

#[test]
fn a_desktop_told_to_toggle_the_theme_sets_the_other_one() {
    let told = RefCell::new(Vec::new());
    let answered = reply_to(
        "{\"type\":\"theme\",\"to\":\"toggle\"}",
        &Desktop {
            theme: &|to| {
                told.borrow_mut().push(to);
                Ok(to.unwrap_or(Theme::Dark))
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(told.take(), vec![None, Some(Theme::Light)]);
    assert_eq!(
        answered,
        Response::Theme {
            theme: Theme::Light
        }
    );
}

#[test]
fn a_desktop_carries_back_why_the_compositor_did_not_answer_the_theme() {
    let answered = reply_to(
        "{\"type\":\"theme\",\"to\":\"dark\"}",
        &Desktop {
            theme: &|_| Err("no compositor".to_string()),
            ..nothing_dialed()
        },
    );

    assert_eq!(
        answered,
        Response::Refused {
            why: "no compositor".to_string()
        }
    );
}

/// A history row with a favicon.
fn a_row() -> HistoryItem {
    HistoryItem {
        url: "https://a.example/".to_string(),
        title: "A".to_string(),
        favicon: Some("data:image/png;base64,AAAA".to_string()),
    }
}

/// An installed extension with an options page.
fn an_extension() -> InstalledExtension {
    InstalledExtension {
        id: "abcdefghijklmnopabcdefghijklmnop".to_string(),
        name: "Dark Reader".to_string(),
        description: "Dark mode".to_string(),
        version: "4.9".to_string(),
        enabled: true,
        options_url: Some(
            "chrome-extension://abcdefghijklmnopabcdefghijklmnop/options.html".to_string(),
        ),
        settings: ExtensionSettings {
            file_access: Some(false),
            site_access: Some(SiteAccess::Mode(SiteAccessMode::AllSites)),
            ..ExtensionSettings::default()
        },
        icon_path: Some("/ext/dark/128.png".to_string()),
        commands: vec![ExtensionCommand {
            name: "lock_vault".to_string(),
            description: "Lock the vault".to_string(),
            keys: "Ctrl+Shift+L".to_string(),
            blocked: Some(BlockedKeys {
                keys: "Ctrl+Shift+K".to_string(),
                holder: "the desktop".to_string(),
            }),
        }],
    }
}

/// What the engine stores: camera's default, and one site's camera.
fn a_camera() -> MediaDevices {
    MediaDevices {
        cameras: vec![MediaDevice {
            id: "/dev/video2".to_string(),
            name: "USB Camera".to_string(),
        }],
        microphones: vec![],
    }
}

fn stored() -> SiteSettings {
    SiteSettings {
        defaults: BTreeMap::from([(Permission::Camera, Setting::Ask)]),
        sites: vec![a_site(Setting::Allow)],
    }
}

/// `https://meet.example`'s camera, set to `setting`.
fn a_site(setting: Setting) -> SitePermission {
    SitePermission {
        origin: "https://meet.example".to_string(),
        permission: Permission::Camera,
        setting,
    }
}

/// Sends one request line to `desktop` and parses the one reply line.
fn reply_to(line: &str, desktop: &Desktop) -> Response {
    parse_response(answer(line, desktop).trim()).expect("a desktop answers with a response")
}

/// A desktop serving `/shell.js` with no settings files, whose every dial
/// panics. Tests replace the one they expect.
fn nothing_dialed() -> Desktop<'static> {
    Desktop {
        capture: &|_| panic!("only screenshot captures anything"),
        clear_browsing_data: &|_| panic!("only clear_browsing_data clears anything"),
        clear_site_data: &|_| panic!("only clear_site_data clears a site's data"),
        engine_flags: &|| panic!("only engine_flags lists flags"),
        set_engine_flag: &|_| panic!("only set_engine_flag sets one"),
        reset_engine_flags: &|| panic!("only reset_engine_flags resets them"),
        restart_engine: &|| panic!("only restart_engine restarts the engine"),
        config_extensions: &|| panic!("only config_extensions lists the config's extensions"),
        delete_history: &|_| panic!("only delete_history deletes visits"),
        import_visits: &|_| panic!("only import_visits adds visits"),
        remove_imported_visits: &|| panic!("only remove_imported_visits removes them"),
        disable_while_typing: &|_| panic!("only disable_while_typing sets it"),
        extensions: &|| panic!("only extensions lists every extension"),
        files: &NO_FILES,
        history: &|_| panic!("only history searches the history"),
        load: &|_| panic!("only load_shell loads anything"),
        load_unpacked: &|_| panic!("only load_unpacked loads an extension"),
        media_devices: &|| panic!("only media_devices lists media devices"),
        shell: Box::leak(Box::new(served_from("/shell.js"))),
        open: &|_, _, _| panic!("only open_url opens a browser window"),
        open_app: &|_, _, _, _| panic!("only open_app opens an app window"),
        run_app: &|_, _, _| panic!("only run_app runs an app module"),
        launch: &|_, _| panic!("only launch starts a program"),
        open_link: &|_| panic!("only open_link hands over a link"),
        permissions: &|| panic!("only site_permissions lists site permissions"),
        power_displays: &|_, _| panic!("only sleep_displays and wake_displays power them"),
        lock: &|| panic!("only lock locks the desktop"),
        act_on_window: &|_, _| panic!("only act_on_window acts on a window"),
        shoot_desk: &|_, _, _| panic!("only shoot_desk shoots the desk"),
        private_areas: &|| panic!("only shoot_desk hiding private windows asks where they are"),
        emulate: &|_, _| panic!("only emulate sends input"),
        ask_for_window: &|_, _, _| panic!("only ask_for_window asks for a window"),
        devtools: &|_, _, _, _| panic!("only devtools sends DevTools methods"),
        open_devtools: &|_| panic!("only open_devtools opens DevTools"),
        configure_display: &|_, _| panic!("only configure_display configures a display"),
        log_levels: &|| panic!("only the log level requests read the log levels"),
        set_log_levels: &|_| panic!("only the log level requests set log levels"),
        up: "domicile is up. domicile 1.3.0",
        logs_in_the_journal: false,
        logs: &|| panic!("only recent_logs and export_logs read the logs"),
        monitors: &|| panic!("only monitors lists the monitors"),
        config_overrides: &|_| panic!("only the config override requests change the config"),
        displays: &|| panic!("only displays lists the displays"),
        windows: &|| panic!("only windows lists the windows"),
        browser_layouts: &|| panic!("only windows lists the browser windows' layouts"),
        status: &|| panic!("only status asks how the desktop is"),
        shell_commands: &|| panic!("only shell_commands lists the shell's commands"),
        complete_shell: &|_| panic!("only complete_shell asks the shell to complete"),
        shell_bindings: &|| panic!("only shell_bindings lists the shell's bindings"),
        desk_keys: &|| panic!("only desk_keys lists every shortcut"),
        inputs: &|| panic!("only inputs lists the input devices"),
        idle_time: &|| panic!("only idle_time asks how long nobody has been here"),
        agents: &|| panic!("only agents lists the agents"),
        stop_agent: &|_| panic!("only stop_agent stops an agent"),
        forget_agent: &|_| panic!("only forget_agent forgets an agent"),
        focus_within: Duration::from_secs(5),
        record: &|_| panic!("only screen_record records anything"),
        send: &|_, _| panic!("only send_shell sends anything"),
        site_data: &|| panic!("only site_data lists site data"),
        theme: &|_| panic!("only theme reads or sets the theme"),
        set_extension_enabled: &|_, _, _| panic!("only set_extension_enabled enables one"),
        browser_profiles: &|| panic!("only browser_profiles lists the profiles"),
        pin_browser_site: &|_, _| panic!("only pin_browser_site pins a site"),
        configure_extension: &|_, _| panic!("only configure_extension configures one"),
        set_media_device: &|_, _| panic!("only set_media_device prefers one"),
        set_permission: &|_| panic!("only set_site_permission sets one"),
        site_privacy: &|| panic!("only site_privacy lists the sites' ad blocking"),
        set_site_privacy: &|_| panic!("only set_site_privacy sets a site's ad blocking"),
        uninstall_extension: &|_| panic!("only uninstall_extension uninstalls one"),
        visits: &|_| panic!("only visits lists a page's visits"),
    }
}

static NO_FILES: SettingsFiles = SettingsFiles {
    config: None,
    evaluated: None,
    shell: None,
    options: None,
};

/// Sends one request line and parses the one reply line.
fn answered(line: &str, module: &Path, load: LoadShell) -> Response {
    reply_to(
        line,
        &Desktop {
            load,
            shell: &served_from(module),
            ..nothing_dialed()
        },
    )
}

/// The shell `module` names, served from its directory.
fn served_from(module: impl AsRef<Path>) -> Shell {
    let module = module.as_ref();
    Shell {
        files: ShellFiles::Directory,
        origins: Vec::new(),
        module: PathBuf::from(module.file_name().expect("a module is a file")),
        root: module.parent().expect("a module is in a directory").into(),
    }
}

/// [`answered`], for `open_url`.
fn answered_opening(line: &str, open: OpenUrl) -> Response {
    reply_to(
        line,
        &Desktop {
            open,
            ..nothing_dialed()
        },
    )
}

/// [`answered`], for `screenshot`.
fn answered_capturing(line: &str, capture: Screenshot) -> Response {
    reply_to(
        line,
        &Desktop {
            capture,
            ..nothing_dialed()
        },
    )
}

/// [`answered`], for `send_shell`.
fn answered_sending(line: &str, send: SendShell) -> Response {
    reply_to(
        line,
        &Desktop {
            send,
            ..nothing_dialed()
        },
    )
}

#[test]
fn a_virtual_monitor_is_refused_on_a_connection_that_is_not_held() {
    // `serve_one` lends it the connection; a lone line has no monitor to keep.
    let refused = answered(
        "{\"type\":\"virtual_monitor\",\"name\":\"Pane\",\"width\":1280,\
         \"height\":720,\"refresh_mhz\":60000}",
        Path::new("/shell.js"),
        &|_| panic!("a monitor reaches no engine"),
    );
    assert!(matches!(refused, Response::Refused { .. }), "{refused:?}");
}

#[test]
fn a_resize_with_no_monitor_held_is_refused() {
    let refused = answered(
        "{\"type\":\"resize_virtual_monitor\",\"width\":1280,\"height\":720,\
         \"refresh_mhz\":60000}",
        Path::new("/shell.js"),
        &|_| panic!("a resize reaches no engine"),
    );
    assert!(matches!(refused, Response::Refused { .. }), "{refused:?}");
}

/// Writes a white `width` by `height` PNG to `file`, as the compositor's shot.
fn white_png(file: &Path, width: u32, height: u32) {
    let mut encoder = png::Encoder::new(
        std::fs::File::create(file).expect("a scratch file opens"),
        width,
        height,
    );
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder
        .write_header()
        .and_then(|mut writer| writer.write_image_data(&vec![255; (width * height * 4) as usize]))
        .expect("a PNG writes");
}

/// The RGBA of pixel `x`, `y` of the PNG at `file`.
fn pixel(file: &Path, x: u32, y: u32) -> [u8; 4] {
    let mut reader = png::Decoder::new(std::io::BufReader::new(
        std::fs::File::open(file).expect("the shot is there"),
    ))
    .read_info()
    .expect("the shot is a PNG");
    let mut rgba = vec![0; reader.output_buffer_size().expect("it fits")];
    let info = reader.next_frame(&mut rgba).expect("the shot reads");
    let at = (y * info.width + x) as usize * 4;
    [rgba[at], rgba[at + 1], rgba[at + 2], rgba[at + 3]]
}

#[test]
fn a_desk_shot_hiding_private_windows_blacks_out_where_they_were_and_are() {
    let scratch = tempfile::tempdir().expect("a scratch directory");
    let file = scratch.path().join("desk.png");
    // The desk is twice the shot's pixels across and down. A private window
    // moves between the asks: both places are hidden.
    let asked = Cell::new(0);
    let shot = DeskShot {
        place: DeskRect {
            position: (0, 0),
            size: (400, 200),
        },
        width: 200,
        height: 100,
    };
    let answered = reply_to(
        &format!(
            "{{\"type\":\"shoot_desk\",\"file\":{:?},\"fit\":200,\"hide_private\":true}}",
            file.display().to_string()
        ),
        &Desktop {
            private_areas: &|| {
                asked.set(asked.get() + 1);
                Ok(vec![PrivateArea {
                    x: if asked.get() == 1 { 20 } else { 300 },
                    y: 20,
                    width: 60,
                    height: 60,
                }])
            },
            shoot_desk: &|written, _, _| {
                assert_eq!(asked.get(), 1, "asked where private windows are first");
                white_png(written, 200, 100);
                Ok(shot)
            },
            ..nothing_dialed()
        },
    );
    assert_eq!(answered, Response::DeskShot { shot });
    assert_eq!(asked.get(), 2);
    assert_eq!(pixel(&file, 10, 10), [0, 0, 0, 255]);
    assert_eq!(pixel(&file, 150, 10), [0, 0, 0, 255]);
    assert_eq!(pixel(&file, 9, 9), [255, 255, 255, 255]);
    assert_eq!(pixel(&file, 100, 50), [255, 255, 255, 255]);
}

#[test]
fn a_desk_shot_hiding_private_windows_is_refused_when_nobody_can_say_where_they_are() {
    let answered = reply_to(
        "{\"type\":\"shoot_desk\",\"file\":\"/tmp/desk.png\",\"fit\":200,\"hide_private\":true}",
        &Desktop {
            private_areas: &|| Err("the engine is gone".to_string()),
            ..nothing_dialed()
        },
    );
    let Response::Refused { why } = answered else {
        panic!("not refused: {answered:?}");
    };
    assert!(why.contains("the engine is gone"), "{why}");
}

#[test]
fn a_refused_desk_shot_hiding_private_windows_leaves_what_was_there() {
    let scratch = tempfile::tempdir().expect("a scratch directory");
    let file = scratch.path().join("desk.png");
    std::fs::write(&file, "the last shot").expect("it is written");
    let asked = Cell::new(0);
    let answered = reply_to(
        &format!(
            "{{\"type\":\"shoot_desk\",\"file\":{:?},\"fit\":200,\"hide_private\":true}}",
            file.display().to_string()
        ),
        &Desktop {
            private_areas: &|| {
                asked.set(asked.get() + 1);
                match asked.get() {
                    1 => Ok(Vec::new()),
                    _ => Err("the engine is gone".to_string()),
                }
            },
            shoot_desk: &|written, _, _| {
                white_png(written, 200, 100);
                Ok(DeskShot {
                    place: DeskRect {
                        position: (0, 0),
                        size: (400, 200),
                    },
                    width: 200,
                    height: 100,
                })
            },
            ..nothing_dialed()
        },
    );
    assert!(matches!(answered, Response::Refused { .. }), "{answered:?}");
    assert_eq!(std::fs::read(&file).expect("it is there"), b"the last shot");
    let left = std::fs::read_dir(scratch.path()).expect("it lists").count();
    assert_eq!(left, 1);
}

#[test]
fn a_desk_shot_says_what_it_shows() {
    let shot = DeskShot {
        place: DeskRect {
            position: (0, 0),
            size: (3840, 1080),
        },
        width: 1280,
        height: 360,
    };
    assert_eq!(
        reply_to(
            "{\"type\":\"shoot_desk\",\"file\":\"/tmp/desk.png\",\"fit\":1280,\"area\":{\"position\":[0,0],\"size\":[10,10]}}",
            &Desktop {
                shoot_desk: &|file, fit, area| {
                    assert_eq!((file, fit), (Path::new("/tmp/desk.png"), 1280));
                    assert_eq!(
                        area,
                        Some(DeskRect {
                            position: (0, 0),
                            size: (10, 10)
                        })
                    );
                    Ok(shot)
                },
                ..nothing_dialed()
            },
        ),
        Response::DeskShot { shot }
    );
}

#[test]
fn emulated_input_is_sent_or_refused_with_why() {
    assert_eq!(
        reply_to(
            "{\"type\":\"emulate\",\"input\":[{\"kind\":\"point_to\",\"x\":1.0,\"y\":2.0}]}",
            &Desktop {
                emulate: &|input, agent| {
                    assert_eq!(input, [EmulatedInput::PointTo { x: 1.0, y: 2.0 }]);
                    assert_eq!(agent, None);
                    Err("the desktop is locked".to_string())
                },
                ..nothing_dialed()
            },
        ),
        Response::Refused {
            why: "the desktop is locked".to_string()
        }
    );
}

/// The desk's windows for `devtools`: a native one, a browser window and a
/// private one.
fn three_windows() -> Result<Vec<ListedWindow>, String> {
    let native = ListedWindow {
        id: "kD3mQ7nW1zT5yB8vC2xF6hJ9pL4sR0gA".to_string(),
        kind: WindowKind::Native,
        title: "notes.org".to_string(),
        app: Some("emacs".to_string()),
        pid: Some(4242),
        size: Some([640.0, 480.0]),
        focused: true,
        urgent: false,
        held_by: None,
        focused_by: None,
        url: None,
        private: false,
        engine_id: None,
        views: Vec::new(),
    };
    let mail = ListedWindow {
        id: "Xy7pQ2mN8vB4cZ1kL6tR9wF3hD5sJ0gE".to_string(),
        kind: WindowKind::Browser,
        title: "Inbox".to_string(),
        app: None,
        pid: None,
        size: None,
        focused: false,
        url: Some("https://mail.example/".to_string()),
        engine_id: Some("3".to_string()),
        views: vec![ListedView {
            id: "9".to_string(),
            position: [0, 40],
            size: [800, 560],
        }],
        ..native.clone()
    };
    let private = ListedWindow {
        id: "aU2iO9pE4rT7yW1qZ5xC8vB3nM6lK0jH".to_string(),
        private: true,
        engine_id: Some("7".to_string()),
        ..mail.clone()
    };
    Ok(vec![native, mail, private])
}

#[test]
fn windows_lists_a_browser_windows_focus_size_and_process_from_the_engine() {
    let Response::Windows { windows } = reply_to(
        "{\"type\":\"windows\"}",
        &Desktop {
            windows: &|| {
                three_windows().map(|windows| {
                    windows
                        .into_iter()
                        .map(|window| ListedWindow {
                            // No native window has the keyboard.
                            focused: false,
                            ..window
                        })
                        .collect()
                })
            },
            browser_layouts: &|| {
                Ok(vec![
                    BrowserWindowLayout {
                        id: "3".to_string(),
                        focused: true,
                        width: Some(1280),
                        height: Some(720),
                        pid: Some(5151),
                    },
                    BrowserWindowLayout {
                        id: "7".to_string(),
                        focused: false,
                        width: None,
                        height: None,
                        pid: None,
                    },
                ])
            },
            ..nothing_dialed()
        },
    ) else {
        panic!("windows answers with the windows");
    };

    let listed: Vec<_> = windows
        .iter()
        .map(|window| (window.focused, window.size, window.pid))
        .collect();
    assert_eq!(
        listed,
        vec![
            (false, Some([640.0, 480.0]), Some(4242)),
            (true, Some([1280.0, 720.0]), Some(5151)),
            (false, None, None),
        ]
    );
}

#[test]
fn a_browser_window_is_not_focused_while_a_native_one_has_the_keyboard() {
    // The shell's focused page keeps its focus while the user types in a
    // native window.
    let Response::Windows { windows } = reply_to(
        "{\"type\":\"windows\"}",
        &Desktop {
            windows: &three_windows,
            browser_layouts: &|| {
                Ok(vec![BrowserWindowLayout {
                    id: "3".to_string(),
                    focused: true,
                    width: Some(1280),
                    height: Some(720),
                    pid: None,
                }])
            },
            ..nothing_dialed()
        },
    ) else {
        panic!("windows answers with the windows");
    };

    let focused: Vec<_> = windows.iter().map(|window| window.focused).collect();
    assert_eq!(focused, vec![true, false, false]);
}

#[test]
fn windows_is_refused_when_the_engine_cannot_list_its_windows() {
    assert_eq!(
        reply_to(
            "{\"type\":\"windows\"}",
            &Desktop {
                windows: &three_windows,
                browser_layouts: &|| Err("the engine is gone".to_string()),
                ..nothing_dialed()
            },
        ),
        Response::Refused {
            why: "the engine is gone".to_string()
        }
    );
}

#[test]
fn devtools_sends_to_a_browser_window_by_its_listed_id() {
    assert_eq!(
        reply_to(
            "{\"type\":\"devtools\",\"window\":\"Xy7pQ2mN8vB4cZ1kL6tR9wF3hD5sJ0gE\",\"method\":\"DOM.getBoxModel\",\"params\":{\"backendNodeId\":4}}",
            &Desktop {
                windows: &three_windows,
                status: &|| status(false),
                devtools: &|window, agent, method, params| {
                    assert_eq!(
                        (window, agent, method, params),
                        ("3", None, "DOM.getBoxModel", &serde_json::json!({"backendNodeId": 4}))
                    );
                    Ok(serde_json::json!({"model": {}}))
                },
                ..nothing_dialed()
            },
        ),
        Response::DevTools {
            result: serde_json::json!({"model": {}})
        }
    );
}

/// An agent session's method names its seat, so the page it drives copies to
/// that seat's clipboard.
#[test]
fn devtools_sends_for_the_agent_session_it_names() {
    assert_eq!(
        reply_to(
            "{\"type\":\"devtools\",\"window\":\"Xy7pQ2mN8vB4cZ1kL6tR9wF3hD5sJ0gE\",\"agent\":7,\"method\":\"Page.reload\",\"params\":{}}",
            &Desktop {
                windows: &three_windows,
                status: &|| status(false),
                devtools: &|_, agent, _, _| {
                    assert_eq!(agent, Some(7));
                    Ok(serde_json::json!({}))
                },
                ..nothing_dialed()
            },
        ),
        Response::DevTools {
            result: serde_json::json!({})
        }
    );
}

#[test]
fn devtools_sends_to_a_view_the_window_holds() {
    assert_eq!(
        reply_to(
            "{\"type\":\"devtools\",\"window\":\"Xy7pQ2mN8vB4cZ1kL6tR9wF3hD5sJ0gE\",\"view\":\"9\",\"method\":\"Page.reload\",\"params\":{}}",
            &Desktop {
                windows: &three_windows,
                status: &|| status(false),
                devtools: &|window, _, _, _| {
                    assert_eq!(window, "9");
                    Ok(serde_json::json!({}))
                },
                ..nothing_dialed()
            },
        ),
        Response::DevTools {
            result: serde_json::json!({})
        }
    );
    let refused = reply_to(
        "{\"type\":\"devtools\",\"window\":\"Xy7pQ2mN8vB4cZ1kL6tR9wF3hD5sJ0gE\",\"view\":\"3\",\"method\":\"Page.reload\",\"params\":{}}",
        &Desktop {
            windows: &three_windows,
            status: &|| status(false),
            ..nothing_dialed()
        },
    );
    assert_eq!(
        refused,
        Response::Refused {
            why: "window Xy7pQ2mN8vB4cZ1kL6tR9wF3hD5sJ0gE holds no view 3; list-windows lists its views".to_string()
        }
    );
}

#[test]
fn devtools_refuses_a_window_it_does_not_drive_saying_why() {
    for (window, why) in [
        ("kD3mQ7nW1zT5yB8vC2xF6hJ9pL4sR0gA", "native"),
        ("aU2iO9pE4rT7yW1qZ5xC8vB3nM6lK0jH", "private"),
        ("nope", "no window nope"),
    ] {
        let reply = reply_to(
            &format!("{{\"type\":\"devtools\",\"window\":\"{window}\",\"method\":\"Page.reload\",\"params\":{{}}}}"),
            &Desktop {
                windows: &three_windows,
                status: &|| status(false),
                ..nothing_dialed()
            },
        );
        match reply {
            Response::Refused { why: refused } => assert!(refused.contains(why), "{refused}"),
            other => panic!("{window} was not refused: {other:?}"),
        }
    }
}

/// The user's own DevTools reaches what the agent pipe refuses: their private
/// windows.
#[test]
fn open_devtools_opens_devtools_on_a_page_by_its_listed_id() {
    for (request, page) in [
        ("{\"type\":\"open_devtools\",\"window\":\"Xy7pQ2mN8vB4cZ1kL6tR9wF3hD5sJ0gE\"}", "3"),
        ("{\"type\":\"open_devtools\",\"window\":\"Xy7pQ2mN8vB4cZ1kL6tR9wF3hD5sJ0gE\",\"view\":\"9\"}", "9"),
        ("{\"type\":\"open_devtools\",\"window\":\"aU2iO9pE4rT7yW1qZ5xC8vB3nM6lK0jH\"}", "7"),
        ("{\"type\":\"open_devtools\",\"window\":\"shell\"}", "shell"),
    ] {
        let opened = RefCell::new(Vec::new());
        assert_eq!(
            reply_to(
                request,
                &Desktop {
                    windows: &three_windows,
                    status: &|| status(false),
                    open_devtools: &|id| {
                        opened.borrow_mut().push(id.to_string());
                        Ok(())
                    },
                    ..nothing_dialed()
                },
            ),
            Response::Done,
            "{request}"
        );
        assert_eq!(opened.into_inner(), vec![page.to_string()], "{request}");
    }
}

#[test]
fn open_devtools_refuses_a_native_window_and_a_locked_desktop() {
    let refused = |request: &str, locked| match reply_to(
        request,
        &Desktop {
            windows: &three_windows,
            status: &|| status(locked),
            ..nothing_dialed()
        },
    ) {
        Response::Refused { why } => why,
        other => panic!("{request} was not refused: {other:?}"),
    };
    assert_eq!(
        refused(
            "{\"type\":\"open_devtools\",\"window\":\"kD3mQ7nW1zT5yB8vC2xF6hJ9pL4sR0gA\"}",
            false
        ),
        "window kD3mQ7nW1zT5yB8vC2xF6hJ9pL4sR0gA is a native window; DevTools reaches browser windows"
    );
    assert_eq!(
        refused("{\"type\":\"open_devtools\",\"window\":\"shell\"}", true),
        "the desktop is locked"
    );
}

#[test]
fn devtools_sends_window_shell_to_the_shells_own_page() {
    assert_eq!(
        reply_to(
            "{\"type\":\"devtools\",\"window\":\"shell\",\"method\":\"Accessibility.getFullAXTree\",\"params\":{}}",
            &Desktop {
                windows: &three_windows,
                status: &|| status(false),
                devtools: &|window, _, method, _| {
                    assert_eq!((window, method), ("shell", "Accessibility.getFullAXTree"));
                    Ok(serde_json::json!({"nodes": []}))
                },
                ..nothing_dialed()
            },
        ),
        Response::DevTools {
            result: serde_json::json!({"nodes": []})
        }
    );
    assert_eq!(
        reply_to(
            "{\"type\":\"devtools\",\"window\":\"shell\",\"view\":\"9\",\"method\":\"Page.reload\",\"params\":{}}",
            &Desktop {
                windows: &three_windows,
                status: &|| status(false),
                ..nothing_dialed()
            },
        ),
        Response::Refused {
            why: "the shell holds no views; list-windows lists browser windows' views".to_string()
        }
    );
    assert_eq!(
        reply_to(
            "{\"type\":\"devtools\",\"window\":\"shell\",\"method\":\"Page.reload\",\"params\":{}}",
            &Desktop {
                windows: &three_windows,
                status: &|| status(true),
                ..nothing_dialed()
            },
        ),
        Response::Refused {
            why: "the desktop is locked".to_string()
        }
    );
}

fn status(locked: bool) -> Result<DesktopStatus, String> {
    Ok(DesktopStatus {
        theme: Theme::Light,
        locked,
        keymap: None,
        screens_off: false,
        held_awake_by: Vec::new(),
        capturing: Vec::new(),
    })
}

#[test]
fn devtools_is_refused_while_the_desktop_is_locked() {
    assert_eq!(
        reply_to(
            "{\"type\":\"devtools\",\"window\":\"Xy7pQ2mN8vB4cZ1kL6tR9wF3hD5sJ0gE\",\"method\":\"Page.reload\",\"params\":{}}",
            &Desktop {
                windows: &three_windows,
                status: &|| status(true),
                ..nothing_dialed()
            },
        ),
        Response::Refused {
            why: "the desktop is locked".to_string()
        }
    );
}

#[test]
fn agents_are_listed_stopped_and_forgotten_through_the_compositor() {
    use domicile_protocol::KnownAgents;
    let stopped = Cell::new(None);
    let forgot = std::cell::RefCell::new(None);
    let desktop = Desktop {
        agents: &|| Ok(KnownAgents::default()),
        stop_agent: &|session| {
            stopped.set(Some(session));
            Ok(())
        },
        forget_agent: &|agent| {
            *forgot.borrow_mut() = Some(agent.to_string());
            Ok(())
        },
        ..nothing_dialed()
    };
    assert_eq!(
        reply_to("{\"type\":\"agents\"}", &desktop),
        Response::Agents {
            agents: KnownAgents::default()
        }
    );
    assert_eq!(
        reply_to("{\"type\":\"stop_agent\",\"session\":4}", &desktop),
        Response::Done
    );
    assert_eq!(stopped.get(), Some(4));
    assert_eq!(
        reply_to("{\"type\":\"forget_agent\",\"agent\":\"Codex\"}", &desktop),
        Response::Done
    );
    assert_eq!(forgot.borrow().as_deref(), Some("Codex"));
}

fn engine_said(message: &str) -> Said {
    Said {
        at: 1_795_799_523_000_000,
        identifier: "domicile-engine".to_string(),
        priority: Priority::Error,
        message: message.to_string(),
    }
}

fn titled(title: &str) -> ListedWindow {
    ListedWindow {
        id: "kD3m".to_string(),
        kind: WindowKind::Browser,
        title: title.to_string(),
        app: None,
        pid: None,
        size: None,
        focused: false,
        urgent: false,
        held_by: None,
        focused_by: None,
        url: None,
        private: false,
        engine_id: None,
        views: Vec::new(),
    }
}

#[test]
fn recent_logs_are_the_lines_kept_off_the_journal() {
    let kept = || Ok(vec![engine_said("the bus is gone")]);
    let Response::RecentLogs { journal, lines } = reply_to(
        "{\"type\":\"recent_logs\"}",
        &Desktop {
            logs_in_the_journal: false,
            logs: &kept,
            ..nothing_dialed()
        },
    ) else {
        panic!("recent_logs answers with the lines");
    };
    assert!(!journal);
    assert_eq!(lines.len(), 1);
    assert!(
        lines[0].ends_with("domicile-engine err: the bus is gone"),
        "{lines:?}"
    );
}

#[test]
fn recent_logs_on_the_journal_send_the_client_there() {
    // `domicile logs` runs journalctl, which follows and pages.
    assert_eq!(
        reply_to(
            "{\"type\":\"recent_logs\"}",
            &Desktop {
                logs_in_the_journal: true,
                ..nothing_dialed()
            },
        ),
        Response::RecentLogs {
            journal: true,
            lines: Vec::new()
        }
    );
}

#[test]
fn export_logs_writes_them_with_urls_and_titles_hidden() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("logs.txt");
    let logs = || {
        Ok(vec![engine_said(
            "Inbox - Mail failed https://mail.example/x",
        )])
    };
    let desktop = Desktop {
        logs: &logs,
        windows: &|| Ok(vec![titled("Inbox - Mail")]),
        displays: &|| Ok(Vec::new()),
        inputs: &|| Ok(Vec::new()),
        log_levels: &LogLevels::default,
        ..nothing_dialed()
    };
    assert_eq!(
        reply_to(
            &format!(
                "{{\"type\":\"export_logs\",\"to\":{{\"file\":{:?}}},\"redact\":true}}",
                file.display().to_string()
            ),
            &desktop,
        ),
        Response::ExportedLogs {
            file: file.clone(),
            unhidden: None
        }
    );
    let text = std::fs::read_to_string(&file).unwrap();
    assert!(text.contains("err: <window title> failed <url>"), "{text}");
    assert!(text.contains("domicile is up."), "{text}");

    reply_to(
        &format!(
            "{{\"type\":\"export_logs\",\"to\":{{\"file\":{:?}}},\"redact\":false}}",
            file.display().to_string()
        ),
        &desktop,
    );
    let text = std::fs::read_to_string(&file).unwrap();
    assert!(
        text.contains("err: Inbox - Mail failed https://mail.example/x"),
        "{text}"
    );
}

#[test]
fn export_logs_to_a_folder_names_the_file_for_when_it_was_written() {
    let dir = tempfile::tempdir().unwrap();
    let logs = || Ok(vec![engine_said("said")]);
    let Response::ExportedLogs { file, .. } = reply_to(
        &format!(
            "{{\"type\":\"export_logs\",\"to\":{{\"folder\":{:?}}},\"redact\":false}}",
            dir.path().display().to_string()
        ),
        &Desktop {
            logs: &logs,
            windows: &|| Ok(Vec::new()),
            displays: &|| Ok(Vec::new()),
            inputs: &|| Ok(Vec::new()),
            log_levels: &LogLevels::default,
            ..nothing_dialed()
        },
    ) else {
        panic!("the logs are exported");
    };
    assert_eq!(file.parent(), Some(dir.path()));
    let name = file.file_name().unwrap().to_str().unwrap();
    assert!(
        name.starts_with("domicile-logs-") && name.ends_with(".txt"),
        "{name}"
    );
    assert!(std::fs::read_to_string(&file)
        .unwrap()
        .contains("err: said"));
}

#[test]
fn export_logs_without_the_compositor_still_exports_and_says_titles_may_show() {
    // A desktop whose compositor is down is when its logs are wanted most.
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("logs.txt");
    let logs = || Ok(vec![engine_said("gone")]);
    let Response::ExportedLogs { unhidden, .. } = reply_to(
        &format!(
            "{{\"type\":\"export_logs\",\"to\":{{\"file\":{:?}}},\"redact\":true}}",
            file.display().to_string()
        ),
        &Desktop {
            logs: &logs,
            windows: &|| Err("the compositor is not running".to_string()),
            displays: &|| Err("the compositor is not running".to_string()),
            inputs: &|| Err("the compositor is not running".to_string()),
            log_levels: &LogLevels::default,
            ..nothing_dialed()
        },
    ) else {
        panic!("the logs are exported anyway");
    };
    assert_eq!(
        unhidden.as_deref(),
        Some("the window titles were not read, so they may show: the compositor is not running")
    );
    assert!(std::fs::read_to_string(&file)
        .unwrap()
        .contains("err: gone"));
}

#[test]
fn export_logs_that_cannot_be_read_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let logs = || Err("journalctl is not installed".to_string());
    assert_eq!(
        reply_to(
            &format!(
                "{{\"type\":\"export_logs\",\"to\":{{\"file\":{:?}}},\"redact\":true}}",
                dir.path().join("logs.txt").display().to_string()
            ),
            &Desktop {
                logs: &logs,
                ..nothing_dialed()
            },
        ),
        Response::Refused {
            why: "cannot read the logs: journalctl is not installed".to_string()
        }
    );
}

/// Windows the user's keyboard is in `n1` of, agent 3's in `n2`, which
/// agent 3 holds.
fn two_keyboards() -> Vec<ListedWindow> {
    let window = |id: &str| ListedWindow {
        id: id.to_string(),
        kind: WindowKind::Native,
        ..titled(id)
    };
    vec![
        ListedWindow {
            focused: true,
            ..window("n1")
        },
        ListedWindow {
            held_by: Some("agent-3".to_string()),
            focused_by: Some("agent-3".to_string()),
            ..window("n2")
        },
        window("n3"),
    ]
}

#[test]
fn the_focused_window_is_whoever_drives_its_keyboard() {
    let windows = two_keyboards();
    assert_eq!(
        focused_window(&windows, None).map(|window| &*window.id),
        Ok("n1")
    );
    assert_eq!(
        focused_window(&windows, Some(3)).map(|window| &*window.id),
        Ok("n2")
    );
    assert!(focused_window(&windows, Some(4)).is_err());
    assert!(focused_window(&[], None).is_err());
}

#[test]
fn closing_with_no_window_closes_the_drivers_focus_and_an_agent_only_its_own() {
    let closed = RefCell::new(Vec::new());
    let desktop = Desktop {
        windows: &|| Ok(two_keyboards()),
        browser_layouts: &|| Ok(Vec::new()),
        act_on_window: &|id, act| {
            closed.borrow_mut().push((id.to_string(), act));
            Ok(())
        },
        ..nothing_dialed()
    };
    let close = |line: &str| reply_to(line, &desktop);
    assert_eq!(
        close("{\"type\":\"act_on_window\",\"act\":\"close\"}"),
        Response::Done
    );
    assert_eq!(
        close("{\"type\":\"act_on_window\",\"act\":\"close\",\"agent\":3}"),
        Response::Done
    );
    assert!(matches!(
        close("{\"type\":\"act_on_window\",\"id\":\"n3\",\"act\":\"close\",\"agent\":3}"),
        Response::Refused { why } if why.contains("doesn't hold window n3")
    ));
    assert_eq!(
        *closed.borrow(),
        [
            ("n1".to_string(), WindowAct::Close),
            ("n2".to_string(), WindowAct::Close)
        ]
    );
}

/// The shell, not the compositor, shows and closes a browser window, so the
/// engine asks its page, as the shell's close does. A private one too: closing
/// reads nothing of it.
#[test]
fn closing_a_browser_window_asks_the_engine() {
    let asked = RefCell::new(Vec::new());
    let desktop = Desktop {
        windows: &three_windows,
        browser_layouts: &|| Ok(Vec::new()),
        status: &|| status(false),
        act_on_window: &|_, _| panic!("the compositor closes only native windows"),
        devtools: &|window, agent, method, params| {
            asked.borrow_mut().push((
                window.to_string(),
                agent,
                method.to_string(),
                params.clone(),
            ));
            Ok(serde_json::json!({}))
        },
        ..nothing_dialed()
    };
    for id in [
        "Xy7pQ2mN8vB4cZ1kL6tR9wF3hD5sJ0gE",
        "aU2iO9pE4rT7yW1qZ5xC8vB3nM6lK0jH",
    ] {
        assert_eq!(
            reply_to(
                &format!("{{\"type\":\"act_on_window\",\"id\":\"{id}\",\"act\":\"close\"}}"),
                &desktop
            ),
            Response::Done
        );
    }
    assert_eq!(
        *asked.borrow(),
        [
            (
                "3".to_string(),
                None,
                "Domicile.close".to_string(),
                serde_json::json!({})
            ),
            (
                "7".to_string(),
                None,
                "Domicile.close".to_string(),
                serde_json::json!({})
            )
        ]
    );
    assert_eq!(
        reply_to(
            "{\"type\":\"act_on_window\",\"id\":\"Xy7pQ2mN8vB4cZ1kL6tR9wF3hD5sJ0gE\",\"act\":\"close\"}",
            &Desktop {
                status: &|| status(true),
                ..desktop
            }
        ),
        Response::Refused {
            why: "the desktop is locked".to_string()
        }
    );
}

/// The shell shows a browser window, so the engine asks it, as an extension
/// focusing its tab does. A private one too: focusing reads nothing of it.
#[test]
fn focusing_a_browser_window_asks_the_engine() {
    let asked = RefCell::new(Vec::new());
    let desktop = Desktop {
        windows: &three_windows,
        status: &|| status(false),
        act_on_window: &|_, _| panic!("the compositor focuses only native windows"),
        devtools: &|window, agent, method, _| {
            asked
                .borrow_mut()
                .push(format!("{method} {window} {agent:?}"));
            Ok(serde_json::json!({}))
        },
        ..nothing_dialed()
    };
    let focus = |id: &str, desktop: &Desktop| {
        reply_to(
            &format!("{{\"type\":\"act_on_window\",\"id\":\"{id}\",\"act\":\"focus\"}}"),
            desktop,
        )
    };
    assert_eq!(focus(MAIL, &desktop), Response::Done);
    assert_eq!(
        focus("aU2iO9pE4rT7yW1qZ5xC8vB3nM6lK0jH", &desktop),
        Response::Done
    );
    assert_eq!(
        *asked.borrow(),
        ["Domicile.focus 3 None", "Domicile.focus 7 None"]
    );
    assert_eq!(
        focus(
            MAIL,
            &Desktop {
                status: &|| status(true),
                ..desktop
            }
        ),
        Response::Refused {
            why: "the desktop is locked".to_string()
        }
    );
}

/// A shell gives the user's keyboard to no window an agent holds, and says
/// nothing.
#[test]
fn focusing_a_window_an_agent_uses_says_why_not() {
    assert_eq!(
        reply_to(
            r#"{"type":"act_on_window","id":"n2","act":"focus"}"#,
            &Desktop {
                windows: &|| Ok(two_keyboards()),
                ..nothing_dialed()
            },
        ),
        Response::Refused {
            why: "agent-3 is using window n2: take it over on the window, or stop the agent \
                  with domicile stop-agent 3"
                .to_string()
        }
    );
}

/// `three_windows`' first browser window, window 3 in the engine.
const MAIL: &str = "Xy7pQ2mN8vB4cZ1kL6tR9wF3hD5sJ0gE";

const TYPE_INTO_MAIL: &str = r#"{"type":"emulate","input":[{"kind":"text","text":"hi"}],"window":"Xy7pQ2mN8vB4cZ1kL6tR9wF3hD5sJ0gE"}"#;

/// The user's keyboard is in a browser window once the engine says its page is
/// focused and no native window has the keyboard. Keys sent before go to the
/// window they are leaving.
#[test]
fn input_into_a_named_browser_window_waits_for_the_keyboard() {
    let done = RefCell::new(Vec::new());
    let looks = Cell::new(0);
    let desktop = Desktop {
        // The native window keeps the keyboard for the first look after the
        // page is focused.
        windows: &|| {
            three_windows().map(|windows| {
                windows
                    .into_iter()
                    .map(|window| ListedWindow {
                        focused: window.focused && looks.get() < 2,
                        ..window
                    })
                    .collect()
            })
        },
        browser_layouts: &|| {
            looks.set(looks.get() + 1);
            Ok(vec![BrowserWindowLayout {
                id: "3".to_string(),
                focused: true,
                width: None,
                height: None,
                pid: None,
            }])
        },
        status: &|| status(false),
        devtools: &|window, _, method, _| {
            done.borrow_mut().push(format!("{method} {window}"));
            Ok(serde_json::json!({}))
        },
        emulate: &|input, agent| {
            done.borrow_mut()
                .push(format!("{input:?} {agent:?} after {} looks", looks.get()));
            Ok(())
        },
        ..nothing_dialed()
    };
    assert_eq!(reply_to(TYPE_INTO_MAIL, &desktop), Response::Done);
    assert_eq!(
        *done.borrow(),
        [
            "Domicile.focus 3".to_string(),
            "[Text { text: \"hi\" }] None after 3 looks".to_string(),
        ]
    );
}

#[test]
fn input_into_a_browser_window_the_shell_does_not_focus_is_refused() {
    let desktop = Desktop {
        windows: &three_windows,
        browser_layouts: &|| Ok(Vec::new()),
        status: &|| status(false),
        devtools: &|_, _, _, _| Ok(serde_json::json!({})),
        focus_within: Duration::ZERO,
        ..nothing_dialed()
    };
    assert_eq!(
        reply_to(TYPE_INTO_MAIL, &desktop),
        Response::Refused {
            why: format!("the shell didn't give window {MAIL} the keyboard")
        }
    );
}

/// The user's keyboard leaves a browser window's page a little after the
/// compositor gives it to a native window. Keys sent before go to the page.
#[test]
fn input_into_a_named_window_waits_for_the_keyboard_to_leave_a_page() {
    let done = RefCell::new(Vec::new());
    let looks = Cell::new(0);
    let desktop = Desktop {
        windows: &three_windows,
        browser_layouts: &|| {
            looks.set(looks.get() + 1);
            Ok(vec![BrowserWindowLayout {
                id: "3".to_string(),
                focused: looks.get() < 3,
                width: None,
                height: None,
                pid: None,
            }])
        },
        emulate: &|input, agent| {
            done.borrow_mut()
                .push(format!("{input:?} {agent:?} after {} looks", looks.get()));
            Ok(())
        },
        ..nothing_dialed()
    };
    assert_eq!(
        reply_to(
            r#"{"type":"emulate","input":[{"kind":"text","text":"hi"}],"window":"n2"}"#,
            &desktop
        ),
        Response::Done
    );
    assert_eq!(
        *done.borrow(),
        [
            "[Focus { window: \"n2\" }] None after 0 looks",
            "[Text { text: \"hi\" }] None after 3 looks",
        ]
    );
}

#[test]
fn input_into_a_named_window_focuses_it_first() {
    let done = RefCell::new(Vec::new());
    let desktop = Desktop {
        windows: &three_windows,
        browser_layouts: &|| Ok(Vec::new()),
        emulate: &|input, agent| {
            done.borrow_mut().push(format!("{input:?} {agent:?}"));
            Ok(())
        },
        ..nothing_dialed()
    };
    let text = "[{\"kind\":\"text\",\"text\":\"hi\"}]";
    let into = |agent: &str| {
        reply_to(
            &format!("{{\"type\":\"emulate\",\"input\":{text},\"window\":\"n2\"{agent}}}"),
            &desktop,
        )
    };
    assert_eq!(into(""), Response::Done);
    assert_eq!(into(",\"agent\":3"), Response::Done);
    assert_eq!(
        *done.borrow(),
        [
            "[Focus { window: \"n2\" }] None".to_string(),
            "[Text { text: \"hi\" }] None".to_string(),
            "[Focus { window: \"n2\" }, Text { text: \"hi\" }] Some(3)".to_string(),
        ]
    );
}

/// A flag set to a value other than the one the engine started with.
fn a_flag() -> EngineFlag {
    EngineFlag {
        id: "overlay-scrollbars".to_string(),
        name: "Overlay Scrollbars".to_string(),
        description: "Scrollbars over the page.".to_string(),
        options: vec!["Default".to_string(), "Enabled".to_string()],
        chosen: 1,
        running: 0,
        on: Some(false),
        text: None,
        running_text: None,
        unavailable: None,
    }
}

#[test]
fn a_desktop_asked_for_flags_asks_the_engine() {
    let listed = EngineFlags {
        flags: vec![a_flag()],
        left_out: false,
    };
    let answered = reply_to(
        "{\"type\":\"engine_flags\"}",
        &Desktop {
            engine_flags: &|| Ok(listed.clone()),
            ..nothing_dialed()
        },
    );

    assert_eq!(answered, Response::EngineFlags(listed));
}

#[test]
fn a_desktop_told_to_set_a_flag_tells_the_engine_and_passes_on_its_refusal() {
    let told = RefCell::new(None);
    let line = "{\"type\":\"set_engine_flag\",\"flag\":\"overlay-scrollbars\",\"option\":1}";
    let answered = reply_to(
        line,
        &Desktop {
            set_engine_flag: &|choice| {
                told.replace(Some(choice.clone()));
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    assert_eq!(
        told.take(),
        Some(FlagChoice {
            flag: "overlay-scrollbars".to_string(),
            option: 1,
            text: None,
        })
    );
    assert_eq!(answered, Response::Stored);
    assert_eq!(
        reply_to(
            line,
            &Desktop {
                set_engine_flag: &|_| Err("it is locked".to_string()),
                ..nothing_dialed()
            },
        ),
        Response::Refused {
            why: "it is locked".to_string(),
        }
    );
}

#[test]
fn a_desktop_told_to_reset_the_flags_tells_the_engine() {
    let told = RefCell::new(false);
    let answered = reply_to(
        "{\"type\":\"reset_engine_flags\"}",
        &Desktop {
            reset_engine_flags: &|| {
                told.replace(true);
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    assert!(told.take());
    assert_eq!(answered, Response::Stored);
}

#[test]
fn a_desktop_told_to_restart_its_engine_has_the_supervisor_do_it() {
    let told = RefCell::new(false);
    let answered = reply_to(
        "{\"type\":\"restart_engine\"}",
        &Desktop {
            restart_engine: &|| {
                told.replace(true);
                Ok(())
            },
            ..nothing_dialed()
        },
    );

    assert!(told.take());
    assert_eq!(answered, Response::Done);
}

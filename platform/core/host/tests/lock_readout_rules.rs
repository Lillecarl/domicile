//! The rules every lock readout list must pass, and the calls no list can
//! hold. See `docs/architecture/LOCK-READOUTS-FROM-THE-SHELL.md`.

use domicile_host::lock_screen_readouts::{refused_to, Readouts, MOST_CHOICES, MOST_ENTRIES};
use domicile_protocol::{Bus, LockReadout, SystemRequest};
use serde_json::{json, Value};

fn entry(value: Value) -> LockReadout {
    serde_json::from_value(value).expect("an entry the protocol reads")
}

/// The rule that refuses a list of `entries`, or `None` when it passes.
fn refusal(entries: Vec<Value>) -> Option<String> {
    Readouts::checked(entries.into_iter().map(entry).collect())
        .err()
        .map(|refused| refused.to_string())
}

fn passes(value: Value) {
    assert_eq!(refusal(vec![value.clone()]), None, "{value}");
}

fn refused(value: Value, because: &str) {
    match refusal(vec![value.clone()]) {
        Some(why) => assert!(why.contains(because), "{value}: {why}"),
        None => panic!("{value} passed; it should be refused for {because:?}"),
    }
}

fn call(destination: Value, interface: &str, member: &str) -> Value {
    json!({"call": {"bus": "session", "destination": destination, "path": "/",
                    "interface": interface, "member": member, "signature": "", "body": []}})
}

fn spawn(argv: Value) -> Value {
    json!({"spawn": {"argv": argv}})
}

mod grammar {
    use super::*;

    #[test]
    fn a_destination_is_a_well_known_name_or_a_family_of_them() {
        passes(call(
            json!({"is": "org.example.Player"}),
            "org.example.Player",
            "Play",
        ));
        refused(
            call(json!("name"), "org.example.Player", "Play"),
            "`is` or `under`",
        );
        refused(
            call(json!({"is": ":1.42"}), "org.example.Player", "Play"),
            "well-known",
        );
        refused(
            call(json!({"under": "org."}), "org.example.Player", "Play"),
            "too wide",
        );
        refused(
            call(
                json!({"under": "org.example"}),
                "org.example.Player",
                "Play",
            ),
            "ends in `.`",
        );
        passes(call(
            json!({"under": "org.mpris.MediaPlayer2."}),
            "org.mpris.MediaPlayer2.Player",
            "PlayPause",
        ));
    }

    #[test]
    fn a_family_that_reaches_a_denied_service_is_refused() {
        refused(
            call(json!({"under": "org.freedesktop."}), "org.example.X", "Y"),
            "org.freedesktop.login1",
        );
        refused(
            call(
                json!({"under": "org.freedesktop.portal.Desktop."}),
                "org.example.X",
                "Y",
            ),
            "portal",
        );
    }

    #[test]
    fn every_exact_string_has_its_field_s_syntax() {
        let bad_path = json!({"call": {"bus": "session", "destination": {"is": "org.example.X"},
            "path": "/org/*", "interface": "org.example.X", "member": "Y", "signature": ""}});
        refused(bad_path, "object path");
        refused(
            call(
                json!({"is": "org.example.X"}),
                "org.example.X',sender='x",
                "Y",
            ),
            "interface name",
        );
        refused(
            call(json!({"is": "org.example.X"}), "org.example.X", "Y,Z"),
            "member name",
        );
        let quoted = json!({"match": {"bus": "session", "sender": "org.example.X',path='/",
                                       "path": "/"}});
        refused(quoted, "well-known");
    }

    #[test]
    fn a_body_bounds_only_strings_and_whole_numbers() {
        let with = |signature: &str, body: Value| {
            json!({"call": {"bus": "session", "destination": {"is": "org.example.X"}, "path": "/",
                            "interface": "org.example.X", "member": "Y",
                            "signature": signature, "body": body}})
        };
        passes(with("su", json!(["name", {"whole": 100}])));
        refused(with("as", json!(["name"])), "not 'a'");
        refused(with("v", json!(["name"])), "not 'v'");
        refused(with("(s)", json!(["name"])), "not '('");
        refused(with("b", json!([{"is": "true"}])), "not 'b'");
        refused(with("ss", json!(["name"])), "takes 2 arguments");
        refused(with("y", json!([{"whole": 256}])), "at most 255");
        refused(with("s", json!([{"whole": 1}])), "no `whole`");
        refused(with("u", json!(["name"])), "takes `whole`");
        refused(
            with("s", json!([{"under": "org.example."}])),
            "only a destination",
        );
    }

    #[test]
    fn a_match_on_the_system_bus_names_its_sender() {
        refused(
            json!({"match": {"bus": "system", "path": "/org/bluez"}}),
            "names its sender",
        );
        refused(
            json!({"match": {"bus": "session", "member": "Changed"}}),
            "a sender, or a path and an interface",
        );
        // Every signal on the path, from any service, the Secret Service's too.
        refused(
            json!({"match": {"bus": "session", "path": "/org/freedesktop/secrets"}}),
            "a sender, or a path and an interface",
        );
        passes(
            json!({"match": {"bus": "session", "path": "/org/mpris/MediaPlayer2",
                                 "interface": "org.freedesktop.DBus.Properties"}}),
        );
        passes(json!({"match": {"bus": "system", "sender": "org.bluez"}}));
    }

    #[test]
    fn a_spawn_runs_a_named_program_with_free_text_only_after_double_dash() {
        passes(spawn(
            json!([{"is": "pactl"}, {"is": "--"}, {"is": "set-sink-volume"}, "name",
                             {"whole": 98304}]),
        ));
        refused(
            spawn(json!([{"is": "pactl"}, {"is": "set-sink-volume"}, "name"])),
            "after a `--`",
        );
        refused(spawn(json!(["name"])), "program is `is`");
        refused(
            spawn(json!([{"one_of": ["pactl", "wpctl"]}])),
            "program is `is`",
        );
        refused(spawn(json!([{"is": "/usr/bin/pactl"}])), "no `/`");
        refused(spawn(json!([])), "runs a program");
        refused(
            spawn(json!([{"is": "pactl"}, {"under": "org.example."}])),
            "only a destination",
        );
    }

    #[test]
    fn a_spawn_sets_only_the_locale_and_time_zone() {
        let with = |env: Value| json!({"spawn": {"argv": [{"is": "pactl"}], "env": env}});
        passes(with(json!({"LC_ALL": "C", "LANG": "C.UTF-8", "TZ": "UTC"})));
        refused(
            with(json!({"LD_PRELOAD": "/tmp/evil.so"})),
            "not LD_PRELOAD",
        );
        refused(with(json!({"PATH": "/tmp"})), "not PATH");
    }

    #[test]
    fn no_cwd_or_stdin_can_be_written() {
        let cwd = json!({"spawn": {"argv": [{"is": "pactl"}], "cwd": "/tmp"}});
        assert!(serde_json::from_value::<LockReadout>(cwd).is_err());
        let stdin = json!({"spawn": {"argv": [{"is": "pactl"}], "stdin": true}});
        assert!(serde_json::from_value::<LockReadout>(stdin).is_err());
    }

    #[test]
    fn a_list_and_a_one_of_are_bounded() {
        let pactl = spawn(json!([{"is": "pactl"}]));
        assert_eq!(refusal(vec![pactl.clone(); MOST_ENTRIES]), None);
        let too_many = refusal(vec![pactl; MOST_ENTRIES + 1]).expect("too many entries");
        assert!(too_many.contains("at most 256"), "{too_many}");
        let choices: Vec<String> = (0..=MOST_CHOICES).map(|n| n.to_string()).collect();
        refused(
            spawn(json!([{"is": "pactl"}, {"one_of": choices}])),
            "at most 64",
        );
        refused(
            spawn(json!([{"is": "pactl"}, {"one_of": []}])),
            "at least one",
        );
    }

    #[test]
    fn a_refusal_names_the_entry() {
        let why = refusal(vec![
            spawn(json!([{"is": "pactl"}])),
            spawn(json!([{"is": "sh"}, {"is": "-c"}])),
        ])
        .expect("refused");
        assert!(why.starts_with("lock readout 1:"), "{why}");
    }
}

mod denied {
    use super::*;

    #[test]
    fn logind_only_sets_the_brightness() {
        let brightness = json!({"call": {"bus": "system",
            "destination": {"is": "org.freedesktop.login1"},
            "path": "/org/freedesktop/login1/session/auto",
            "interface": "org.freedesktop.login1.Session", "member": "SetBrightness",
            "signature": "ssu", "body": [{"is": "backlight"}, "name", {"whole": 100}]}});
        passes(brightness);
        for (interface, member) in [
            ("org.freedesktop.login1.Session", "Unlock"),
            ("org.freedesktop.login1.Manager", "UnlockSession"),
            ("org.freedesktop.login1.Seat", "SwitchTo"),
            ("org.freedesktop.DBus.Properties", "GetAll"),
        ] {
            refused(
                call(json!({"is": "org.freedesktop.login1"}), interface, member),
                "no list can call",
            );
        }
        refused(
            call(
                json!({"is": "org.example.Shim"}),
                "org.freedesktop.login1.Session",
                "Unlock",
            ),
            "no list can hold",
        );
    }

    #[test]
    fn the_secrets_portals_flatpak_and_systemd_are_refused() {
        for service in [
            "org.freedesktop.secrets",
            "org.freedesktop.systemd1",
            "org.freedesktop.Flatpak",
            "org.freedesktop.portal.Desktop",
            "org.freedesktop.impl.portal.desktop.domicile",
        ] {
            refused(
                call(json!({"is": service}), "org.example.X", "Y"),
                "no list can call",
            );
        }
        for interface in [
            "org.freedesktop.Secret.Service",
            "org.freedesktop.portal.Screenshot",
            "org.freedesktop.impl.portal.Access",
            "org.freedesktop.systemd1.Manager",
        ] {
            refused(
                call(json!({"is": "org.example.X"}), interface, "Y"),
                "no list can hold",
            );
        }
    }

    #[test]
    fn the_bus_answers_only_which_names_it_has() {
        for member in ["ListNames", "GetNameOwner", "NameHasOwner"] {
            passes(call(
                json!({"is": "org.freedesktop.DBus"}),
                "org.freedesktop.DBus",
                member,
            ));
        }
        refused(
            call(
                json!({"is": "org.freedesktop.DBus"}),
                "org.freedesktop.DBus",
                "StartServiceByName",
            ),
            "no list can call",
        );
        refused(
            call(
                json!({"is": "org.freedesktop.DBus"}),
                "org.freedesktop.DBus",
                "UpdateActivationEnvironment",
            ),
            "no list can call",
        );
        passes(
            json!({"match": {"bus": "session", "sender": "org.freedesktop.DBus",
                                 "interface": "org.freedesktop.DBus", "member": "NameOwnerChanged"}}),
        );
        refused(
            json!({"match": {"bus": "session", "sender": "org.freedesktop.DBus"}}),
            "no list can hear",
        );
    }

    #[test]
    fn programs_that_run_programs_are_refused() {
        for program in [
            "sh",
            "bash",
            "python3",
            "python3.12",
            "env",
            "systemd-run",
            "busctl",
            "kitty",
            "domicile",
            "xdg-open",
        ] {
            refused(spawn(json!([{"is": program}])), "runs other programs");
        }
        passes(spawn(json!([{"is": "udevadm"}])));
    }

    #[test]
    fn an_owner_is_judged_by_every_name_it_owns() {
        let keyring = ["org.gnome.keyring", "org.freedesktop.secrets"];
        assert!(refused_to(
            keyring.into_iter(),
            "org.gnome.keyring.InternalUnsupportedGuiltRiddenInterface",
            "ChangeWithMasterPassword"
        ));
        assert!(!refused_to(
            ["org.mpris.MediaPlayer2.spotify"].into_iter(),
            "org.mpris.MediaPlayer2.Player",
            "PlayPause"
        ));
        let logind = ["org.freedesktop.login1"];
        assert!(!refused_to(
            logind.into_iter(),
            "org.freedesktop.login1.Session",
            "SetBrightness"
        ));
        assert!(refused_to(
            logind.into_iter(),
            "org.freedesktop.login1.Session",
            "Unlock"
        ));
    }
}

mod who_sets_the_list {
    use domicile_host::system::{locked_out, reach, refused_to_an_app, Reach};
    use domicile_protocol::{HostMessage, SystemErrorKind, SystemReply, SystemRequest};

    use super::Readouts;

    fn refused_as(message: Option<HostMessage>) -> Option<SystemErrorKind> {
        match message {
            Some(HostMessage::SystemReply {
                reply: SystemReply::Failed { error },
                ..
            }) => Some(error.kind),
            _ => None,
        }
    }

    #[test]
    fn only_a_shell_while_unlocked() {
        let set = SystemRequest::SetLockReadouts { readouts: vec![] };
        assert_eq!(
            refused_as(refused_to_an_app(1, &set)),
            Some(SystemErrorKind::PermissionDenied)
        );
        assert_eq!(reach(&set, &Readouts::none()), Reach::Acts);
        assert_eq!(
            refused_as(locked_out(1, &set)),
            Some(SystemErrorKind::Locked)
        );
    }
}

mod admitted {
    use super::*;

    fn readouts(value: Value) -> Readouts {
        Readouts::checked(vec![entry(value)]).expect("a list that passes")
    }

    fn play(destination: &str) -> SystemRequest {
        SystemRequest::DbusCall {
            bus: Bus::Session,
            destination: destination.into(),
            path: "/org/mpris/MediaPlayer2".into(),
            interface: "org.mpris.MediaPlayer2.Player".into(),
            member: "PlayPause".into(),
            signature: "".into(),
            body: "[]".into(),
        }
    }

    #[test]
    fn under_admits_each_name_below_its_prefix() {
        let list = readouts(json!({"call": {"bus": "session",
            "destination": {"under": "org.mpris.MediaPlayer2."},
            "path": "/org/mpris/MediaPlayer2", "interface": "org.mpris.MediaPlayer2.Player",
            "member": "PlayPause", "signature": ""}}));
        assert!(list.admit(&play("org.mpris.MediaPlayer2.spotify")));
        assert!(list.admit(&play("org.mpris.MediaPlayer2.firefox.instance_1_42")));
        assert!(!list.admit(&play("org.mpris.MediaPlayer2.")));
        assert!(!list.admit(&play("org.mpris.MediaPlayer2")));
        assert!(!list.admit(&play(":1.42")));
        assert!(!list.admit(&play("org.mpris.MediaPlayer3.spotify")));
    }

    #[test]
    fn whole_admits_numbers_up_to_its_bound() {
        let list = readouts(spawn(
            json!([{"is": "pactl"}, {"is": "--"}, {"whole": 98304}]),
        ));
        let pactl = |arg: &str| SystemRequest::Spawn {
            argv: vec!["pactl".into(), "--".into(), arg.into()],
            cwd: None,
            env: Default::default(),
            stdin: false,
            terminal: None,
        };
        assert!(list.admit(&pactl("98304")));
        assert!(list.admit(&pactl("0")));
        assert!(!list.admit(&pactl("98305")));
        assert!(!list.admit(&pactl("4000000000")));
        assert!(!list.admit(&pactl("99999999999999999999999")));
        assert!(!list.admit(&pactl("-1")));
        assert!(!list.admit(&pactl("+5")));
    }
}

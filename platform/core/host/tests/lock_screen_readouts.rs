//! The system calls a locked desktop still runs, so a lock screen can show the
//! battery, brightness, volume, Bluetooth, what plays and a phone call: each
//! call the libraries record sending, and the near misses that stay refused.

use std::collections::BTreeMap;
use std::fs;

use domicile_host::system::{reach, Reach};
use domicile_protocol::{Bus, SystemRequest};

const UPOWER: &str = "org.freedesktop.UPower";
const DISPLAY_DEVICE: &str = "/org/freedesktop/UPower/devices/DisplayDevice";
const PROPERTIES: &str = "org.freedesktop.DBus.Properties";
const LOGIND: &str = "org.freedesktop.login1";
const SESSION: &str = "/org/freedesktop/login1/session/auto";
const BLUEZ: &str = "org.bluez";

/// `@domicile-desktop/system-battery`'s read of the battery.
fn battery_read() -> SystemRequest {
    SystemRequest::DbusCall {
        bus: Bus::System,
        destination: UPOWER.into(),
        path: DISPLAY_DEVICE.into(),
        interface: PROPERTIES.into(),
        member: "GetAll".into(),
        signature: "s".into(),
        body: r#"["org.freedesktop.UPower.Device"]"#.into(),
    }
}

/// `@domicile-desktop/system-battery`'s watch of the battery.
fn battery_watch() -> SystemRequest {
    SystemRequest::DbusMatch {
        bus: Bus::System,
        sender: Some(UPOWER.into()),
        path: Some(DISPLAY_DEVICE.into()),
        interface: Some(PROPERTIES.into()),
        member: Some("PropertiesChanged".into()),
    }
}

/// `@domicile-desktop/system-backlight`'s brightness setter.
fn set_brightness(body: &str) -> SystemRequest {
    SystemRequest::DbusCall {
        bus: Bus::System,
        destination: LOGIND.into(),
        path: SESSION.into(),
        interface: "org.freedesktop.login1.Session".into(),
        member: "SetBrightness".into(),
        signature: "ssu".into(),
        body: body.into(),
    }
}

/// `@domicile-desktop/system-bluetooth`'s read of the adapters and devices.
fn bluetooth_read() -> SystemRequest {
    bluez(
        "/",
        "org.freedesktop.DBus.ObjectManager",
        "GetManagedObjects",
        "",
        "[]",
    )
}

/// `@domicile-desktop/system-bluetooth`'s watch of BlueZ.
fn bluetooth_watch() -> SystemRequest {
    SystemRequest::DbusMatch {
        bus: Bus::System,
        sender: Some(BLUEZ.into()),
        path: None,
        interface: None,
        member: None,
    }
}

/// A call to BlueZ on the system bus.
fn bluez(path: &str, interface: &str, member: &str, signature: &str, body: &str) -> SystemRequest {
    SystemRequest::DbusCall {
        bus: Bus::System,
        destination: BLUEZ.into(),
        path: path.into(),
        interface: interface.into(),
        member: member.into(),
        signature: signature.into(),
        body: body.into(),
    }
}

fn spawn(argv: &[&str], env: &[(&str, &str)]) -> SystemRequest {
    SystemRequest::Spawn {
        argv: argv.iter().map(|arg| arg.to_string()).collect(),
        cwd: None,
        env: env
            .iter()
            .map(|(name, value)| (name.to_string(), value.to_string()))
            .collect::<BTreeMap<_, _>>(),
        stdin: false,
    }
}

/// `@domicile-desktop/system-audio` runs `pactl` in the C locale.
fn pactl(args: &[&str]) -> SystemRequest {
    let argv: Vec<&str> = std::iter::once("pactl")
        .chain(args.iter().copied())
        .collect();
    spawn(&argv, &[("LC_ALL", "C")])
}

/// The calls the libraries' tests record them sending; see
/// `platform/core/protocol/wire/README.md`.
const RECORDED: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../protocol/wire/lock-screen-readouts.jsonl"
);

#[derive(serde::Deserialize)]
struct Recorded {
    library: String,
    request: SystemRequest,
}

#[test]
fn every_call_the_libraries_send_is_a_readout() {
    let recorded = fs::read_to_string(RECORDED).expect("the recorded readouts");
    let mut libraries = Vec::new();
    for line in recorded.lines() {
        let Recorded { library, request } = serde_json::from_str(line).expect("a recorded call");
        assert_eq!(reach(&request), Reach::Readout, "{library}: {line}");
        libraries.push(library);
    }
    libraries.dedup();
    assert_eq!(
        libraries,
        [
            "system-battery",
            "system-backlight",
            "system-audio",
            "system-bluetooth",
            "system-media"
        ]
    );
}

/// Why a request is a near miss, and the change that makes it one.
type Miss<T> = (&'static str, fn(&mut T));

/// A [`SystemRequest::DbusCall`]'s fields, to change one.
struct Call {
    bus: Bus,
    destination: String,
    path: String,
    member: String,
    body: String,
}

/// `request`, a D-Bus call, with `change` made to it.
fn changed(request: SystemRequest, change: fn(&mut Call)) -> SystemRequest {
    let SystemRequest::DbusCall {
        bus,
        destination,
        path,
        interface,
        member,
        signature,
        body,
    } = request
    else {
        panic!("not a D-Bus call");
    };
    let mut call = Call {
        bus,
        destination,
        path,
        member,
        body,
    };
    change(&mut call);
    SystemRequest::DbusCall {
        bus: call.bus,
        destination: call.destination,
        path: call.path,
        interface,
        member: call.member,
        signature,
        body: call.body,
    }
}

/// A [`SystemRequest::DbusMatch`]'s fields, to change one.
struct Match {
    bus: Bus,
    sender: Option<String>,
    member: Option<String>,
}

/// `request`, a D-Bus match, with `change` made to it.
fn matching(request: SystemRequest, change: fn(&mut Match)) -> SystemRequest {
    let SystemRequest::DbusMatch {
        bus,
        sender,
        path,
        interface,
        member,
    } = request
    else {
        panic!("not a D-Bus match");
    };
    let mut watch = Match {
        bus,
        sender,
        member,
    };
    change(&mut watch);
    SystemRequest::DbusMatch {
        bus: watch.bus,
        sender: watch.sender,
        path,
        interface,
        member: watch.member,
    }
}

mod battery {
    use super::*;

    #[test]
    fn a_read_of_anything_else_on_the_bus_is_not() {
        let misses: [Miss<Call>; 5] = [
            ("session bus", |call| call.bus = Bus::Session),
            ("other service", |call| {
                call.destination = "org.example.Evil".into()
            }),
            ("other device", |call| {
                call.path = "/org/freedesktop/UPower/devices/battery_BAT0".into();
            }),
            ("other member", |call| call.member = "Set".into()),
            ("other interface's properties", |call| {
                call.body = r#"["org.freedesktop.UPower"]"#.into();
            }),
        ];
        for (why, change) in misses {
            assert_eq!(
                reach(&changed(battery_read(), change)),
                Reach::Acts,
                "{why}"
            );
        }
    }

    #[test]
    fn a_match_on_more_than_the_battery_is_not() {
        let misses: [Miss<Match>; 3] = [
            ("session bus", |watch| watch.bus = Bus::Session),
            ("any sender", |watch| watch.sender = None),
            ("any member", |watch| watch.member = None),
        ];
        for (why, change) in misses {
            assert_eq!(
                reach(&matching(battery_watch(), change)),
                Reach::Acts,
                "{why}"
            );
        }
    }
}

mod ambient_light {
    use super::*;

    fn claim() -> SystemRequest {
        SystemRequest::DbusCall {
            bus: Bus::System,
            destination: "net.hadess.SensorProxy".into(),
            path: "/net/hadess/SensorProxy".into(),
            interface: "net.hadess.SensorProxy".into(),
            member: "ClaimLight".into(),
            signature: "".into(),
            body: "[]".into(),
        }
    }

    #[test]
    fn claiming_another_sensor_is_not() {
        let misses: [Miss<Call>; 3] = [
            ("the proximity sensor", |call| {
                call.member = "ClaimProximity".into()
            }),
            ("the compass", |call| {
                call.path = "/net/hadess/SensorProxy/Compass".into()
            }),
            ("other service", |call| {
                call.destination = "org.example.Evil".into()
            }),
        ];
        assert_eq!(reach(&claim()), Reach::Readout);
        for (why, change) in misses {
            assert_eq!(reach(&changed(claim(), change)), Reach::Acts, "{why}");
        }
    }
}

mod brightness {
    use super::*;

    #[test]
    fn setting_another_kind_of_light_is_not() {
        assert_eq!(
            reach(&set_brightness(r#"["leds","input3::capslock",1]"#)),
            Reach::Acts
        );
        assert_eq!(
            reach(&set_brightness(r#"["backlight","",1]"#)),
            Reach::Acts,
            "no device"
        );
        let setter = || set_brightness(r#"["backlight","intel_backlight",120]"#);
        let misses: [Miss<Call>; 2] = [
            ("another session", |call| {
                call.path = "/org/freedesktop/login1/session/c2".into();
            }),
            ("another member", |call| call.member = "Terminate".into()),
        ];
        for (why, change) in misses {
            assert_eq!(reach(&changed(setter(), change)), Reach::Acts, "{why}");
        }
    }

    #[test]
    fn no_udevadm_is() {
        // `watch_devices` hears the backlight's uevents instead.
        assert_eq!(
            reach(&spawn(
                &[
                    "udevadm",
                    "monitor",
                    "--kernel",
                    "--subsystem-match=backlight"
                ],
                &[]
            )),
            Reach::Acts
        );
        assert_eq!(reach(&spawn(&["udevadm", "trigger"], &[])), Reach::Acts);
    }

    #[test]
    fn its_device_watch_reads_the_kernel() {
        assert_eq!(
            reach(&SystemRequest::WatchDevices {
                subsystems: vec!["backlight".into()]
            }),
            Reach::ReadsTheKernel
        );
    }
}

mod audio {
    use super::*;

    #[test]
    fn anything_else_pactl_does_is_not() {
        for args in [
            &["-f", "json", "list", "sinks"][..],
            &["load-module", "module-null-sink"],
            &["--", "set-sink-volume", "alsa_output.pci", "+5%"],
            &["--", "set-sink-volume", "alsa_output.pci", ""],
            &["set-sink-volume", "alsa_output.pci", "65536"],
            &["--", "set-sink-mute", "alsa_output.pci", "toggle"],
            &["--", "set-sink-mute", "", "1"],
            &["--", "set-source-mute", "alsa_input.pci", "0"],
            &["--", "set-default-sink", "alsa_output.pci"],
            &["--", "set-card-profile", "alsa_card.sound", "off"],
            &["--", "set-card-profile", "alsa_card.sound", "pro-audio"],
            &[
                "--",
                "set-card-profile",
                "alsa_card.sound",
                "Voice Call (Earpiece, Mic)",
            ],
            &["--", "set-card-profile", "", "HiFi (Mic, Speaker)"],
            &["set-card-profile", "alsa_card.sound", "HiFi (Mic, Speaker)"],
        ] {
            assert_eq!(reach(&pactl(args)), Reach::Acts, "{args:?}");
        }
    }

    #[test]
    fn a_call_moves_between_the_earpiece_and_the_loudspeaker() {
        for profile in ["HiFi (Earpiece, Mic)", "HiFi (Mic, Speaker)"] {
            let request = pactl(&["--", "set-card-profile", "alsa_card.sound", profile]);
            assert_eq!(reach(&request), Reach::Readout, "{profile}");
        }
    }

    /// The meters record what plays or a microphone; the lock screen shows
    /// none.
    #[test]
    fn a_meter_is_not() {
        assert_eq!(
            reach(&spawn(
                &["parec", "--raw", "--device=alsa_input.pci"],
                &[("LC_ALL", "C")]
            )),
            Reach::Acts
        );
    }
}

mod bluetooth {
    use super::*;

    /// Power, scanning, pairing and connecting change the desk.
    #[test]
    fn a_call_that_changes_bluetooth_is_not() {
        let adapter = "/org/bluez/hci0";
        let device = "/org/bluez/hci0/dev_00_11_22_33_44_55";
        let power = r#"["org.bluez.Adapter1","Powered",{"signature":"b","value":true}]"#;
        for (why, request) in [
            ("power", bluez(adapter, PROPERTIES, "Set", "ssv", power)),
            (
                "scan",
                bluez(adapter, "org.bluez.Adapter1", "StartDiscovery", "", "[]"),
            ),
            ("pair", bluez(device, "org.bluez.Device1", "Pair", "", "[]")),
            (
                "connect",
                bluez(device, "org.bluez.Device1", "Connect", "", "[]"),
            ),
        ] {
            assert_eq!(reach(&request), Reach::Acts, "{why}");
        }
    }

    #[test]
    fn a_read_of_anything_else_on_the_bus_is_not() {
        let misses: [Miss<Call>; 4] = [
            ("session bus", |call| call.bus = Bus::Session),
            ("other service", |call| {
                call.destination = "org.example.Evil".into()
            }),
            ("other path", |call| call.path = "/org/bluez".into()),
            ("other member", |call| call.member = "GetInterfaces".into()),
        ];
        for (why, change) in misses {
            assert_eq!(
                reach(&changed(bluetooth_read(), change)),
                Reach::Acts,
                "{why}"
            );
        }
    }

    #[test]
    fn a_match_on_more_than_bluez_is_not() {
        let misses: [Miss<Match>; 2] = [
            ("session bus", |watch| watch.bus = Bus::Session),
            ("any sender", |watch| watch.sender = None),
        ];
        for (why, change) in misses {
            assert_eq!(
                reach(&matching(bluetooth_watch(), change)),
                Reach::Acts,
                "{why}"
            );
        }
    }
}

mod media {
    use super::*;

    const MPV: &str = "org.mpris.MediaPlayer2.mpv";
    const PLAYER: &str = "org.mpris.MediaPlayer2.Player";
    const BUS_DAEMON: &str = "org.freedesktop.DBus";

    /// A call to `destination`'s MPRIS object on the session bus.
    fn mpris(
        destination: &str,
        interface: &str,
        member: &str,
        signature: &str,
        body: &str,
    ) -> SystemRequest {
        SystemRequest::DbusCall {
            bus: Bus::Session,
            destination: destination.into(),
            path: "/org/mpris/MediaPlayer2".into(),
            interface: interface.into(),
            member: member.into(),
            signature: signature.into(),
            body: body.into(),
        }
    }

    fn read(destination: &str) -> SystemRequest {
        mpris(
            destination,
            PROPERTIES,
            "GetAll",
            "s",
            &format!(r#"["{PLAYER}"]"#),
        )
    }

    #[test]
    fn a_name_that_is_not_a_player_is_not() {
        assert_eq!(reach(&read(MPV)), Reach::Readout);
        assert_eq!(
            reach(&read("org.mpris.MediaPlayer2.chromium.instance4711")),
            Reach::Readout
        );
        for name in [
            "org.example.Evil",
            "org.mpris.MediaPlayer2",
            "org.mpris.MediaPlayer2.",
            "org.mpris.MediaPlayer2.mpv.",
            "org.mpris.MediaPlayer2..mpv",
            "org.mpris.MediaPlayer2.4mpv",
            "org.mpris.MediaPlayer2.mpv',eavesdrop='true",
            ":1.42",
        ] {
            assert_eq!(reach(&read(name)), Reach::Acts, "{name}");
        }
        let long = format!("org.mpris.MediaPlayer2.{}", "a".repeat(240));
        assert_eq!(reach(&read(&long)), Reach::Acts, "longer than 255 bytes");
    }

    #[test]
    fn a_read_of_anything_else_is_not() {
        let misses: [Miss<Call>; 4] = [
            ("system bus", |call| call.bus = Bus::System),
            ("other path", |call| call.path = "/".into()),
            ("other member", |call| call.member = "Get".into()),
            ("other interface's properties", |call| {
                call.body = r#"["org.freedesktop.DBus.Peer"]"#.into();
            }),
        ];
        for (why, change) in misses {
            assert_eq!(reach(&changed(read(MPV), change)), Reach::Acts, "{why}");
        }
    }

    /// Play, pause and skip are what media keys do; the rest change more.
    #[test]
    fn a_control_beyond_play_pause_and_skip_is_not() {
        for member in ["PlayPause", "Next", "Previous"] {
            assert_eq!(
                reach(&mpris(MPV, PLAYER, member, "", "[]")),
                Reach::Readout,
                "{member}"
            );
        }
        for (why, request) in [
            ("seek", mpris(MPV, PLAYER, "Seek", "x", "[10000000]")),
            (
                "set position",
                mpris(MPV, PLAYER, "SetPosition", "ox", r#"["/track",0]"#),
            ),
            (
                "open a URI",
                mpris(MPV, PLAYER, "OpenUri", "s", r#"["file:///etc/passwd"]"#),
            ),
            (
                "quit",
                mpris(MPV, "org.mpris.MediaPlayer2", "Quit", "", "[]"),
            ),
            (
                "raise",
                mpris(MPV, "org.mpris.MediaPlayer2", "Raise", "", "[]"),
            ),
            (
                "set volume",
                mpris(
                    MPV,
                    PROPERTIES,
                    "Set",
                    "ssv",
                    r#"["org.mpris.MediaPlayer2.Player","Volume",{"signature":"d","value":1}]"#,
                ),
            ),
        ] {
            assert_eq!(reach(&request), Reach::Acts, "{why}");
        }
    }

    #[test]
    fn another_call_to_the_bus_is_not() {
        let list = || SystemRequest::DbusCall {
            bus: Bus::Session,
            destination: BUS_DAEMON.into(),
            path: "/org/freedesktop/DBus".into(),
            interface: BUS_DAEMON.into(),
            member: "ListNames".into(),
            signature: "".into(),
            body: "[]".into(),
        };
        assert_eq!(reach(&list()), Reach::Readout);
        let misses: [Miss<Call>; 2] = [
            ("system bus", |call| call.bus = Bus::System),
            ("another member", |call| {
                call.member = "GetConnectionUnixProcessID".into()
            }),
        ];
        for (why, change) in misses {
            assert_eq!(reach(&changed(list(), change)), Reach::Acts, "{why}");
        }
    }

    #[test]
    fn a_match_on_more_than_names_or_players_is_not() {
        let names = || SystemRequest::DbusMatch {
            bus: Bus::Session,
            sender: Some(BUS_DAEMON.into()),
            path: Some("/org/freedesktop/DBus".into()),
            interface: Some(BUS_DAEMON.into()),
            member: Some("NameOwnerChanged".into()),
        };
        let players = || SystemRequest::DbusMatch {
            bus: Bus::Session,
            sender: None,
            path: Some("/org/mpris/MediaPlayer2".into()),
            interface: None,
            member: None,
        };
        assert_eq!(reach(&names()), Reach::Readout);
        assert_eq!(reach(&players()), Reach::Readout);
        // The system bus's names too, for a service that stops and starts.
        assert_eq!(
            reach(&matching(names(), |watch| watch.bus = Bus::System)),
            Reach::Readout
        );
        let misses: [Miss<Match>; 2] = [
            ("any sender", |watch| watch.sender = None),
            ("any member", |watch| watch.member = None),
        ];
        for (why, change) in misses {
            assert_eq!(reach(&matching(names(), change)), Reach::Acts, "{why}");
        }
        let misses: [Miss<Match>; 2] = [
            ("system bus", |watch| watch.bus = Bus::System),
            ("one sender", |watch| {
                watch.sender = Some("org.freedesktop.Notifications".into())
            }),
        ];
        for (why, change) in misses {
            assert_eq!(reach(&matching(players(), change)), Reach::Acts, "{why}");
        }
        let anywhere = SystemRequest::DbusMatch {
            bus: Bus::Session,
            sender: None,
            path: None,
            interface: None,
            member: None,
        };
        assert_eq!(reach(&anywhere), Reach::Acts, "every signal on the bus");
    }
}

/// What a spawn runs with, beyond its argv.
mod spawning {
    use super::*;

    #[test]
    fn another_environment_directory_or_stdin_is_not_a_readout() {
        let subscribe = || pactl(&["-f", "json", "subscribe"]);
        let with = |change: fn(&mut SystemRequest)| {
            let mut request = subscribe();
            change(&mut request);
            reach(&request)
        };
        assert_eq!(
            with(|request| {
                if let SystemRequest::Spawn { env, .. } = request {
                    env.insert("LD_PRELOAD".into(), "/tmp/evil.so".into());
                }
            }),
            Reach::Acts
        );
        assert_eq!(
            with(|request| {
                if let SystemRequest::Spawn { env, .. } = request {
                    env.clear();
                }
            }),
            Reach::Acts
        );
        assert_eq!(
            with(|request| {
                if let SystemRequest::Spawn { cwd, .. } = request {
                    *cwd = Some("/tmp".into());
                }
            }),
            Reach::Acts
        );
        assert_eq!(
            with(|request| {
                if let SystemRequest::Spawn { stdin, .. } = request {
                    *stdin = true;
                }
            }),
            Reach::Acts
        );
    }

    #[test]
    fn a_program_named_by_path_is_not_a_readout() {
        assert_eq!(
            reach(&spawn(
                &["/tmp/pactl", "-f", "json", "info"],
                &[("LC_ALL", "C")]
            )),
            Reach::Acts
        );
    }
}

mod imsd_calls {
    use super::*;

    const IMSD: &str = "net.catcrafts.IMS1";

    fn imsd(interface: &str, member: &str, signature: &str, body: &str) -> SystemRequest {
        SystemRequest::DbusCall {
            bus: Bus::System,
            destination: IMSD.into(),
            path: "/net/catcrafts/IMS1".into(),
            interface: interface.into(),
            member: member.into(),
            signature: signature.into(),
            body: body.into(),
        }
    }

    fn hears(interface: Option<&str>) -> SystemRequest {
        SystemRequest::DbusMatch {
            bus: Bus::System,
            sender: Some(IMSD.into()),
            path: Some("/net/catcrafts/IMS1".into()),
            interface: interface.map(Into::into),
            member: None,
        }
    }

    #[test]
    fn what_a_call_card_reads_and_does_is_a_readout() {
        let calls = [
            imsd(IMSD, "GetCalls", "", "[]"),
            imsd(IMSD, "Accept", "s", r#"["ims-call-2"]"#),
            imsd(IMSD, "HangUp", "s", r#"["ims-call-2"]"#),
            hears(Some(IMSD)),
        ];
        for call in calls {
            assert_eq!(reach(&call), Reach::Readout, "{call:?}");
        }
    }

    #[test]
    fn dialling_tones_texts_and_the_owners_number_are_not() {
        let misses = [
            ("dialling", imsd(IMSD, "Dial", "s", r#"["112"]"#)),
            ("tones", imsd(IMSD, "SendDtmf", "ss", r#"["ims-call-2","1"]"#)),
            ("the owner's number", imsd(IMSD, "GetStatus", "", "[]")),
            ("a call with no name", imsd(IMSD, "Accept", "s", r#"[""]"#)),
            ("two calls", imsd(IMSD, "HangUp", "s", r#"["a","b"]"#)),
            ("texts", hears(Some("net.catcrafts.IMS1.Messaging"))),
            ("every signal, texts among them", hears(None)),
        ];
        for (why, request) in misses {
            assert_eq!(reach(&request), Reach::Acts, "{why}");
        }
    }
}

mod call_audio {
    use super::*;

    const CALL_AUDIO: &str = "org.mobian_project.CallAudio";

    fn callaudiod(interface: &str, member: &str, signature: &str, body: &str) -> SystemRequest {
        SystemRequest::DbusCall {
            bus: Bus::Session,
            destination: CALL_AUDIO.into(),
            path: "/org/mobian_project/CallAudio".into(),
            interface: interface.into(),
            member: member.into(),
            signature: signature.into(),
            body: body.into(),
        }
    }

    fn hears(sender: Option<&str>) -> SystemRequest {
        SystemRequest::DbusMatch {
            bus: Bus::Session,
            sender: sender.map(Into::into),
            path: Some("/org/mobian_project/CallAudio".into()),
            interface: Some(PROPERTIES.into()),
            member: Some("PropertiesChanged".into()),
        }
    }

    #[test]
    fn where_a_call_plays_is_a_readout() {
        let calls = [
            callaudiod(CALL_AUDIO, "SelectMode", "u", "[1]"),
            callaudiod(CALL_AUDIO, "SelectMode", "u", "[0]"),
            callaudiod(CALL_AUDIO, "EnableSpeaker", "b", "[true]"),
            callaudiod(
                PROPERTIES,
                "GetAll",
                "s",
                r#"["org.mobian_project.CallAudio"]"#,
            ),
            hears(Some(CALL_AUDIO)),
        ];
        for call in calls {
            assert_eq!(reach(&call), Reach::Readout, "{call:?}");
        }
    }

    #[test]
    fn the_microphone_and_anything_else_is_not() {
        let misses = [
            (
                "unmuting",
                callaudiod(CALL_AUDIO, "MuteMic", "b", "[false]"),
            ),
            ("muting", callaudiod(CALL_AUDIO, "MuteMic", "b", "[true]")),
            (
                "a number for a flag",
                callaudiod(CALL_AUDIO, "EnableSpeaker", "b", "[1]"),
            ),
            (
                "a negative mode",
                callaudiod(CALL_AUDIO, "SelectMode", "u", "[-1]"),
            ),
            (
                "another's properties",
                callaudiod(PROPERTIES, "GetAll", "s", r#"["org.example"]"#),
            ),
            ("any sender", hears(None)),
        ];
        for (why, request) in misses {
            assert_eq!(reach(&request), Reach::Acts, "{why}");
        }
        let elsewhere: [Miss<Call>; 2] = [
            ("other service", |call| {
                call.destination = "org.example.Evil".into()
            }),
            ("system bus", |call| call.bus = Bus::System),
        ];
        for (why, change) in elsewhere {
            let request = changed(callaudiod(CALL_AUDIO, "SelectMode", "u", "[1]"), change);
            assert_eq!(reach(&request), Reach::Acts, "{why}");
        }
    }
}

mod phone_calls {
    use super::*;

    const MODEM_MANAGER: &str = "org.freedesktop.ModemManager1";
    const CALL: &str = "org.freedesktop.ModemManager1.Call";
    const VOICE: &str = "org.freedesktop.ModemManager1.Modem.Voice";

    fn modem_manager(
        path: &str,
        interface: &str,
        member: &str,
        signature: &str,
        body: &str,
    ) -> SystemRequest {
        SystemRequest::DbusCall {
            bus: Bus::System,
            destination: MODEM_MANAGER.into(),
            path: path.into(),
            interface: interface.into(),
            member: member.into(),
            signature: signature.into(),
            body: body.into(),
        }
    }

    fn accept(path: &str) -> SystemRequest {
        modem_manager(path, CALL, "Accept", "", "[]")
    }

    #[test]
    fn what_a_call_card_reads_and_does_is_a_readout() {
        let calls = [
            modem_manager(
                "/org/freedesktop/ModemManager1",
                "org.freedesktop.DBus.ObjectManager",
                "GetManagedObjects",
                "",
                "[]",
            ),
            modem_manager(
                "/org/freedesktop/ModemManager1/Modem/0",
                VOICE,
                "ListCalls",
                "",
                "[]",
            ),
            modem_manager(
                "/org/freedesktop/ModemManager1/Call/3",
                PROPERTIES,
                "GetAll",
                "s",
                r#"["org.freedesktop.ModemManager1.Call"]"#,
            ),
            accept("/org/freedesktop/ModemManager1/Call/12"),
            modem_manager(
                "/org/freedesktop/ModemManager1/Call/12",
                CALL,
                "Hangup",
                "",
                "[]",
            ),
            SystemRequest::DbusMatch {
                bus: Bus::System,
                sender: Some(MODEM_MANAGER.into()),
                path: None,
                interface: None,
                member: None,
            },
        ];
        for call in calls {
            assert_eq!(reach(&call), Reach::Readout, "{call:?}");
        }
    }

    #[test]
    fn text_messages_dialling_and_tones_are_not() {
        let misses = [
            (
                "the texts",
                modem_manager(
                    "/org/freedesktop/ModemManager1/Modem/0",
                    "org.freedesktop.ModemManager1.Modem.Messaging",
                    "List",
                    "",
                    "[]",
                ),
            ),
            (
                "a text",
                modem_manager(
                    "/org/freedesktop/ModemManager1/SMS/4",
                    PROPERTIES,
                    "GetAll",
                    "s",
                    r#"["org.freedesktop.ModemManager1.Sms"]"#,
                ),
            ),
            (
                "dialling",
                modem_manager(
                    "/org/freedesktop/ModemManager1/Modem/0",
                    VOICE,
                    "CreateCall",
                    "a{sv}",
                    r#"[{"number":{"signature":"s","value":"112"}}]"#,
                ),
            ),
            (
                "starting a call",
                modem_manager(
                    "/org/freedesktop/ModemManager1/Call/1",
                    CALL,
                    "Start",
                    "",
                    "[]",
                ),
            ),
            (
                "tones",
                modem_manager(
                    "/org/freedesktop/ModemManager1/Call/1",
                    CALL,
                    "SendDtmf",
                    "s",
                    r#"["1"]"#,
                ),
            ),
            (
                "deleting a call",
                modem_manager(
                    "/org/freedesktop/ModemManager1/Modem/0",
                    VOICE,
                    "DeleteCall",
                    "o",
                    r#"["/org/freedesktop/ModemManager1/Call/1"]"#,
                ),
            ),
            (
                "a modem's other properties through a call's path",
                modem_manager(
                    "/org/freedesktop/ModemManager1/Call/1",
                    PROPERTIES,
                    "GetAll",
                    "s",
                    r#"["org.freedesktop.ModemManager1.Modem"]"#,
                ),
            ),
        ];
        for (why, request) in misses {
            assert_eq!(reach(&request), Reach::Acts, "{why}");
        }
    }

    #[test]
    fn a_call_is_one_numbered_object() {
        let misses: [Miss<Call>; 8] = [
            ("no number", |call| {
                call.path = "/org/freedesktop/ModemManager1/Call".into()
            }),
            ("an empty number", |call| {
                call.path = "/org/freedesktop/ModemManager1/Call/".into()
            }),
            ("a deeper object", |call| {
                call.path = "/org/freedesktop/ModemManager1/Call/1/2".into()
            }),
            ("a name, not a number", |call| {
                call.path = "/org/freedesktop/ModemManager1/Call/x".into()
            }),
            ("more digits than a u32", |call| {
                call.path = "/org/freedesktop/ModemManager1/Call/12345678901".into()
            }),
            ("a sibling of the calls", |call| {
                call.path = "/org/freedesktop/ModemManager1/Calls/1".into()
            }),
            ("other service", |call| {
                call.destination = "org.example.Evil".into()
            }),
            ("session bus", |call| call.bus = Bus::Session),
        ];
        for (why, change) in misses {
            assert_eq!(
                reach(&changed(
                    accept("/org/freedesktop/ModemManager1/Call/1"),
                    change
                )),
                Reach::Acts,
                "{why}"
            );
        }
    }

    #[test]
    fn a_match_on_more_than_modem_manager_is_not() {
        let watch = SystemRequest::DbusMatch {
            bus: Bus::System,
            sender: Some(MODEM_MANAGER.into()),
            path: None,
            interface: None,
            member: None,
        };
        let misses: [Miss<Match>; 2] = [
            ("any sender", |watch| watch.sender = None),
            ("session bus", |watch| watch.bus = Bus::Session),
        ];
        for (why, change) in misses {
            assert_eq!(
                reach(&matching(watch.clone(), change)),
                Reach::Acts,
                "{why}"
            );
        }
    }
}

mod plugd {
    use super::*;

    const POWER: &str = "dev.lillecarl.plugd.Power";
    const PATH: &str = "/dev/lillecarl/plugd/power";

    fn plugd(
        destination: &str,
        path: &str,
        interface: &str,
        member: &str,
        body: &str,
    ) -> SystemRequest {
        SystemRequest::DbusCall {
            bus: Bus::System,
            destination: destination.into(),
            path: path.into(),
            interface: interface.into(),
            member: member.into(),
            signature: if body == "[]" { "" } else { "s" }.into(),
            body: body.into(),
        }
    }

    fn read() -> SystemRequest {
        plugd(
            POWER,
            PATH,
            PROPERTIES,
            "GetAll",
            r#"["dev.lillecarl.plugd.Power1"]"#,
        )
    }

    fn watch() -> SystemRequest {
        SystemRequest::DbusMatch {
            bus: Bus::System,
            sender: Some(POWER.into()),
            path: None,
            interface: None,
            member: None,
        }
    }

    #[test]
    fn the_battery_estimate_and_its_signals_are_a_readout() {
        for request in [read(), watch()] {
            assert_eq!(reach(&request), Reach::Readout, "{request:?}");
        }
    }

    #[test]
    fn power_bank_discharge_and_the_card_readers_are_not() {
        let misses = [
            (
                "power bank mode",
                plugd(
                    POWER,
                    PATH,
                    "dev.lillecarl.plugd.Power1",
                    "StartPowerBank",
                    "[]",
                ),
            ),
            (
                "a discharge",
                plugd(
                    POWER,
                    PATH,
                    "dev.lillecarl.plugd.Power1",
                    "StopDischarge",
                    "[]",
                ),
            ),
            (
                "the NFC plugin",
                plugd(
                    "dev.lillecarl.plugd.Nfc",
                    "/dev/lillecarl/plugd/nfc",
                    PROPERTIES,
                    "GetAll",
                    r#"["dev.lillecarl.plugd.Nfc1"]"#,
                ),
            ),
            (
                "another interface",
                plugd(
                    POWER,
                    PATH,
                    PROPERTIES,
                    "GetAll",
                    r#"["dev.lillecarl.plugd.Nfc1"]"#,
                ),
            ),
            (
                "another object",
                plugd(
                    POWER,
                    "/dev/lillecarl/plugd",
                    PROPERTIES,
                    "GetAll",
                    r#"["dev.lillecarl.plugd.Power1"]"#,
                ),
            ),
        ];
        for (why, request) in misses {
            assert_eq!(reach(&request), Reach::Acts, "{why}");
        }
        let misses: [Miss<Match>; 3] = [
            ("any sender", |watch| watch.sender = None),
            ("the NFC plugin", |watch| {
                watch.sender = Some("dev.lillecarl.plugd.Nfc".into())
            }),
            ("session bus", |watch| watch.bus = Bus::Session),
        ];
        for (why, change) in misses {
            assert_eq!(reach(&matching(watch(), change)), Reach::Acts, "{why}");
        }
    }
}

mod key_tap {
    use super::*;

    const FEEDBACK: &str = "org.sigxcpu.Feedback";
    const PATH: &str = "/org/sigxcpu/Feedback";

    fn tap(bus: Bus, member: &str, signature: &str, body: &str) -> SystemRequest {
        SystemRequest::DbusCall {
            bus,
            destination: FEEDBACK.into(),
            path: PATH.into(),
            interface: FEEDBACK.into(),
            member: member.into(),
            signature: signature.into(),
            body: body.into(),
        }
    }

    const SIGNATURE: &str = "ssa{sv}i";

    #[test]
    fn a_pin_pad_key_tap_is_a_readout() {
        let request = tap(
            Bus::Session,
            "TriggerFeedback",
            SIGNATURE,
            r#"["org.domicile.Lock","button-pressed",{},-1]"#,
        );
        assert_eq!(reach(&request), Reach::Readout);
    }

    #[test]
    fn a_cable_plug_buzz_is_a_readout() {
        for event in ["power-plug", "power-unplug"] {
            let body = format!(r#"["org.domicile.Phone","{event}",{{}},-1]"#);
            let request = tap(Bus::Session, "TriggerFeedback", SIGNATURE, &body);
            assert_eq!(reach(&request), Reach::Readout, "{event}");
        }
    }

    #[test]
    fn a_call_rings_until_it_is_ended() {
        let ring = r#"["org.domicile.Phone","phone-incoming-call",{},0]"#;
        let request = tap(Bus::Session, "TriggerFeedback", SIGNATURE, ring);
        assert_eq!(reach(&request), Reach::Readout, "the ring");
        let request = tap(Bus::Session, "EndFeedback", "u", "[7]");
        assert_eq!(reach(&request), Reach::Readout, "its end");
    }

    #[test]
    fn an_end_names_one_event_by_its_number() {
        let misses = [
            ("no number", "u", "[]"),
            ("two numbers", "u", "[7,8]"),
            ("a negative number", "u", "[-1]"),
            ("a text", "u", r#"["7"]"#),
            ("another signature", "s", "[7]"),
        ];
        for (why, signature, body) in misses {
            let request = tap(Bus::Session, "EndFeedback", signature, body);
            assert_eq!(reach(&request), Reach::Acts, "{why}");
        }
        let request = tap(Bus::System, "EndFeedback", "u", "[7]");
        assert_eq!(reach(&request), Reach::Acts, "system bus");
    }

    #[test]
    fn the_phone_shell_buzzes_for_nothing_else() {
        let misses = [
            ("a ring that ends by itself", "phone-incoming-call", "{}", "-1"),
            ("another call event", "phone-outgoing-busy", "{}", "0"),
            ("repeated until ended", "power-plug", "{}", "0"),
            ("hints", "power-unplug", r#"{"profile":{"t":"s","v":"full"}}"#, "-1"),
        ];
        for (why, event, hints, timeout) in misses {
            let body = format!(r#"["org.domicile.Phone","{event}",{hints},{timeout}]"#);
            let request = tap(Bus::Session, "TriggerFeedback", SIGNATURE, &body);
            assert_eq!(reach(&request), Reach::Acts, "{why}");
        }
        let as_the_lock = r#"["org.domicile.Lock","power-plug",{},-1]"#;
        let request = tap(Bus::Session, "TriggerFeedback", SIGNATURE, as_the_lock);
        assert_eq!(reach(&request), Reach::Acts, "as the lock");
    }

    #[test]
    fn every_other_feedback_acts() {
        let misses = [
            ("a ring", r#"["org.domicile.Lock","phone-incoming-call",{},0]"#),
            ("repeated until ended", r#"["org.domicile.Lock","button-pressed",{},0]"#),
            ("a long timeout", r#"["org.domicile.Lock","button-pressed",{},60]"#),
            ("another app", r#"["org.domicile.Phone","button-pressed",{},-1]"#),
            (
                "hints",
                r#"["org.domicile.Lock","button-pressed",{"profile":{"t":"s","v":"full"}},-1]"#,
            ),
            ("a list for hints", r#"["org.domicile.Lock","button-pressed",[],-1]"#),
            ("a text timeout", r#"["org.domicile.Lock","button-pressed",{},"-1"]"#),
            ("one value short", r#"["org.domicile.Lock","button-pressed",{}]"#),
        ];
        for (why, body) in misses {
            let request = tap(Bus::Session, "TriggerFeedback", SIGNATURE, body);
            assert_eq!(reach(&request), Reach::Acts, "{why}");
        }
        let body = r#"["org.domicile.Lock","button-pressed",{},-1]"#;
        let elsewhere = [
            ("system bus", tap(Bus::System, "TriggerFeedback", SIGNATURE, body)),
            ("another member", tap(Bus::Session, "EndFeedback", SIGNATURE, body)),
            ("another signature", tap(Bus::Session, "TriggerFeedback", "ssa{sv}u", body)),
        ];
        for (why, request) in elsewhere {
            assert_eq!(reach(&request), Reach::Acts, "{why}");
        }
    }
}

//! The lists the `system-*` libraries export for a lock screen: each passes
//! the rules, admits each call its library records sending, and refuses the
//! near misses.

use std::collections::BTreeMap;
use std::fs;

use domicile_host::lock_screen_readouts::Readouts;
use domicile_host::system::{self, Reach};
use domicile_protocol::{Bus, LockReadout, SystemRequest};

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

const UDEVADM: [&str; 4] = [
    "udevadm",
    "monitor",
    "--kernel",
    "--subsystem-match=backlight",
];

/// The calls the libraries' tests record them sending; see
/// `platform/core/protocol/wire/README.md`.
const RECORDED: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../protocol/wire/lock-screen-readouts.jsonl"
);

/// The list each library exports; see `platform/core/protocol/wire/README.md`.
const LISTS: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../protocol/wire/lock-screen-readout-lists.jsonl"
);

#[derive(serde::Deserialize)]
struct Recorded {
    library: String,
    request: SystemRequest,
}

#[derive(serde::Deserialize)]
struct Exported {
    library: String,
    readouts: Vec<LockReadout>,
}

fn exported() -> Vec<Exported> {
    fs::read_to_string(LISTS)
        .expect("the exported lists")
        .lines()
        .map(|line| serde_json::from_str(line).expect("an exported list"))
        .collect()
}

/// Every library's list, as a shell that shows all four sends it.
fn sdk() -> Readouts {
    let all = exported()
        .into_iter()
        .flat_map(|list| list.readouts)
        .collect();
    Readouts::checked(all).expect("the SDK's lists pass the rules")
}

/// What `request` reaches on a desktop locked with [`sdk`]'s list.
fn reach(request: &SystemRequest) -> Reach {
    system::reach(request, &sdk())
}

#[test]
fn each_library_list_passes_the_rules() {
    for Exported { library, readouts } in exported() {
        if let Err(refused) = Readouts::checked(readouts) {
            panic!("{library}: {refused}");
        }
    }
}

#[test]
fn every_call_a_library_sends_is_in_its_own_list() {
    let lists: BTreeMap<String, Readouts> = exported()
        .into_iter()
        .map(|list| (list.library, Readouts::checked(list.readouts).unwrap()))
        .collect();
    let recorded = fs::read_to_string(RECORDED).expect("the recorded readouts");
    let mut libraries = Vec::new();
    for line in recorded.lines() {
        let Recorded { library, request } = serde_json::from_str(line).expect("a recorded call");
        let list = lists
            .get(&library)
            .unwrap_or_else(|| panic!("{library} exports no list"));
        assert_eq!(
            system::reach(&request, list),
            Reach::Readout,
            "{library}: {line}"
        );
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

#[test]
fn with_no_list_nothing_is_a_readout() {
    let recorded = fs::read_to_string(RECORDED).expect("the recorded readouts");
    for line in recorded.lines() {
        let Recorded { request, .. } = serde_json::from_str(line).expect("a recorded call");
        assert_eq!(
            system::reach(&request, &Readouts::none()),
            Reach::Acts,
            "{line}"
        );
    }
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
    fn another_udevadm_is_not() {
        assert_eq!(
            reach(&spawn(
                &["udevadm", "monitor", "--kernel", "--subsystem-match=input"],
                &[]
            )),
            Reach::Acts
        );
        assert_eq!(reach(&spawn(&["udevadm", "trigger"], &[])), Reach::Acts);
        assert_eq!(
            reach(&spawn(&[&UDEVADM[..], &["--udev"]].concat(), &[])),
            Reach::Acts,
            "an extra argument"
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
        ] {
            assert_eq!(reach(&pactl(args)), Reach::Acts, "{args:?}");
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
        assert_eq!(
            reach(&spawn(&UDEVADM, &[("LC_ALL", "C")])),
            Reach::Acts,
            "udevadm runs with no changes to its environment"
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

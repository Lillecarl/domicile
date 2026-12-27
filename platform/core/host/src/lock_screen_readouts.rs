//! The system calls a locked desktop still runs, so a lock screen can show the
//! battery and Bluetooth, adjust the brightness and volume, and show and
//! control what plays, and the brightness follows the room.
//!
//! [`READOUTS`] lists each call that `@domicile-desktop/system-battery`,
//! `system-backlight`, `system-audio`, `system-bluetooth` and `system-media`
//! make, and a phone shell's PIN pad's key taps, field by field. Anything else
//! is refused while locked. See `docs/LOCK.md`.
//!
//! `platform/core/protocol/wire/lock-screen-readouts.jsonl` records the
//! calls the libraries send; their tests and this crate's check against it.

use std::collections::BTreeMap;

use domicile_protocol::{Bus, SystemRequest};
use serde_json::Value as Json;

const UPOWER: &str = "org.freedesktop.UPower";
const DISPLAY_DEVICE: &str = "/org/freedesktop/UPower/devices/DisplayDevice";
const PROPERTIES: &str = "org.freedesktop.DBus.Properties";
const BLUEZ: &str = "org.bluez";
const SENSOR_PROXY: &str = "net.hadess.SensorProxy";
const SENSORS: &str = "/net/hadess/SensorProxy";
const BUS_DAEMON: &str = "org.freedesktop.DBus";
const BUS_PATH: &str = "/org/freedesktop/DBus";
const MPRIS: &str = "org.mpris.MediaPlayer2";
const MPRIS_PLAYER: &str = "org.mpris.MediaPlayer2.Player";
const MPRIS_PATH: &str = "/org/mpris/MediaPlayer2";
/// Every MPRIS player's bus name starts with this.
const PLAYERS: &str = "org.mpris.MediaPlayer2.";
const FEEDBACK: &str = "org.sigxcpu.Feedback";
const FEEDBACK_PATH: &str = "/org/sigxcpu/Feedback";

/// One word of an argv, or one value of a D-Bus body.
#[derive(Clone, Copy)]
enum Word {
    Is(&'static str),
    OneOf(&'static [&'static str]),
    /// Any non-empty string.
    Name,
    /// A whole number: ASCII digits in an argv, an unsigned integer in a body.
    Whole,
    /// A well-known bus name that starts with this prefix and has at least one
    /// more element. See [`is_name_elements`].
    Under(&'static str),
    /// An empty dictionary in a body, such as hints left out. Never an argv word.
    NoEntries,
    /// This signed integer in a body. Never an argv word.
    Int(i64),
}

/// A call a lock screen's readouts make.
enum Readout {
    Call {
        bus: Bus,
        destination: Word,
        path: &'static str,
        interface: &'static str,
        member: &'static str,
        signature: &'static str,
        body: &'static [Word],
    },
    /// A match. Each field must equal the request's; `None` matches only a
    /// request that leaves the field out.
    Match {
        bus: Bus,
        sender: Option<&'static str>,
        path: Option<&'static str>,
        interface: Option<&'static str>,
        member: Option<&'static str>,
    },
    /// A process from `PATH` with no `cwd` or `stdin`, run with exactly `env`.
    Spawn {
        argv: &'static [Word],
        env: &'static [(&'static str, &'static str)],
    },
}

/// `pactl`'s environment: `system-audio` reads its output in the C locale.
const C_LOCALE: &[(&str, &str)] = &[("LC_ALL", "C")];

/// Every call a locked desktop runs. A system bus call names its service, and
/// a spawn runs from `PATH`, so a page names no service or program of its own.
/// On the session bus, a call reaches only the bus itself, an MPRIS player, or
/// feedbackd for a PIN pad key's tap.
const READOUTS: &[Readout] = &[
    // The battery's charge. Reads UPower's combined device; changes nothing.
    Readout::Call {
        bus: Bus::System,
        destination: Word::Is(UPOWER),
        path: DISPLAY_DEVICE,
        interface: PROPERTIES,
        member: "GetAll",
        signature: "s",
        body: &[Word::Is("org.freedesktop.UPower.Device")],
    },
    // Changes to the battery's charge. Hears one service's one signal.
    Readout::Match {
        bus: Bus::System,
        sender: Some(UPOWER),
        path: Some(DISPLAY_DEVICE),
        interface: Some(PROPERTIES),
        member: Some("PropertiesChanged"),
    },
    // The system bus's names that come and go, so a service that stops or starts
    // again is seen. Hears every program that joins or leaves, and nothing they
    // say.
    Readout::Match {
        bus: Bus::System,
        sender: Some(BUS_DAEMON),
        path: Some(BUS_PATH),
        interface: Some(BUS_DAEMON),
        member: Some("NameOwnerChanged"),
    },
    // Sets a backlight, as the keyboard's brightness keys may. logind allows
    // only the session's own seat, and only a device that exists.
    Readout::Call {
        bus: Bus::System,
        destination: Word::Is("org.freedesktop.login1"),
        path: "/org/freedesktop/login1/session/auto",
        interface: "org.freedesktop.login1.Session",
        member: "SetBrightness",
        signature: "ssu",
        body: &[Word::Is("backlight"), Word::Name, Word::Whole],
    },
    // The ambient light sensor, for automatic brightness: iio-sensor-proxy's
    // properties, a claim that keeps it reading, and changes to them.
    Readout::Call {
        bus: Bus::System,
        destination: Word::Is(SENSOR_PROXY),
        path: SENSORS,
        interface: PROPERTIES,
        member: "GetAll",
        signature: "s",
        body: &[Word::Is(SENSOR_PROXY)],
    },
    Readout::Call {
        bus: Bus::System,
        destination: Word::Is(SENSOR_PROXY),
        path: SENSORS,
        interface: SENSOR_PROXY,
        member: "ClaimLight",
        signature: "",
        body: &[],
    },
    Readout::Match {
        bus: Bus::System,
        sender: Some(SENSOR_PROXY),
        path: Some(SENSORS),
        interface: Some(PROPERTIES),
        member: Some("PropertiesChanged"),
    },
    // The sound server's state, and its changes. Reads only.
    Readout::Spawn {
        argv: &[
            Word::Is("pactl"),
            Word::Is("-f"),
            Word::Is("json"),
            Word::OneOf(&["info", "list", "subscribe"]),
        ],
        env: C_LOCALE,
    },
    // An output's volume or mute, as the keyboard's volume keys may. `--` stops
    // the device name being read as an option. Inputs are left out: unmuting
    // a microphone would let a locked desktop record.
    Readout::Spawn {
        argv: &[
            Word::Is("pactl"),
            Word::Is("--"),
            Word::Is("set-sink-volume"),
            Word::Name,
            Word::Whole,
        ],
        env: C_LOCALE,
    },
    Readout::Spawn {
        argv: &[
            Word::Is("pactl"),
            Word::Is("--"),
            Word::Is("set-sink-mute"),
            Word::Name,
            Word::OneOf(&["0", "1"]),
        ],
        env: C_LOCALE,
    },
    // A phone plays a call on the earpiece or the loudspeaker, each a profile
    // of its card. Only these two: both have the microphone, so a switch
    // between them opens none, and `off` or another verb would leave the call
    // without sound.
    Readout::Spawn {
        argv: &[
            Word::Is("pactl"),
            Word::Is("--"),
            Word::Is("set-card-profile"),
            Word::Name,
            Word::OneOf(&["HiFi (Earpiece, Mic)", "HiFi (Mic, Speaker)"]),
        ],
        env: C_LOCALE,
    },
    // Bluetooth adapters, connected devices and their batteries. Reads BlueZ's
    // objects; pairing, connecting, power and scanning stay refused.
    Readout::Call {
        bus: Bus::System,
        destination: Word::Is(BLUEZ),
        path: "/",
        interface: "org.freedesktop.DBus.ObjectManager",
        member: "GetManagedObjects",
        signature: "",
        body: &[],
    },
    // Changes to them. Hears BlueZ's signals only.
    Readout::Match {
        bus: Bus::System,
        sender: Some(BLUEZ),
        path: None,
        interface: None,
        member: None,
    },
    // The session bus's names, to find the media players among them.
    Readout::Call {
        bus: Bus::Session,
        destination: Word::Is(BUS_DAEMON),
        path: BUS_PATH,
        interface: BUS_DAEMON,
        member: "ListNames",
        signature: "",
        body: &[],
    },
    // Names that come and go, so a player that starts or quits is seen.
    Readout::Match {
        bus: Bus::Session,
        sender: Some(BUS_DAEMON),
        path: Some(BUS_PATH),
        interface: Some(BUS_DAEMON),
        member: Some("NameOwnerChanged"),
    },
    // What a player plays: its name, track, status and position. Reads only.
    Readout::Call {
        bus: Bus::Session,
        destination: Word::Under(PLAYERS),
        path: MPRIS_PATH,
        interface: PROPERTIES,
        member: "GetAll",
        signature: "s",
        body: &[Word::OneOf(&[MPRIS, MPRIS_PLAYER])],
    },
    // Play or pause, next and previous, as the keyboard's media keys may.
    // Seeking, opening a URI and quitting stay refused.
    Readout::Call {
        bus: Bus::Session,
        destination: Word::Under(PLAYERS),
        path: MPRIS_PATH,
        interface: MPRIS_PLAYER,
        member: "PlayPause",
        signature: "",
        body: &[],
    },
    Readout::Call {
        bus: Bus::Session,
        destination: Word::Under(PLAYERS),
        path: MPRIS_PATH,
        interface: MPRIS_PLAYER,
        member: "Next",
        signature: "",
        body: &[],
    },
    Readout::Call {
        bus: Bus::Session,
        destination: Word::Under(PLAYERS),
        path: MPRIS_PATH,
        interface: MPRIS_PLAYER,
        member: "Previous",
        signature: "",
        body: &[],
    },
    // A player's changes and seeks. Any client may own a name under
    // `org.mpris.MediaPlayer2.`, so a sender would narrow nothing; the path
    // does.
    Readout::Match {
        bus: Bus::Session,
        sender: None,
        path: Some(MPRIS_PATH),
        interface: None,
        member: None,
    },
    // A PIN pad key's tap: feedbackd's one short event, as the lock's own app,
    // at the event's own length. Ringing, repeating and every other event stay
    // refused. It comes with each key, so it never waits for a polkit rule.
    Readout::Call {
        bus: Bus::Session,
        destination: Word::Is(FEEDBACK),
        path: FEEDBACK_PATH,
        interface: FEEDBACK,
        member: "TriggerFeedback",
        signature: "ssa{sv}i",
        body: &[
            Word::Is("org.domicile.Lock"),
            Word::Is("button-pressed"),
            Word::NoEntries,
            Word::Int(-1),
        ],
    },
];

/// Whether `request` is one of [`READOUTS`].
pub(crate) fn is_a_readout(request: &SystemRequest) -> bool {
    READOUTS.iter().any(|readout| fits(readout, request))
}

fn fits(readout: &Readout, request: &SystemRequest) -> bool {
    match (readout, request) {
        (
            Readout::Call {
                bus,
                destination,
                path,
                interface,
                member,
                signature,
                body,
            },
            SystemRequest::DbusCall {
                bus: on,
                destination: called,
                path: at,
                interface: through,
                member: calling,
                signature: typed,
                body: with,
            },
        ) => {
            on == bus
                && word_fits(*destination, called)
                && at == path
                && through == interface
                && calling == member
                && typed == signature
                && body_fits(body, with)
        }
        (
            Readout::Match {
                bus,
                sender,
                path,
                interface,
                member,
            },
            SystemRequest::DbusMatch {
                bus: on,
                sender: from,
                path: at,
                interface: through,
                member: heard,
            },
        ) => {
            on == bus
                && from.as_deref() == *sender
                && at.as_deref() == *path
                && through.as_deref() == *interface
                && heard.as_deref() == *member
        }
        (
            Readout::Spawn { argv, env },
            SystemRequest::Spawn {
                argv: run,
                cwd: None,
                env: with,
                stdin: false,
                terminal: None,
            },
        ) => {
            argv.len() == run.len()
                && argv
                    .iter()
                    .zip(run)
                    .all(|(word, arg)| word_fits(*word, arg))
                && *with == environment(env)
        }
        _ => false,
    }
}

fn word_fits(word: Word, arg: &str) -> bool {
    match word {
        Word::Is(is) => arg == is,
        Word::OneOf(words) => words.contains(&arg),
        Word::Name => !arg.is_empty(),
        Word::Whole => !arg.is_empty() && arg.bytes().all(|byte| byte.is_ascii_digit()),
        Word::Under(prefix) => {
            arg.len() <= MAX_NAME && arg.strip_prefix(prefix).is_some_and(is_name_elements)
        }
        Word::NoEntries | Word::Int(_) => false,
    }
}

/// The D-Bus specification's longest bus name.
const MAX_NAME: usize = 255;

/// Whether `rest` is the dot-separated elements of a well-known bus name: each
/// one non-empty, of `[A-Za-z0-9_-]`, and not starting with a digit.
fn is_name_elements(rest: &str) -> bool {
    rest.split('.').all(|element| {
        element
            .bytes()
            .next()
            .is_some_and(|first| !first.is_ascii_digit())
            && element
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
    })
}

/// Whether `body`, JSON text, holds one value per word that fits it.
fn body_fits(words: &[Word], body: &str) -> bool {
    match serde_json::from_str::<Json>(body) {
        Ok(Json::Array(values)) => {
            values.len() == words.len()
                && words.iter().zip(&values).all(|(word, value)| match word {
                    Word::Whole => value.is_u64(),
                    Word::NoEntries => value.as_object().is_some_and(|entries| entries.is_empty()),
                    Word::Int(is) => value.as_i64() == Some(*is),
                    _ => value.as_str().is_some_and(|text| word_fits(*word, text)),
                })
        }
        _ => false,
    }
}

fn environment(env: &[(&str, &str)]) -> BTreeMap<String, String> {
    env.iter()
        .map(|(name, value)| (name.to_string(), value.to_string()))
        .collect()
}

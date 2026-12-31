//! The system calls a locked desktop still runs, so a lock screen can show the
//! battery and Bluetooth, adjust the brightness and volume, show and control
//! what plays, and answer or end a phone call, and the brightness follows the
//! room.
//!
//! [`READOUTS`] lists each call that `@domicile-desktop/system-battery`,
//! `system-backlight`, `system-audio`, `system-bluetooth` and `system-media`
//! make, the ModemManager and imsd calls a phone shell's call card makes, its reads of
//! plugd's battery estimate, its PIN pad's key taps, its buzz when a cable is
//! plugged in or out, its ring for a call and where a call plays, field by
//! field. Anything else is refused while locked. See `docs/LOCK.md`.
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
const MODEM_MANAGER: &str = "org.freedesktop.ModemManager1";
const MODEM_MANAGER_PATH: &str = "/org/freedesktop/ModemManager1";
const MODEMS: &str = "/org/freedesktop/ModemManager1/Modem";
const CALLS: &str = "/org/freedesktop/ModemManager1/Call";
const VOICE: &str = "org.freedesktop.ModemManager1.Modem.Voice";
const CALL: &str = "org.freedesktop.ModemManager1.Call";
const IMSD: &str = "net.catcrafts.IMS1";
const IMSD_PATH: &str = "/net/catcrafts/IMS1";
const PLUGD_POWER: &str = "dev.lillecarl.plugd.Power";
const PLUGD_POWER_PATH: &str = "/dev/lillecarl/plugd/power";
const CALL_AUDIO: &str = "org.mobian_project.CallAudio";
const CALL_AUDIO_PATH: &str = "/org/mobian_project/CallAudio";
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
    /// A boolean in a body. Never an argv word.
    Flag,
}

/// An object path.
#[derive(Clone, Copy)]
enum At {
    Is(&'static str),
    /// This path, then `/` and a number: one of the objects ModemManager
    /// numbers as it makes them, such as each call.
    Numbered(&'static str),
}

/// A call a lock screen's readouts make.
enum Readout {
    Call {
        bus: Bus,
        destination: Word,
        path: At,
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
/// On the session bus, a call reaches only the bus itself, an MPRIS player,
/// callaudiod, or feedbackd for a PIN pad key's tap or a cable's buzz.
const READOUTS: &[Readout] = &[
    // The battery's charge. Reads UPower's combined device; changes nothing.
    Readout::Call {
        bus: Bus::System,
        destination: Word::Is(UPOWER),
        path: At::Is(DISPLAY_DEVICE),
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
        path: At::Is("/org/freedesktop/login1/session/auto"),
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
        path: At::Is(SENSORS),
        interface: PROPERTIES,
        member: "GetAll",
        signature: "s",
        body: &[Word::Is(SENSOR_PROXY)],
    },
    Readout::Call {
        bus: Bus::System,
        destination: Word::Is(SENSOR_PROXY),
        path: At::Is(SENSORS),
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
    // A phone whose calls run over IMS plays them on the earpiece or the
    // loudspeaker, each a profile of its card. Only these two: both have the
    // microphone, so a switch between them opens none, and `off` or another
    // verb would leave the call without sound.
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
        path: At::Is("/"),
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
        path: At::Is(BUS_PATH),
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
        path: At::Is(MPRIS_PATH),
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
        path: At::Is(MPRIS_PATH),
        interface: MPRIS_PLAYER,
        member: "PlayPause",
        signature: "",
        body: &[],
    },
    Readout::Call {
        bus: Bus::Session,
        destination: Word::Under(PLAYERS),
        path: At::Is(MPRIS_PATH),
        interface: MPRIS_PLAYER,
        member: "Next",
        signature: "",
        body: &[],
    },
    Readout::Call {
        bus: Bus::Session,
        destination: Word::Under(PLAYERS),
        path: At::Is(MPRIS_PATH),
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
    // ModemManager's modems and their state, to see a call come in. Its text
    // messages stay refused: reading them needs `Messaging.List` and each
    // message's properties.
    Readout::Call {
        bus: Bus::System,
        destination: Word::Is(MODEM_MANAGER),
        path: At::Is(MODEM_MANAGER_PATH),
        interface: "org.freedesktop.DBus.ObjectManager",
        member: "GetManagedObjects",
        signature: "",
        body: &[],
    },
    // A modem's calls, and each call's number and state: what a phone's lock
    // screen shows of a call anyway.
    Readout::Call {
        bus: Bus::System,
        destination: Word::Is(MODEM_MANAGER),
        path: At::Numbered(MODEMS),
        interface: VOICE,
        member: "ListCalls",
        signature: "",
        body: &[],
    },
    Readout::Call {
        bus: Bus::System,
        destination: Word::Is(MODEM_MANAGER),
        path: At::Numbered(CALLS),
        interface: PROPERTIES,
        member: "GetAll",
        signature: "s",
        body: &[Word::Is(CALL)],
    },
    // Answer a call, or end it, as a phone's lock screen may. Dialling,
    // sending tones and deleting a call stay refused.
    Readout::Call {
        bus: Bus::System,
        destination: Word::Is(MODEM_MANAGER),
        path: At::Numbered(CALLS),
        interface: CALL,
        member: "Accept",
        signature: "",
        body: &[],
    },
    Readout::Call {
        bus: Bus::System,
        destination: Word::Is(MODEM_MANAGER),
        path: At::Numbered(CALLS),
        interface: CALL,
        member: "Hangup",
        signature: "",
        body: &[],
    },
    // ModemManager's signals: a call that comes in, changes state or ends.
    Readout::Match {
        bus: Bus::System,
        sender: Some(MODEM_MANAGER),
        path: None,
        interface: None,
        member: None,
    },
    // Where a modem's call plays, through callaudiod: the card's call mode, the
    // loudspeaker, and whether it is on. `MuteMic` stays refused, as inputs are.
    // callaudiod opens the microphone itself as it leaves the call mode: a call
    // that ends on the locked phone must leave it, or all else plays as a call.
    Readout::Call {
        bus: Bus::Session,
        destination: Word::Is(CALL_AUDIO),
        path: At::Is(CALL_AUDIO_PATH),
        interface: CALL_AUDIO,
        member: "SelectMode",
        signature: "u",
        body: &[Word::Whole],
    },
    Readout::Call {
        bus: Bus::Session,
        destination: Word::Is(CALL_AUDIO),
        path: At::Is(CALL_AUDIO_PATH),
        interface: CALL_AUDIO,
        member: "EnableSpeaker",
        signature: "b",
        body: &[Word::Flag],
    },
    Readout::Call {
        bus: Bus::Session,
        destination: Word::Is(CALL_AUDIO),
        path: At::Is(CALL_AUDIO_PATH),
        interface: PROPERTIES,
        member: "GetAll",
        signature: "s",
        body: &[Word::Is(CALL_AUDIO)],
    },
    Readout::Match {
        bus: Bus::Session,
        sender: Some(CALL_AUDIO),
        path: Some(CALL_AUDIO_PATH),
        interface: Some(PROPERTIES),
        member: Some("PropertiesChanged"),
    },
    // The same call card for a phone whose calls run over IMS, through imsd.
    // Dialling, tones and `GetStatus`, which tells the owner's own number,
    // stay refused.
    Readout::Call {
        bus: Bus::System,
        destination: Word::Is(IMSD),
        path: At::Is(IMSD_PATH),
        interface: IMSD,
        member: "GetCalls",
        signature: "",
        body: &[],
    },
    Readout::Call {
        bus: Bus::System,
        destination: Word::Is(IMSD),
        path: At::Is(IMSD_PATH),
        interface: IMSD,
        member: "Accept",
        signature: "s",
        body: &[Word::Name],
    },
    Readout::Call {
        bus: Bus::System,
        destination: Word::Is(IMSD),
        path: At::Is(IMSD_PATH),
        interface: IMSD,
        member: "HangUp",
        signature: "s",
        body: &[Word::Name],
    },
    // Its calls' signals. The interface is named: the same object also tells
    // of texts, on another.
    Readout::Match {
        bus: Bus::System,
        sender: Some(IMSD),
        path: Some(IMSD_PATH),
        interface: Some(IMSD),
        member: None,
    },
    // plugd's battery estimate and charger state, which a phone shows in place
    // of UPower's. Reads one object; changes nothing.
    Readout::Call {
        bus: Bus::System,
        destination: Word::Is(PLUGD_POWER),
        path: At::Is(PLUGD_POWER_PATH),
        interface: PROPERTIES,
        member: "GetAll",
        signature: "s",
        body: &[Word::Is("dev.lillecarl.plugd.Power1")],
    },
    // Each plugd plugin owns its name on its own connection: this hears the
    // power plugin only, not the NFC readers.
    Readout::Match {
        bus: Bus::System,
        sender: Some(PLUGD_POWER),
        path: None,
        interface: None,
        member: None,
    },
    // A PIN pad key's tap: feedbackd's one short event, as the lock's own app,
    // at the event's own length. Every other event stays refused, but for the
    // cable's buzz and a call's ring below.
    Readout::Call {
        bus: Bus::Session,
        destination: Word::Is(FEEDBACK),
        path: At::Is(FEEDBACK_PATH),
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
    // A cable plugged in or out: one short buzz, as the phone shell's app, at
    // the event's own length. A hand at the port, like one on the PIN pad.
    Readout::Call {
        bus: Bus::Session,
        destination: Word::Is(FEEDBACK),
        path: At::Is(FEEDBACK_PATH),
        interface: FEEDBACK,
        member: "TriggerFeedback",
        signature: "ssa{sv}i",
        body: &[
            Word::Is("org.domicile.Phone"),
            Word::OneOf(&["power-plug", "power-unplug"]),
            Word::NoEntries,
            Word::Int(-1),
        ],
    },
    // A call that comes in rings, or its answer key on the lock screen is
    // seen by nobody. The one event that repeats: timeout 0, until its end.
    Readout::Call {
        bus: Bus::Session,
        destination: Word::Is(FEEDBACK),
        path: At::Is(FEEDBACK_PATH),
        interface: FEEDBACK,
        member: "TriggerFeedback",
        signature: "ssa{sv}i",
        body: &[
            Word::Is("org.domicile.Phone"),
            Word::Is("phone-incoming-call"),
            Word::NoEntries,
            Word::Int(0),
        ],
    },
    // The end of that ring, by the number feedbackd gave it.
    Readout::Call {
        bus: Bus::Session,
        destination: Word::Is(FEEDBACK),
        path: At::Is(FEEDBACK_PATH),
        interface: FEEDBACK,
        member: "EndFeedback",
        signature: "u",
        body: &[Word::Whole],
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
                && path_fits(*path, at)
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
        Word::NoEntries | Word::Int(_) | Word::Flag => false,
    }
}

fn path_fits(path: At, at: &str) -> bool {
    match path {
        At::Is(is) => at == is,
        At::Numbered(parent) => at
            .strip_prefix(parent)
            .and_then(|rest| rest.strip_prefix('/'))
            .is_some_and(|number| {
                (1..=MAX_NUMBER).contains(&number.len())
                    && number.bytes().all(|byte| byte.is_ascii_digit())
            }),
    }
}

/// The digits of a `u32`, the most ModemManager's object numbers take.
const MAX_NUMBER: usize = 10;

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
                    Word::Flag => value.is_boolean(),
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

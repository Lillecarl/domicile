//! The calls a locked desktop still runs, as the shell lists them for its lock
//! screen: the grammar a list is written in, the rules every list must pass,
//! and the calls no list can hold. See
//! `docs/architecture/LOCK-READOUTS-FROM-THE-SHELL.md`.

use std::fmt;

use domicile_protocol::{Bus, LockReadout, ReadoutWord, SystemRequest};
use serde_json::Value as Json;
use zbus::names::{InterfaceName, MemberName, WellKnownName};
use zbus::ObjectPath;

/// Entries in one list, at most.
pub const MOST_ENTRIES: usize = 256;
/// Strings in one `one_of`, at most.
pub const MOST_CHOICES: usize = 64;

/// A list of readouts that passed [`Readouts::checked`].
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Readouts(Vec<LockReadout>);

/// Why [`Readouts::checked`] refused a list: the first entry that breaks a
/// rule, counted from 0, and the rule.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refused {
    pub entry: usize,
    pub rule: String,
}

impl fmt::Display for Refused {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "lock readout {}: {}", self.entry, self.rule)
    }
}

impl Readouts {
    /// The list a desktop has before its shell sends one: nothing runs.
    pub fn none() -> Readouts {
        Readouts::default()
    }

    /// `entries`, if every one passes the grammar and the rules.
    pub fn checked(entries: Vec<LockReadout>) -> Result<Readouts, Refused> {
        if entries.len() > MOST_ENTRIES {
            return Err(Refused {
                entry: MOST_ENTRIES,
                rule: format!("a list holds at most {MOST_ENTRIES} entries"),
            });
        }
        for (entry, readout) in entries.iter().enumerate() {
            checked(readout).map_err(|rule| Refused { entry, rule })?;
        }
        Ok(Readouts(entries))
    }

    pub fn entries(&self) -> &[LockReadout] {
        &self.0
    }

    /// Whether `request` is one of these readouts.
    pub fn admit(&self, request: &SystemRequest) -> bool {
        self.0.iter().any(|readout| fits(readout, request))
    }
}

/// Whether a call to `interface.member` is refused when the service that
/// answers it owns `names`. Asked again at each call, since the owner of a
/// name the list allows may also own a denied one: gnome-keyring serves the
/// Secret Service as `org.gnome.keyring` too.
pub fn refused_to<'a>(
    mut names: impl Iterator<Item = &'a str>,
    interface: &str,
    member: &str,
) -> bool {
    names.any(|name| refused_service(name, interface, member))
}

/// Whether `name` is a service a locked desktop never calls, whatever the
/// list says. Asking which names a service owns starts from these.
pub fn denied_service(name: &str) -> bool {
    DENIED_SERVICES.iter().any(|service| service.covers(name))
}

type Rule = String;

fn checked(readout: &LockReadout) -> Result<(), Rule> {
    match readout {
        LockReadout::Call {
            bus: _,
            destination,
            path,
            interface,
            member,
            signature,
            body,
        } => {
            object_path(path)?;
            interface_name(interface)?;
            member_name(member)?;
            match destination {
                ReadoutWord::Is(name) => {
                    well_known(name)?;
                    if refused_service(name, interface, member) {
                        return Err(format!("{name} is a service no list can call"));
                    }
                }
                ReadoutWord::Under(prefix) => {
                    under(prefix)?;
                    if let Some(denied) = DENIED_SERVICES
                        .iter()
                        .find(|service| service.overlaps(prefix))
                    {
                        return Err(format!("{prefix} reaches {denied}, which no list can call"));
                    }
                }
                _ => return Err("a destination is `is` or `under`".into()),
            }
            if refused_interface(interface, member) {
                return Err(format!("{interface}.{member} is a call no list can hold"));
            }
            let types = basic_types(signature)?;
            if types.len() != body.len() {
                return Err(format!(
                    "signature {signature:?} takes {} arguments, the body gives {}",
                    types.len(),
                    body.len()
                ));
            }
            types
                .iter()
                .zip(body)
                .try_for_each(|(typed, word)| body_word(*typed, word))
        }
        LockReadout::Match {
            bus,
            sender,
            path,
            interface,
            member,
        } => {
            if let Some(path) = path {
                object_path(path)?;
            }
            if let Some(interface) = interface {
                interface_name(interface)?;
            }
            if let Some(member) = member {
                member_name(member)?;
            }
            let names_change = (interface.as_deref(), member.as_deref())
                == (Some(BUS_INTERFACE), Some("NameOwnerChanged"));
            match sender {
                Some(sender) => {
                    well_known(sender)?;
                    if denied_service(sender) && !names_change {
                        return Err(format!("{sender} is a service no list can hear"));
                    }
                }
                None if *bus == Bus::System => {
                    return Err("a match on the system bus names its sender".into())
                }
                // With no sender, the interface is what the deny list judges.
                None if path.is_none() || interface.is_none() => {
                    return Err("a match names a sender, or a path and an interface".into())
                }
                None => {}
            }
            match interface {
                Some(interface) if !names_change && refused_interface(interface, "") => {
                    Err(format!("{interface} is an interface no list can hear"))
                }
                _ => Ok(()),
            }
        }
        LockReadout::Spawn { argv, env } => {
            let Some((program, args)) = argv.split_first() else {
                return Err("a spawn runs a program".into());
            };
            let ReadoutWord::Is(program) = program else {
                return Err("a spawn's program is `is`".into());
            };
            if program.is_empty() || program.contains(['/', '\0']) {
                return Err("a spawn's program is a name from PATH, with no `/`".into());
            }
            if refused_program(program) {
                return Err(format!(
                    "{program} runs other programs or calls D-Bus, so no list can run it"
                ));
            }
            let mut options_ended = false;
            for word in args {
                match word {
                    ReadoutWord::Is(arg) => {
                        no_nul(arg)?;
                        options_ended |= arg == "--";
                    }
                    ReadoutWord::OneOf(args) => one_of(args)?,
                    ReadoutWord::Name if options_ended => {}
                    ReadoutWord::Name => {
                        return Err("a spawn's `name` comes after a `--`".into());
                    }
                    ReadoutWord::Whole(_) => {}
                    ReadoutWord::Under(_) => return Err("`under` is only a destination".into()),
                }
            }
            env.iter().try_for_each(|(name, value)| {
                let locale = name == "LANG" || name == "TZ" || name.starts_with("LC_");
                match locale {
                    true => no_nul(name).and(no_nul(value)),
                    false => Err(format!("a spawn sets only LANG, LC_* and TZ, not {name}")),
                }
            })
        }
    }
}

/// The D-Bus types a body word can bound, by signature character.
#[derive(Clone, Copy)]
enum Basic {
    Text,
    Whole(u64),
}

fn basic_types(signature: &str) -> Result<Vec<Basic>, Rule> {
    signature
        .chars()
        .map(|typed| match typed {
            's' | 'o' | 'g' => Ok(Basic::Text),
            'y' => Ok(Basic::Whole(u8::MAX.into())),
            'q' => Ok(Basic::Whole(u16::MAX.into())),
            'n' => Ok(Basic::Whole(i16::MAX as u64)),
            'u' => Ok(Basic::Whole(u32::MAX.into())),
            'i' => Ok(Basic::Whole(i32::MAX as u64)),
            't' => Ok(Basic::Whole(u64::MAX)),
            'x' => Ok(Basic::Whole(i64::MAX as u64)),
            _ => Err(format!(
                "signature {signature:?}: a word bounds only strings and whole numbers, not {typed:?}"
            )),
        })
        .collect()
}

fn body_word(typed: Basic, word: &ReadoutWord) -> Result<(), Rule> {
    match (typed, word) {
        (Basic::Text, ReadoutWord::Is(arg)) => no_nul(arg),
        (Basic::Text, ReadoutWord::OneOf(args)) => one_of(args),
        (Basic::Text, ReadoutWord::Name) => Ok(()),
        (Basic::Whole(most), ReadoutWord::Whole(max)) if max <= &most => Ok(()),
        (Basic::Whole(most), ReadoutWord::Whole(_)) => {
            Err(format!("this argument holds at most {most}"))
        }
        (_, ReadoutWord::Under(_)) => Err("`under` is only a destination".into()),
        (Basic::Text, ReadoutWord::Whole(_)) => Err("a string argument takes no `whole`".into()),
        (Basic::Whole(_), _) => Err("a number argument takes `whole`".into()),
    }
}

fn one_of(args: &[String]) -> Result<(), Rule> {
    match args.len() {
        0 => Err("`one_of` lists at least one string".into()),
        1..=MOST_CHOICES => args.iter().try_for_each(|arg| no_nul(arg)),
        _ => Err(format!("`one_of` lists at most {MOST_CHOICES} strings")),
    }
}

fn no_nul(text: &str) -> Result<(), Rule> {
    match text.contains('\0') {
        true => Err("a string holds no NUL".into()),
        false => Ok(()),
    }
}

fn well_known(name: &str) -> Result<(), Rule> {
    WellKnownName::try_from(name)
        .map(drop)
        .map_err(|_| format!("{name:?} is not a well-known bus name"))
}

/// `prefix` is a well-known name of 2 or more elements, then `.`.
fn under(prefix: &str) -> Result<(), Rule> {
    let name = prefix
        .strip_suffix('.')
        .ok_or_else(|| format!("`under` {prefix:?} ends in `.`"))?;
    match name.contains('.') {
        true => well_known(name),
        false => Err(format!(
            "`under` {prefix:?} is too wide: name 2 elements or more"
        )),
    }
}

fn object_path(path: &str) -> Result<(), Rule> {
    ObjectPath::try_from(path)
        .map(drop)
        .map_err(|_| format!("{path:?} is not an object path"))
}

fn interface_name(interface: &str) -> Result<(), Rule> {
    InterfaceName::try_from(interface)
        .map(drop)
        .map_err(|_| format!("{interface:?} is not an interface name"))
}

fn member_name(member: &str) -> Result<(), Rule> {
    MemberName::try_from(member)
        .map(drop)
        .map_err(|_| format!("{member:?} is not a member name"))
}

const BUS_INTERFACE: &str = "org.freedesktop.DBus";
const LOGIND: &str = "org.freedesktop.login1";

/// A service, or a family of them, that no list can call.
enum Denied {
    Exactly(&'static str),
    Below(&'static str),
}

impl Denied {
    fn covers(&self, name: &str) -> bool {
        match self {
            Denied::Exactly(denied) => name == *denied,
            Denied::Below(prefix) => name.starts_with(prefix),
        }
    }

    /// Whether some name under `prefix` is denied.
    fn overlaps(&self, prefix: &str) -> bool {
        match self {
            Denied::Exactly(denied) => denied.starts_with(prefix),
            Denied::Below(denied) => denied.starts_with(prefix) || prefix.starts_with(denied),
        }
    }
}

impl fmt::Display for Denied {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Denied::Exactly(name) => f.write_str(name),
            Denied::Below(prefix) => write!(f, "{prefix}*"),
        }
    }
}

/// Each ends the lock or reaches the user's secrets. logind and the bus
/// itself have exceptions; see [`refused_service`].
const DENIED_SERVICES: &[Denied] = &[
    Denied::Exactly(LOGIND),
    Denied::Exactly(BUS_INTERFACE),
    Denied::Exactly("org.freedesktop.secrets"),
    Denied::Exactly("org.freedesktop.systemd1"),
    Denied::Exactly("org.freedesktop.Flatpak"),
    Denied::Below("org.freedesktop.Flatpak."),
    Denied::Below("org.freedesktop.portal."),
    Denied::Below("org.freedesktop.impl.portal."),
];

/// The one logind call a lock screen makes: a backlight, as the brightness
/// keys may.
fn sets_the_brightness(interface: &str, member: &str) -> bool {
    interface == "org.freedesktop.login1.Session" && member == "SetBrightness"
}

/// Reads of the bus's names, so a lock screen can find media players.
fn reads_the_names(interface: &str, member: &str) -> bool {
    interface == BUS_INTERFACE && matches!(member, "ListNames" | "GetNameOwner" | "NameHasOwner")
}

fn refused_service(name: &str, interface: &str, member: &str) -> bool {
    match name {
        LOGIND => !sets_the_brightness(interface, member),
        BUS_INTERFACE => !reads_the_names(interface, member),
        _ => denied_service(name),
    }
}

/// Whatever the destination: an interface is the same call on any service.
fn refused_interface(interface: &str, member: &str) -> bool {
    const DENIED: &[&str] = &[
        "org.freedesktop.Secret.",
        "org.freedesktop.portal.",
        "org.freedesktop.impl.portal.",
        "org.freedesktop.systemd1.",
        "org.freedesktop.Flatpak.",
        "org.freedesktop.login1.",
    ];
    match interface {
        BUS_INTERFACE => !reads_the_names(interface, member),
        _ if sets_the_brightness(interface, member) => false,
        _ => {
            interface == "org.freedesktop.Flatpak"
                || DENIED.iter().any(|p| interface.starts_with(p))
        }
    }
}

/// Programs that run another program, or make a D-Bus call, from their
/// arguments. Not the boundary, which the rules are: any program can run
/// another. It catches the obvious mistakes.
fn refused_program(program: &str) -> bool {
    const RUNNERS: &[&str] = &[
        // Shells and interpreters.
        "sh",
        "dash",
        "bash",
        "zsh",
        "ksh",
        "mksh",
        "fish",
        "csh",
        "tcsh",
        "nu",
        "busybox",
        "toybox",
        "awk",
        "gawk",
        "mawk",
        "sed",
        "bun",
        "deno",
        // Runners.
        "env",
        "xargs",
        "find",
        "nohup",
        "setsid",
        "timeout",
        "nice",
        "ionice",
        "stdbuf",
        "chrt",
        "taskset",
        "unshare",
        "nsenter",
        "bwrap",
        "gdb",
        "strace",
        "systemd-run",
        "run0",
        "machinectl",
        "dbus-run-session",
        "flatpak",
        "sudo",
        "pkexec",
        "doas",
        "su",
        "ssh",
        "git",
        "tar",
        "make",
        "watch",
        "script",
        "expect",
        "parallel",
        // D-Bus and session tools.
        "busctl",
        "dbus-send",
        "gdbus",
        "qdbus",
        "qdbus6",
        "systemctl",
        "loginctl",
        "xdg-open",
        "gio",
        "kioclient",
        "kioclient5",
        "domicile",
        // Terminals, which run a command given with `-e`.
        "kitty",
        "foot",
        "footclient",
        "alacritty",
        "wezterm",
        "ghostty",
        "konsole",
        "gnome-terminal",
        "kgx",
        "xterm",
        "uxterm",
        "urxvt",
        "st",
        "tilix",
        "terminator",
        "xfce4-terminal",
        "lxterminal",
        "mate-terminal",
        "qterminal",
        "sakura",
        "x-terminal-emulator",
        "xdg-terminal-exec",
    ];
    // Versioned names too, such as `python3.12`.
    const INTERPRETERS: &[&str] = &[
        "python", "pypy", "perl", "ruby", "lua", "luajit", "php", "node", "tclsh", "wish",
    ];
    RUNNERS.contains(&program) || INTERPRETERS.iter().any(|name| program.starts_with(name))
}

fn fits(readout: &LockReadout, request: &SystemRequest) -> bool {
    match (readout, request) {
        (
            LockReadout::Call {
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
                && destination_fits(destination, called)
                && at == path
                && through == interface
                && calling == member
                && typed == signature
                && body_fits(body, with)
        }
        (
            LockReadout::Match {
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
        ) => on == bus && from == sender && at == path && through == interface && heard == member,
        (
            LockReadout::Spawn { argv, env },
            SystemRequest::Spawn {
                argv: run,
                cwd: None,
                env: with,
                stdin: false,
                terminal: None,
            },
        ) => {
            argv.len() == run.len()
                && argv.iter().zip(run).all(|(word, arg)| word_fits(word, arg))
                && with == env
        }
        _ => false,
    }
}

fn destination_fits(destination: &ReadoutWord, called: &str) -> bool {
    match destination {
        ReadoutWord::Is(name) => called == name,
        ReadoutWord::Under(prefix) => {
            called.len() > prefix.len()
                && called.starts_with(prefix.as_str())
                && WellKnownName::try_from(called).is_ok()
        }
        _ => false,
    }
}

fn word_fits(word: &ReadoutWord, arg: &str) -> bool {
    match word {
        ReadoutWord::Is(is) => arg == is,
        ReadoutWord::OneOf(words) => words.iter().any(|word| word == arg),
        ReadoutWord::Name => !arg.is_empty(),
        ReadoutWord::Whole(max) => {
            !arg.is_empty()
                && arg.bytes().all(|byte| byte.is_ascii_digit())
                && arg.parse::<u64>().is_ok_and(|whole| whole <= *max)
        }
        ReadoutWord::Under(_) => false,
    }
}

/// Whether `body`, JSON text, holds one value per word that fits it.
fn body_fits(words: &[ReadoutWord], body: &str) -> bool {
    match serde_json::from_str::<Json>(body) {
        Ok(Json::Array(values)) => {
            values.len() == words.len()
                && words.iter().zip(&values).all(|(word, value)| match word {
                    ReadoutWord::Whole(max) => value.as_u64().is_some_and(|whole| whole <= *max),
                    _ => value.as_str().is_some_and(|text| word_fits(word, text)),
                })
        }
        _ => false,
    }
}

/// The list, one line per entry, for the log and `domicile lock-readouts`.
pub fn described(readouts: &Readouts) -> Vec<String> {
    readouts
        .entries()
        .iter()
        .map(|readout| serde_json::to_string(readout).expect("a readout serializes"))
        .collect()
}

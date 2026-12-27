//! The machine owner's say in what a locked desktop runs, through polkit.
//!
//! `crate::lock_screen_readouts` lists the calls every locked desktop makes.
//! For any other D-Bus call or match the lock screen makes, [`LockPolicy`]
//! asks polkit, whose rules only root can write. Without the actions' `.policy`
//! file, polkit knows no such action and refuses. See `docs/LOCK.md`.

use std::collections::{HashMap, VecDeque};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use domicile_protocol::{Bus, SystemRequest};
use zbus::{Connection, Variant};

/// The polkit actions a rule answers for. One each, so that a rule for a call
/// never lets the lock screen listen.
const CALL: &str = "org.domicile.lock.dbus-call";
const MATCH: &str = "org.domicile.lock.dbus-match";

/// The log target of each call a rule allowed.
pub const ALLOWED_WHILE_LOCKED: &str = "domicile::lock::allowed";

/// How long polkit gets. A rule may start a program that asks another service,
/// and a person waits on the lock screen.
const LIMIT: Duration = Duration::from_secs(2);

/// Why a locked desktop does not make a call.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum Refused {
    #[error("no rule can allow it")]
    Never,
    #[error("polkit's rules refuse it")]
    ByPolicy,
    #[error("polkit took too long")]
    TooSlow,
    #[error("polkit could not be asked: {0}")]
    CouldNotAsk(String),
}

/// A connection to polkit's bus, and its unique name there.
pub struct Asker {
    pub connection: Connection,
    pub name: String,
}

/// What a rule reads: the action, and its details.
#[derive(PartialEq, Eq)]
struct Question {
    action: &'static str,
    details: HashMap<&'static str, String>,
}

/// Asks polkit whether a locked desktop may make a call.
pub struct LockPolicy {
    limit: Duration,
    polkit: Arc<Polkit>,
}

struct Polkit {
    connect: Box<dyn Fn() -> zbus::Result<Asker> + Send + Sync>,
    /// Made on the first question, and again once it closed.
    asker: Mutex<Option<Asker>>,
    queue: Mutex<Queue>,
}

/// The questions for polkitd, which runs one rule at a time for the whole
/// machine: a page gets one in, and the others wait here. One over its limit
/// still counts until polkitd ends it.
#[derive(Default)]
struct Queue {
    /// Whether a thread puts the questions to polkitd.
    asking: bool,
    /// Oldest first, each once: polkit decides after all who wait for it asked,
    /// so its answer is as fresh as any of them could get.
    waiting: VecDeque<Waiting>,
}

struct Waiting {
    question: Question,
    /// When the last who asked gives up.
    until: Instant,
    tell: Vec<Sender<Result<(), Refused>>>,
}

impl LockPolicy {
    /// The policy of this machine's polkit.
    pub fn of_this_machine() -> LockPolicy {
        LockPolicy::asking_with(LIMIT, || {
            let connection = zbus::block_on(Connection::system())?;
            let name = connection
                .unique_name()
                .expect("a bus names each connection")
                .to_string();
            Ok(Asker { connection, name })
        })
    }

    /// A policy that reaches polkit through `connect` and gives it `limit`.
    pub fn asking_with(
        limit: Duration,
        connect: impl Fn() -> zbus::Result<Asker> + Send + Sync + 'static,
    ) -> LockPolicy {
        LockPolicy {
            limit,
            polkit: Arc::new(Polkit {
                connect: Box::new(connect),
                asker: Mutex::new(None),
                queue: Mutex::default(),
            }),
        }
    }

    /// Whether a rule allows `request`. Waits for polkit up to the limit, so
    /// never call it where the passphrase is read.
    pub fn allows(&self, request: &SystemRequest) -> Result<(), Refused> {
        let question = question(request).ok_or(Refused::Never)?;
        let until = Instant::now() + self.limit;
        let (tell, answered) = channel();
        let mut queue = self.polkit.queue.lock().unwrap();
        match queue
            .waiting
            .iter_mut()
            .find(|other| other.question == question)
        {
            Some(same) => {
                same.until = until;
                same.tell.push(tell);
            }
            None => queue.waiting.push_back(Waiting {
                question,
                until,
                tell: vec![tell],
            }),
        }
        if !queue.asking {
            queue.asking = true;
            let polkit = self.polkit.clone();
            thread::spawn(move || polkit.answer_each());
        }
        drop(queue);
        match answered.recv_timeout(self.limit) {
            Ok(answer) => answer,
            Err(RecvTimeoutError::Timeout) => Err(Refused::TooSlow),
            Err(RecvTimeoutError::Disconnected) => {
                panic!("the thread that asks polkit always answers")
            }
        }
    }
}

impl Polkit {
    /// Puts each question that waits to polkit, until none does.
    fn answer_each(&self) {
        while let Some(Waiting { question, tell, .. }) = self.next() {
            let answer = self.ask(&question);
            for tell in tell {
                // Nobody listens once the limit is over.
                let _ = tell.send(answer.clone());
            }
        }
    }

    /// The oldest question that somebody still waits for.
    fn next(&self) -> Option<Waiting> {
        let mut queue = self.queue.lock().unwrap();
        let now = Instant::now();
        queue.waiting.retain(|waiting| waiting.until > now);
        let next = queue.waiting.pop_front();
        queue.asking = next.is_some();
        next
    }

    fn ask(&self, question: &Question) -> Result<(), Refused> {
        let (authorized, _challenge, _details) = self
            .check_authorization(question)
            .map_err(|why| Refused::CouldNotAsk(why.to_string()))?;
        match authorized {
            true => Ok(()),
            false => Err(Refused::ByPolicy),
        }
    }

    /// polkit's `CheckAuthorization`, with this process as the subject.
    fn check_authorization(
        &self,
        Question { action, details }: &Question,
    ) -> zbus::Result<(bool, bool, HashMap<String, String>)> {
        let mut asker = self.asker.lock().unwrap();
        let Asker { connection, name } = match asker.take() {
            Some(open) if !open.connection.is_closed() => asker.insert(open),
            _ => asker.insert((self.connect)()?),
        };
        let subject = (
            "system-bus-name",
            HashMap::from([("name", Variant::from(name.as_str()))]),
        );
        // No flags: a password prompt cannot show over the lock screen.
        let flags = 0u32;
        zbus::block_on(connection.call_method(
            Some("org.freedesktop.PolicyKit1"),
            "/org/freedesktop/PolicyKit1/Authority",
            Some("org.freedesktop.PolicyKit1.Authority"),
            "CheckAuthorization",
            &(subject, action, details, flags, ""),
        ))?
        .body()
        .deserialize()
    }
}

/// Whether polkit's rules have a say in `request`.
pub fn may_be_asked_about(request: &SystemRequest) -> bool {
    question(request).is_some()
}

/// What to ask about `request`, or `None` when no rule can allow it.
///
/// A match must name its sender: one that does not hears every service,
/// those of [`NEVER`] included. A field it leaves open is no detail.
fn question(request: &SystemRequest) -> Option<Question> {
    match request {
        SystemRequest::DbusCall {
            bus,
            destination,
            path,
            interface,
            member,
            signature,
            body,
        } if !never(destination)
            && !reaches_never(interface, body)
            && [destination, path, interface, member]
                .into_iter()
                .all(|field| is_plain(field)) =>
        {
            Some(Question {
                action: CALL,
                details: HashMap::from([
                    ("bus", named(*bus)),
                    ("destination", destination.clone()),
                    ("path", path.clone()),
                    ("interface", interface.clone()),
                    ("member", member.clone()),
                    ("signature", signature.clone()),
                    ("body", body.clone()),
                ]),
            })
        }
        SystemRequest::DbusMatch {
            bus,
            sender: Some(sender),
            path,
            interface,
            member,
        } if !never(sender)
            && is_plain(sender)
            && [path, interface, member]
                .into_iter()
                .flatten()
                .all(|field| is_plain(field))
            && !interface
                .as_deref()
                .is_some_and(|of| never(of) && ![PROPERTIES, OBJECT_MANAGER].contains(&of)) =>
        {
            let open = [("path", path), ("interface", interface), ("member", member)];
            Some(Question {
                action: MATCH,
                details: [("bus", named(*bus)), ("sender", sender.clone())]
                    .into_iter()
                    .chain(
                        open.into_iter()
                            .filter_map(|(field, value)| Some((field, value.clone()?))),
                    )
                    .collect(),
            })
        }
        _ => None,
    }
}

/// Whether `field` holds only what D-Bus names and paths are made of.
///
/// The bus takes a match as text, `sender='…',interface='…'`, where a quote in
/// one field would set another: polkit would judge a different match.
fn is_plain(field: &str) -> bool {
    field
        .chars()
        .all(|letter| letter.is_ascii_alphanumeric() || "._-/".contains(letter))
}

fn named(bus: Bus) -> String {
    match bus {
        Bus::Session => "session".to_string(),
        Bus::System => "system".to_string(),
    }
}

/// The services no rule can open to a locked desktop, by name. Each ends the
/// lock, runs programs or holds the user's secrets, so one loose rule would
/// open the desktop to whoever is at it.
const NEVER: &[&str] = &[
    "org.freedesktop.DBus",
    "org.freedesktop.Flatpak",
    "org.freedesktop.PolicyKit1",
    "org.freedesktop.Secret",
    "org.freedesktop.impl.portal",
    "org.freedesktop.login1",
    "org.freedesktop.portal",
    "org.freedesktop.secrets",
    "org.freedesktop.systemd1",
    // Where gnome-keyring and KWallet keep the same secrets.
    "org.gnome.keyring",
    "org.kde.KWallet",
];

/// Below `org.freedesktop.DBus`, but any service's own to answer.
const PROPERTIES: &str = "org.freedesktop.DBus.Properties";
const OBJECT_MANAGER: &str = "org.freedesktop.DBus.ObjectManager";

/// Whether a call through `interface` with `body` reaches an interface of
/// [`NEVER`].
///
/// The interface counts whatever the service: gnome-keyring serves the Secret
/// Service under a name of its own too. A property's is its first argument,
/// and an empty one means every interface to some services.
fn reaches_never(interface: &str, body: &str) -> bool {
    match interface {
        OBJECT_MANAGER => false,
        PROPERTIES => serde_json::from_str::<Vec<serde_json::Value>>(body)
            .ok()
            .and_then(|arguments| arguments.first()?.as_str().map(str::to_string))
            .is_none_or(|of| of.is_empty() || never(&of)),
        _ => never(interface),
    }
}

/// Whether `name`, a bus name or an interface, is one of [`NEVER`] or below
/// it. A unique name (`:1.42`) hides from a rule which service it is.
fn never(name: &str) -> bool {
    name.starts_with(':')
        || NEVER.iter().any(|denied| {
            name.strip_prefix(denied)
                .is_some_and(|rest| rest.is_empty() || rest.starts_with('.'))
        })
}

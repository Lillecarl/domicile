//! `org.freedesktop.a11y.Manager`: a screen reader hearing and taking keys.
//!
//! Orca's commands are keys such as `Insert+T`, pressed in any window. It asks
//! for them here, as it does of GNOME Shell, KWin and niri.
//!
//! - Served only while the config's `accessibility.screen_reader_keys` is on.
//!   A reader hears every key, passwords included, and any program can take
//!   Orca's bus name while Orca is not running. So the switch is the gate, and
//!   [`READER`]'s owner alone being answered only keeps others from listening
//!   beside it.
//! - The engine reads the keyboard, so it takes the keys: it is sent what the
//!   reader asked for ([`HostMessage::ScreenReaderGrabs`]) and sends back each
//!   key the reader hears ([`ChromeMessage::ScreenReaderKey`]).
//! - A locked desk sends the engine no grabs and the reader no keys. A key the
//!   reader heard go down comes up for it as the desk locks.
//! - A reader's grabs end as it leaves the bus or gives up its name.
//!
//! Not served by a desk in another desk's window: the engine reads no keyboard
//! of its own there, and the host serves its own reader.
//!
//! [`ChromeMessage::ScreenReaderKey`]: domicile_protocol::ChromeMessage::ScreenReaderKey

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread;

use domicile_protocol::{HostMessage, ScreenReaderKey};
use tracing::{debug, info};
use zbus::connection::Builder;
use zbus::export::ordered_stream::OrderedStreamExt;
use zbus::fdo;
use zbus::message::{Header, Type};
use zbus::{MatchRule, MessageStream};

use crate::bus_names::{when_closed, Closing, Retry};

const NAME: &str = "org.freedesktop.a11y.Manager";
const PATH: &str = "/org/freedesktop/a11y/Manager";
const KEYBOARD: &str = "org.freedesktop.a11y.KeyboardMonitor";

/// The name whose owner is answered, as in GNOME Shell.
const READER: &str = "org.gnome.Orca.KeyboardMonitor";

/// What a reader asked for.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct Grabs {
    watched: bool,
    grabbed: bool,
    modifiers: Vec<u32>,
    keystrokes: Vec<[u32; 2]>,
}

impl Grabs {
    fn message(&self) -> HostMessage {
        HostMessage::ScreenReaderGrabs {
            watched: self.watched,
            grabbed: self.grabbed,
            modifiers: self.modifiers.clone(),
            keystrokes: self.keystrokes.clone(),
        }
    }
}

/// The reader on the bus, and the keys it holds.
#[derive(Debug, Default)]
struct Keys {
    /// The reader's unique name, and what it asked for.
    reader: Option<(String, Grabs)>,
    /// The keys it heard go down and not yet up.
    down: Vec<ScreenReaderKey>,
    locked: bool,
}

impl Keys {
    /// What the engine is to take: nothing while locked.
    fn grabs(&self) -> Grabs {
        match &self.reader {
            Some((_, grabs)) if !self.locked => grabs.clone(),
            _ => Grabs::default(),
        }
    }

    /// Changes what `sender` asked for. Another reader's grabs go.
    fn asked(&mut self, sender: &str, change: impl FnOnce(&mut Grabs)) {
        if self.reader.as_ref().is_none_or(|(name, _)| name != sender) {
            self.down.clear();
            self.reader = Some((sender.to_string(), Grabs::default()));
        }
        let (_, grabs) = self.reader.as_mut().expect("set above");
        change(grabs);
    }

    /// Ends what `sender` asked for, if it is the reader.
    fn gone(&mut self, sender: &str) {
        if self.reader.as_ref().is_some_and(|(name, _)| name == sender) {
            self.reader = None;
            self.down.clear();
        }
    }

    /// A key from the engine. Returns who hears it, if anybody does.
    fn heard(&mut self, key: &ScreenReaderKey) -> Option<String> {
        let (reader, _) = self.reader.as_ref().filter(|_| !self.locked)?;
        let held = self.down.iter().position(|at| at.keycode == key.keycode);
        match (key.released, held) {
            (false, None) => self.down.push(key.clone()),
            (true, Some(at)) => drop(self.down.remove(at)),
            // A release whose press it never heard, or that it heard as the
            // desk locked.
            (true, None) => return None,
            (false, Some(_)) => {}
        }
        Some(reader.clone())
    }

    /// The desk locked or opened. Returns the keys to let go of, and for whom.
    fn lock(&mut self, locked: bool) -> Vec<(String, ScreenReaderKey)> {
        self.locked = locked;
        let down = if locked {
            std::mem::take(&mut self.down)
        } else {
            Vec::new()
        };
        match &self.reader {
            Some((reader, _)) => down
                .into_iter()
                .map(|key| {
                    (
                        reader.clone(),
                        ScreenReaderKey {
                            released: true,
                            ..key
                        },
                    )
                })
                .collect(),
            None => Vec::new(),
        }
    }
}

/// What ends up at the thread that serves the bus.
enum Told {
    Key(String, ScreenReaderKey),
    /// A name changed owner: the name, and who had it.
    Left(String, String),
    Closed,
    Stopped,
}

type Tell = Arc<dyn Fn(HostMessage) + Send + Sync>;

/// One time the switch was on.
struct Serving {
    tell: Tell,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    keys: Keys,
    /// What the engine was last told.
    sent: Grabs,
    /// To the thread that serves the bus, while it does.
    outbox: Option<Sender<Told>>,
    stopped: bool,
}

impl Serving {
    /// Runs `change`, then tells the engine if what it is to take changed.
    /// Under one lock, so it hears the changes in order.
    fn change<T>(&self, change: impl FnOnce(&mut State) -> T) -> T {
        let mut state = self.state.lock().unwrap();
        let answer = change(&mut state);
        let grabs = if state.stopped {
            Grabs::default()
        } else {
            state.keys.grabs()
        };
        if grabs != state.sent {
            (self.tell)(grabs.message());
            state.sent = grabs;
        }
        answer
    }
}

impl State {
    fn send(&self, told: Told) {
        if let Some(outbox) = &self.outbox {
            // An error is a bus that just went.
            let _ = outbox.send(told);
        }
    }
}

/// Serves a screen reader's keys while it is switched on.
pub struct ScreenReaderKeys {
    in_a_window: bool,
    tell: Tell,
    locked: AtomicBool,
    serving: Option<Arc<Serving>>,
}

impl ScreenReaderKeys {
    /// `tell` takes each [`HostMessage::ScreenReaderGrabs`] for the engine.
    pub fn new(in_a_window: bool, tell: impl Fn(HostMessage) + Send + Sync + 'static) -> Self {
        ScreenReaderKeys {
            in_a_window,
            tell: Arc::new(tell),
            locked: AtomicBool::new(false),
            serving: None,
        }
    }

    /// Serves the interface when `on`, and stops when not.
    pub fn set(&mut self, on: bool) {
        if on && self.in_a_window {
            debug!("a screen reader's keys are the host's, as this desktop is in its window");
            return;
        }
        match (on, self.serving.take()) {
            (true, None) => {
                info!("a screen reader may hear every key and take its own");
                let serving = Arc::new(Serving {
                    tell: Arc::clone(&self.tell),
                    state: Mutex::default(),
                });
                let locked = self.locked.load(Ordering::SeqCst);
                serving.change(|state| state.keys.lock(locked));
                let served = Arc::clone(&serving);
                thread::spawn(move || serve(&served));
                self.serving = Some(serving);
            }
            (false, Some(serving)) => {
                info!("no screen reader hears keys from now on");
                serving.change(|state| {
                    state.stopped = true;
                    state.send(Told::Stopped);
                });
            }
            (_, serving) => self.serving = serving,
        }
    }

    /// Whether the desk is locked, as it changes or again.
    pub fn lock(&self, locked: bool) {
        self.locked.store(locked, Ordering::SeqCst);
        if let Some(serving) = &self.serving {
            serving.change(|state| {
                for (reader, key) in state.keys.lock(locked) {
                    state.send(Told::Key(reader, key));
                }
            });
        }
    }

    /// A key from the engine.
    pub fn heard(&self, key: ScreenReaderKey) {
        if let Some(serving) = &self.serving {
            serving.change(|state| {
                if let Some(reader) = state.keys.heard(&key) {
                    state.send(Told::Key(reader, key));
                }
            });
        }
    }

    /// Tells a newly connected browser what to take. One that hears it twice
    /// takes the same.
    pub fn tell_the_browser(&self) {
        if let Some(serving) = &self.serving {
            let state = serving.state.lock().unwrap();
            if state.sent != Grabs::default() {
                (self.tell)(state.sent.message());
            }
        }
    }
}

fn serve(serving: &Arc<Serving>) {
    let mut retry = Retry::new("a screen reader hears no keys, so its commands do nothing");
    loop {
        let stopped = answer(serving, &mut retry);
        let ended = serving.change(|state| {
            state.outbox = None;
            state.keys.reader = None;
            state.keys.down.clear();
            state.stopped
        });
        if ended {
            return;
        }
        thread::sleep(retry.after(stopped));
        if serving.state.lock().unwrap().stopped {
            return;
        }
    }
}

/// Serves the object until the bus closes or the switch goes off.
fn answer(serving: &Arc<Serving>, retry: &mut Retry) -> zbus::Result<()> {
    let connection = zbus::block_on(Builder::session().build())?;
    let _closing = Closing::after(&connection);
    zbus::block_on(connection.object_server().at(
        PATH,
        KeyboardMonitor {
            serving: Arc::clone(serving),
        },
    ))?;
    // Listen before taking the name, so a reader that asks and exits at once
    // is not missed.
    let owners = zbus::block_on(MessageStream::for_match_rule(
        MatchRule::builder()
            .msg_type(Type::Signal)
            .sender("org.freedesktop.DBus")
            .interface("org.freedesktop.DBus")
            .member("NameOwnerChanged")
            .build()?,
        &connection,
        None,
    ))?;
    let (outbox, told) = channel();
    listen(owners, outbox.clone());
    when_closed(&connection, {
        let outbox = outbox.clone();
        move || {
            let _ = outbox.send(Told::Closed);
        }
    });
    let stopped = serving.change(|state| {
        state.outbox = Some(outbox);
        state.stopped
    });
    if stopped {
        return Ok(());
    }
    crate::bus_names::take(&connection, NAME, false)?;
    retry.joined();
    debug!("this desktop serves a screen reader's keys");
    relay(serving, &connection, &told)
}

fn relay(
    serving: &Arc<Serving>,
    connection: &zbus::Connection,
    told: &Receiver<Told>,
) -> zbus::Result<()> {
    for told in told {
        match told {
            // To the reader alone: a signal to nobody in particular goes to
            // every program that listens.
            Told::Key(reader, key) => zbus::block_on(connection.emit_signal(
                Some(reader),
                PATH,
                KEYBOARD,
                "KeyEvent",
                &(
                    key.released,
                    key.state,
                    key.keysym,
                    key.unichar,
                    key.keycode,
                ),
            ))?,
            Told::Left(name, had) => {
                if name == had || name == READER {
                    serving.change(|state| state.keys.gone(&had));
                }
            }
            Told::Closed | Told::Stopped => break,
        }
    }
    Ok(())
}

/// Sends each name that changed hands, and who had it, through `told`.
fn listen(mut messages: MessageStream, told: Sender<Told>) {
    thread::spawn(move || {
        for message in std::iter::from_fn(|| zbus::block_on(messages.next())).flatten() {
            let (name, had, _) = message
                .body()
                .deserialize::<(String, String, String)>()
                .expect("the bus itself sends NameOwnerChanged, as three names");
            if !had.is_empty() && told.send(Told::Left(name, had)).is_err() {
                break;
            }
        }
    });
}

struct KeyboardMonitor {
    serving: Arc<Serving>,
}

impl KeyboardMonitor {
    /// Runs `change` on what the caller asked for, if it is the reader.
    async fn asked(
        &self,
        header: &Header<'_>,
        connection: &zbus::Connection,
        change: impl FnOnce(&mut Grabs),
    ) -> fdo::Result<()> {
        let sender = header
            .sender()
            .ok_or_else(|| fdo::Error::Failed("no sender".into()))?
            .to_string();
        let bus = fdo::DBusProxy::new(connection).await?;
        let refused = || {
            fdo::Error::AccessDenied(format!(
                "only the owner of {READER} may ask for keys, as a screen reader is"
            ))
        };
        let owned = |owner: fdo::Result<zbus::names::OwnedUniqueName>| {
            owner.is_ok_and(|owner| owner.as_str() == sender)
        };
        let name = zbus::names::BusName::try_from(READER)?;
        if !owned(bus.get_name_owner(name.clone()).await) {
            return Err(refused());
        }
        self.serving
            .change(|state| state.keys.asked(&sender, change));
        // `relay` hears a reader leave, but one that left before this was
        // listed had nothing to end.
        if !owned(bus.get_name_owner(name).await) {
            self.serving.change(|state| state.keys.gone(&sender));
            return Err(refused());
        }
        Ok(())
    }
}

#[zbus::interface(name = "org.freedesktop.a11y.KeyboardMonitor")]
impl KeyboardMonitor {
    /// Takes every key, until `UngrabKeyboard`.
    async fn grab_keyboard(
        &self,
        #[zbus(header)] header: Header<'_>,
        #[zbus(connection)] connection: &zbus::Connection,
    ) -> fdo::Result<()> {
        self.asked(&header, connection, |grabs| grabs.grabbed = true)
            .await
    }

    async fn ungrab_keyboard(
        &self,
        #[zbus(header)] header: Header<'_>,
        #[zbus(connection)] connection: &zbus::Connection,
    ) -> fdo::Result<()> {
        self.asked(&header, connection, |grabs| grabs.grabbed = false)
            .await
    }

    /// Hears every key, until `UnwatchKeyboard`.
    async fn watch_keyboard(
        &self,
        #[zbus(header)] header: Header<'_>,
        #[zbus(connection)] connection: &zbus::Connection,
    ) -> fdo::Result<()> {
        self.asked(&header, connection, |grabs| grabs.watched = true)
            .await
    }

    async fn unwatch_keyboard(
        &self,
        #[zbus(header)] header: Header<'_>,
        #[zbus(connection)] connection: &zbus::Connection,
    ) -> fdo::Result<()> {
        self.asked(&header, connection, |grabs| grabs.watched = false)
            .await
    }

    /// Takes the keys of `modifiers`, each key pressed while one of them is
    /// held, and each of `keystrokes`: a keysym and its exact modifier mask.
    /// Replaces what an earlier call named.
    async fn set_key_grabs(
        &self,
        modifiers: Vec<u32>,
        keystrokes: Vec<(u32, u32)>,
        #[zbus(header)] header: Header<'_>,
        #[zbus(connection)] connection: &zbus::Connection,
    ) -> fdo::Result<()> {
        self.asked(&header, connection, |grabs| {
            grabs.modifiers = modifiers;
            grabs.keystrokes = keystrokes
                .into_iter()
                .map(|(keysym, state)| [keysym, state])
                .collect();
        })
        .await
    }

    #[zbus(signal)]
    async fn key_event(
        emitter: &zbus::object_server::SignalEmitter<'_>,
        released: bool,
        state: u32,
        keysym: u32,
        unichar: u32,
        keycode: u16,
    ) -> zbus::Result<()>;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(keycode: u16, released: bool) -> ScreenReaderKey {
        ScreenReaderKey {
            released,
            state: 0,
            keysym: 0x61,
            unichar: 0x61,
            keycode,
        }
    }

    fn read_by(name: &str) -> Keys {
        let mut keys = Keys::default();
        keys.asked(name, |grabs| grabs.watched = true);
        keys
    }

    #[test]
    fn a_locked_desk_lets_go_of_the_readers_keys_and_takes_none() {
        let mut keys = read_by(":1.7");
        assert_eq!(keys.heard(&key(38, false)), Some(":1.7".into()));

        assert_eq!(keys.lock(true), [(":1.7".to_string(), key(38, true))]);
        assert_eq!(keys.grabs(), Grabs::default());
        assert_eq!(keys.heard(&key(38, true)), None);
        assert_eq!(keys.heard(&key(39, false)), None);

        assert_eq!(keys.lock(false), []);
        assert!(keys.grabs().watched);
        // Pressed while locked, so the reader never heard it go down.
        assert_eq!(keys.heard(&key(39, true)), None);
    }

    #[test]
    fn what_a_reader_asks_for_on_a_locked_desk_waits_for_it_to_open() {
        let mut keys = Keys::default();
        keys.lock(true);
        keys.asked(":1.7", |grabs| grabs.grabbed = true);
        assert_eq!(keys.grabs(), Grabs::default());

        keys.lock(false);
        assert!(keys.grabs().grabbed);
    }

    #[test]
    fn a_reader_that_goes_takes_its_grabs_with_it() {
        let mut keys = read_by(":1.7");
        keys.gone(":1.8");
        assert!(keys.grabs().watched);
        keys.gone(":1.7");
        assert_eq!(keys.grabs(), Grabs::default());
        assert_eq!(keys.heard(&key(38, false)), None);
    }

    #[test]
    fn another_reader_starts_with_nothing() {
        let mut keys = read_by(":1.7");
        keys.asked(":1.9", |grabs| grabs.modifiers = vec![0xff63]);
        let grabs = keys.grabs();
        assert!(!grabs.watched);
        assert_eq!(grabs.modifiers, [0xff63]);
    }
}

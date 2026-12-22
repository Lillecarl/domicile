//! The relay that lets an agent on the web, such as claude.ai, reach a desk
//! behind a router, without seeing what they say.
//!
//! A desk dials the relay's desk port and proves it holds an Ed25519 key;
//! its address is `<label>.<zone>`, the label named for that key
//! ([`label`]). A client connecting to that address on the public port is
//! passed to the desk whole: the relay reads only the server name in its TLS
//! ClientHello ([`sni`]), asks the desk to open a connection back, and
//! splices the two. TLS ends on the desk, with a certificate the desk holds,
//! so the relay never has a key that decrypts the traffic. See
//! `docs/AGENTS.md`.

pub mod options;
pub mod sni;

use std::collections::HashMap;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use ed25519_dalek::{Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use sni::{server_name, Hello};

/// What a desk signs, before the relay's challenge, to prove its key.
pub const PROOF_CONTEXT: &[u8] = b"domicile-relay v1 desk ";

/// How long a client has for its whole hello, a desk for its first lines, and
/// a desk to open a connection it was asked for.
pub const PATIENCE: Duration = Duration::from_secs(10);

/// How long a desk may say nothing before it is taken for gone: three of the
/// blank lines it sends every 30 seconds. One whose network dropped never
/// hangs up.
const MOST_SILENCE: Duration = Duration::from_secs(90);

/// How long either side of a client's connection may say or take nothing
/// before it is taken for gone, so ones whose network dropped don't fill the
/// relay. Longer than an agent waits on any call.
const MOST_IDLE: Duration = Duration::from_secs(60 * 60);

/// How long the relay waits before accepting a connection again after one
/// failed, as when it is out of file descriptors or threads until others
/// close.
const ACCEPT_AGAIN: Duration = Duration::from_secs(1);

/// How often the relay says a port is full, while it is.
const SAY_FULL_AGAIN: Duration = Duration::from_secs(60);

/// The most connections on each port that have yet to say who they are for.
/// One takes a few round trips, so hundreds a second open within it.
const MOST_OPENING: usize = 512;

/// The most clients connected at once. Each takes two threads and four
/// sockets' worth of memory, about 130 KB, so with their desks they fit in
/// 256 MB.
const MOST_CLIENTS: usize = 1024;

/// The most connections desks hold at once: one for each client, and as many
/// again for the desks themselves.
const MOST_DESKS: usize = 2 * MOST_CLIENTS;

/// The longest line a desk may send.
const LONGEST_LINE: u64 = 4096;

/// How long a side of a connection goes quiet before what it sends next is
/// timed as a burst of its own, such as the next request on a kept
/// connection.
const BURST_GAP: Duration = Duration::from_millis(20);

/// The most bursts a connection's timings list for each side.
const MOST_BURSTS: usize = 64;

/// What a desk sends the relay, one JSON object a line.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DeskSays {
    /// Starts a desk's connection: its public key, in hex.
    Hello { key: String },
    /// Its signature, in hex, of [`PROOF_CONTEXT`] and the challenge.
    Signature { signature: String },
    /// Starts a connection the relay asked it to open; after this line, the
    /// client's bytes.
    Accept { token: String },
}

/// What the relay sends a desk, one JSON object a line.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RelaySays {
    /// Bytes for the desk to sign, in hex.
    Challenge {
        challenge: String,
    },
    /// The desk is reachable at `host`.
    Welcome {
        host: String,
    },
    /// A client is waiting: open a connection and accept `token`.
    Open {
        token: String,
    },
    Refused {
        why: String,
    },
}

/// The label of the desk holding `key`: 16 letters and digits from its
/// SHA-256, so an address can't be claimed without the key.
pub fn label(key: &[u8; 32]) -> String {
    const LETTERS: &[u8; 32] = b"abcdefghijklmnopqrstuvwxyz234567";
    let digest = Sha256::digest(key);
    // 80 bits, five at a time.
    let bits = digest[..10]
        .iter()
        .fold(0u128, |bits, byte| bits << 8 | u128::from(*byte));
    (0..16)
        .rev()
        .map(|at| char::from(LETTERS[(bits >> (at * 5) & 31) as usize]))
        .collect()
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub fn unhex(text: &str) -> Option<Vec<u8>> {
    if !text.len().is_multiple_of(2) {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(text.get(at..at + 2)?, 16).ok())
        .collect()
}

/// A desk dialed in.
struct Desk {
    control: Arc<Control>,
    /// Which connection this is, so an old one ending doesn't drop a new.
    generation: u64,
}

/// The relay's side of a desk's connection, to ask it to open more.
struct Control {
    stream: TcpStream,
    /// Held while a line is written, so two clients' never mix.
    turn: Mutex<()>,
}

impl Control {
    /// Asks the desk to open a connection for `token`. A desk that can't be
    /// asked is hung up on: part of the line may have gone.
    fn ask(&self, token: String) -> io::Result<()> {
        let _turn = self.turn.lock().unwrap();
        said(&self.stream, &RelaySays::Open { token }).inspect_err(|_| self.hang_up())
    }

    fn hang_up(&self) {
        let _ = self.stream.shutdown(Shutdown::Both);
    }
}

/// A client waiting for its desk to open a connection.
struct Waiting {
    client: TcpStream,
    /// What was read of it to find its desk, for the desk to read first.
    read: Vec<u8>,
    /// How it is timed, if the relay times connections.
    timing: Option<Timing>,
    /// Its place among the clients.
    place: Place,
    /// Dropped once its desk opens the connection, which ends the wait.
    waited_for: mpsc::Sender<()>,
}

/// When a client's connection reached each step, from its being accepted.
struct Timing {
    number: u64,
    /// The first letters of its desk's label: enough to tell desks apart in
    /// the relay's log, not to reach one.
    desk: String,
    accepted: Instant,
    hello: Duration,
    asked: Duration,
}

/// When each burst on one side of a connection began, from the connection
/// being accepted, and its bytes.
#[derive(Debug, Default, PartialEq, Eq)]
struct Bursts {
    started: Vec<(Duration, usize)>,
    /// Bursts past [`MOST_BURSTS`], counted but not listed.
    more: usize,
    last: Option<Duration>,
}

impl Bursts {
    /// Counts `bytes` read `at`, from the connection being accepted.
    fn read(&mut self, at: Duration, bytes: usize) {
        let quiet = self
            .last
            .is_none_or(|last| at.saturating_sub(last) >= BURST_GAP);
        self.last = Some(at);
        if !quiet {
            if self.more == 0 {
                if let Some((_, total)) = self.started.last_mut() {
                    *total += bytes;
                }
            }
        } else if self.started.len() < MOST_BURSTS {
            self.started.push((at, bytes));
        } else {
            self.more += 1;
        }
    }

    /// Each burst as `+<ms> <bytes>B`, then how many more there were.
    fn listed(&self) -> String {
        let mut listed = self
            .started
            .iter()
            .map(|(at, bytes)| format!("+{} {bytes}B", at.as_millis()))
            .collect::<Vec<_>>();
        if self.more > 0 {
            listed.push(format!("and {} more", self.more));
        }
        match listed.is_empty() {
            true => "nothing".to_string(),
            false => listed.join(", "),
        }
    }
}

/// What the relay holds at once, and how long it waits.
struct Limits {
    /// As [`PATIENCE`].
    patience: Duration,
    /// As [`MOST_IDLE`].
    idle: Duration,
    /// Connections on each port that have yet to open.
    opening: usize,
    /// Connections on the public port.
    clients: usize,
    /// Connections on the desk port.
    desks: usize,
}

impl Default for Limits {
    fn default() -> Limits {
        Limits {
            patience: PATIENCE,
            idle: MOST_IDLE,
            opening: MOST_OPENING,
            clients: MOST_CLIENTS,
            desks: MOST_DESKS,
        }
    }
}

/// How many connections are open, and the most there may be.
struct Room {
    taken: Arc<AtomicUsize>,
    most: usize,
}

impl Room {
    fn new(most: usize) -> Room {
        Room {
            taken: Arc::default(),
            most,
        }
    }

    /// Takes a place for a connection, if there is one.
    fn place(&self) -> Option<Place> {
        let place = Place(Arc::clone(&self.taken));
        // Dropping the place gives it back.
        (self.taken.fetch_add(1, Ordering::SeqCst) < self.most).then_some(place)
    }
}

/// A connection's place in a [`Room`], until it drops.
struct Place(Arc<AtomicUsize>);

impl Drop for Place {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

/// The start of a connection, whose reads all end by `until`, however little
/// each brings.
pub struct Opening {
    stream: TcpStream,
    /// `None` once the connection has opened.
    until: Option<Instant>,
}

impl Opening {
    pub fn new(stream: TcpStream, until: Instant) -> Opening {
        Opening {
            stream,
            until: Some(until),
        }
    }

    /// Fails the connection's reads and writes once it says or takes nothing
    /// for `idle`, from when it opens.
    fn let_go_after(&self, idle: Duration) -> io::Result<()> {
        self.stream
            .set_read_timeout(Some(idle))
            .and_then(|()| self.stream.set_write_timeout(Some(idle)))
    }

    /// The connection, opened. Its read timeout is what the last read left it.
    pub fn opened(self) -> TcpStream {
        self.stream
    }
}

impl Write for Opening {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.stream.write(bytes)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.stream.flush()
    }
}

impl Read for Opening {
    fn read(&mut self, into: &mut [u8]) -> io::Result<usize> {
        if let Some(until) = self.until {
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err(io::ErrorKind::TimedOut.into());
            }
            self.stream.set_read_timeout(Some(left))?;
        }
        self.stream.read(into)
    }
}

/// Says a line of the relay's connection timings.
pub type Says = Box<dyn Fn(&str) + Send + Sync>;

/// The relay for addresses under `zone`.
pub struct Relay {
    zone: String,
    desks: Mutex<HashMap<String, Desk>>,
    waiting: Mutex<HashMap<String, Waiting>>,
    random: Mutex<Box<dyn FnMut() -> [u8; 32] + Send>>,
    generations: AtomicU64,
    /// Where connection timings go, if they are said at all.
    timings: Option<Says>,
    connections: AtomicU64,
    limits: Limits,
}

impl Relay {
    /// `random` makes challenges and tokens.
    pub fn new(zone: &str, random: impl FnMut() -> [u8; 32] + Send + 'static) -> Arc<Relay> {
        Relay::timed(zone, random, None)
    }

    /// As [`Relay::new`], saying to `timings`, once each client's connection
    /// ends, when it reached each step and when each burst of bytes went each
    /// way, all from its being accepted, on this relay's clock alone. It says
    /// nothing of who connected or what they sent.
    pub fn timed(
        zone: &str,
        random: impl FnMut() -> [u8; 32] + Send + 'static,
        timings: Option<Says>,
    ) -> Arc<Relay> {
        Relay::limited(zone, random, timings, Limits::default())
    }

    fn limited(
        zone: &str,
        random: impl FnMut() -> [u8; 32] + Send + 'static,
        timings: Option<Says>,
        limits: Limits,
    ) -> Arc<Relay> {
        Arc::new(Relay {
            zone: zone.trim_matches('.').to_ascii_lowercase(),
            desks: Mutex::new(HashMap::new()),
            waiting: Mutex::new(HashMap::new()),
            random: Mutex::new(Box::new(random)),
            generations: AtomicU64::new(0),
            timings,
            connections: AtomicU64::new(0),
            limits,
        })
    }

    /// Serves clients on `public` and desks on `desks`, each connection on a
    /// thread of its own, for good.
    pub fn serve(self: &Arc<Self>, public: TcpListener, desks: TcpListener) {
        let relay = Arc::clone(self);
        thread::spawn(move || {
            let limits = &relay.limits;
            each_accepted(&desks, "desk", limits.desks, limits.opening, || {
                let relay = Arc::clone(&relay);
                move |desk, place, opening| relay.desk(desk, place, opening)
            });
        });
        let limits = &self.limits;
        each_accepted(&public, "public", limits.clients, limits.opening, || {
            let relay = Arc::clone(self);
            move |client, place, opening| relay.client(client, place, opening)
        });
    }

    fn secret(&self) -> String {
        hex(&(self.random.lock().unwrap())())
    }

    /// A client on the public port: find its desk and ask it to connect.
    /// `_opening` is held until the desk does.
    fn client(self: Arc<Self>, client: TcpStream, place: Place, _opening: Place) {
        let accepted = Instant::now();
        // Each write goes out at once. Nagle's algorithm would hold one back
        // until the last is acknowledged, which a peer delays ~40 ms.
        if client.set_nodelay(true).is_err() {
            return;
        }
        let mut client = Opening::new(client, accepted + self.limits.patience);
        let mut read = Vec::new();
        let host = loop {
            let mut chunk = [0; 2048];
            match client.read(&mut chunk) {
                Ok(0) | Err(_) => return,
                Ok(count) => read.extend(&chunk[..count]),
            }
            match server_name(&read) {
                Hello::Named(host) => break host,
                Hello::Unnamed => return,
                Hello::Incomplete if read.len() > sni::MOST_BYTES => return,
                Hello::Incomplete => {}
            }
        };
        let Some(label) = host
            .strip_suffix(&self.zone)
            .and_then(|rest| rest.strip_suffix('.'))
            .filter(|label| !label.contains('.'))
        else {
            return;
        };
        let hello = accepted.elapsed();
        let token = self.secret();
        let timing = self.timings.as_ref().map(|_| Timing {
            number: self.connections.fetch_add(1, Ordering::SeqCst),
            desk: label.chars().take(4).collect(),
            accepted,
            hello,
            asked: accepted.elapsed(),
        });
        if client.let_go_after(self.limits.idle).is_err() {
            return;
        }
        let client = client.opened();
        let (waited_for, opened) = mpsc::channel();
        // The client waits before its desk is asked: a desk can accept as soon
        // as it hears, and one that found no client would be hung up on.
        self.waiting.lock().unwrap().insert(
            token.clone(),
            Waiting {
                client,
                read,
                timing,
                place,
                waited_for,
            },
        );
        // The list is free while a desk is asked: one that reads nothing holds
        // up only its own clients.
        let control = self
            .desks
            .lock()
            .unwrap()
            .get(label)
            .map(|desk| Arc::clone(&desk.control));
        let asked = control.map(|control| control.ask(token.clone()));
        if !matches!(asked, Some(Ok(()))) {
            // Dropping the client hangs up on it.
            self.waiting.lock().unwrap().remove(&token);
            return;
        }
        // A desk that doesn't open it in time leaves the client hung up on.
        if opened.recv_timeout(self.limits.patience) == Err(RecvTimeoutError::Timeout) {
            self.waiting.lock().unwrap().remove(&token);
        }
    }

    /// A connection on the desk port: a desk dialing in, or opening a
    /// connection it was asked to. `_place` is held until it ends.
    fn desk(self: Arc<Self>, stream: TcpStream, _place: Place, opening: Place) {
        let until = Instant::now() + self.limits.patience;
        // As in `client`: no write waits on an acknowledgment.
        if stream.set_nodelay(true).is_err() {
            return;
        }
        let Ok(reading) = stream.try_clone() else {
            return;
        };
        let mut reader = BufReader::new(Opening::new(reading, until));
        match heard(&mut reader) {
            Some(DeskSays::Hello { key }) => self.dialed_in(stream, reader, &key, opening),
            Some(DeskSays::Accept { token }) => {
                let Some(waiting) = self.waiting.lock().unwrap().remove(&token) else {
                    return;
                };
                drop((opening, waiting.waited_for));
                let _client_place = waiting.place;
                let ready = reader
                    .get_ref()
                    .let_go_after(self.limits.idle)
                    .and_then(|()| (&stream).write_all(&waiting.read));
                if ready.is_err() {
                    return;
                }
                // Anything the desk sent after its line is the client's.
                let early = reader.buffer().to_vec();
                let opened = waiting
                    .timing
                    .as_ref()
                    .map(|timing| timing.accepted.elapsed());
                let (up, down) = spliced(
                    waiting.client,
                    stream,
                    &early,
                    waiting.timing.as_ref().map(|timing| timing.accepted),
                );
                if let (Some(say), Some(timing), Some(opened)) =
                    (&self.timings, &waiting.timing, opened)
                {
                    say(&format!(
                        "connection {} to desk {}…: hello +{} ms, desk asked +{} ms, desk opened +{} ms, closed +{} ms; in: {}; out: {}",
                        timing.number,
                        timing.desk,
                        timing.hello.as_millis(),
                        timing.asked.as_millis(),
                        opened.as_millis(),
                        timing.accepted.elapsed().as_millis(),
                        up.listed(),
                        down.listed(),
                    ));
                }
            }
            _ => {
                let _ = said(
                    &stream,
                    &RelaySays::Refused {
                        why: "start with hello or accept".into(),
                    },
                );
            }
        }
    }

    /// A desk dialing in with `key`, listed until it goes.
    fn dialed_in(
        &self,
        stream: TcpStream,
        mut reader: BufReader<Opening>,
        key: &str,
        opening: Place,
    ) {
        let refuse = |why: &str| {
            let _ = said(&stream, &RelaySays::Refused { why: why.into() });
        };
        let Some(key) = unhex(key)
            .and_then(|key| <[u8; 32]>::try_from(key).ok())
            .and_then(|key| VerifyingKey::from_bytes(&key).ok())
        else {
            return refuse("the key is not an Ed25519 public key");
        };
        let challenge = self.secret();
        if said(
            &stream,
            &RelaySays::Challenge {
                challenge: challenge.clone(),
            },
        )
        .is_err()
        {
            return;
        }
        let Some(DeskSays::Signature { signature }) = heard(&mut reader) else {
            return refuse("sign the challenge");
        };
        let mut signed = PROOF_CONTEXT.to_vec();
        signed.extend(challenge.as_bytes());
        let proved = unhex(&signature)
            .and_then(|bytes| Signature::from_slice(&bytes).ok())
            .is_some_and(|signature| key.verify_strict(&signed, &signature).is_ok());
        if !proved {
            return refuse("the signature does not match the key");
        }
        let label = label(key.as_bytes());
        let host = format!("{label}.{}", self.zone);
        if said(&stream, &RelaySays::Welcome { host }).is_err() {
            return;
        }
        drop(opening);
        reader.get_mut().until = None;
        let limited = stream
            .set_read_timeout(Some(MOST_SILENCE))
            .and_then(|()| stream.set_write_timeout(Some(self.limits.patience)));
        if limited.is_err() {
            return;
        }
        let control = Arc::new(Control {
            stream,
            turn: Mutex::new(()),
        });
        let generation = self.generations.fetch_add(1, Ordering::SeqCst);
        // The newest connection for a key wins; the old one is hung up.
        if let Some(old) = self.desks.lock().unwrap().insert(
            label.clone(),
            Desk {
                control,
                generation,
            },
        ) {
            old.control.hang_up();
        }
        // It sends only its heartbeats; their stopping, or its connection
        // ending, is it going.
        let _ = io::copy(&mut reader, &mut io::sink());
        let mut desks = self.desks.lock().unwrap();
        if desks
            .get(&label)
            .is_some_and(|desk| desk.generation == generation)
        {
            desks.remove(&label);
        }
    }
}

/// Serves each connection `listener`, the `port` port, accepts, for good, on
/// a thread of its own running what `server` makes: at most `most` at once,
/// `most_opening` of them yet to open. One past either is hung up on. The
/// relay waits [`ACCEPT_AGAIN`] after failing to accept or start one, so that
/// never ends it for every desk.
#[expect(
    clippy::print_stderr,
    reason = "the relay runs apart from any desktop, with no leveled logger; its host reads its stderr"
)]
fn each_accepted<Serve: FnOnce(TcpStream, Place, Place) + Send + 'static>(
    listener: &TcpListener,
    port: &str,
    most: usize,
    most_opening: usize,
    server: impl Fn() -> Serve,
) {
    let (open, opening) = (Room::new(most), Room::new(most_opening));
    let mut said_full: Option<Instant> = None;
    loop {
        let started = listener.accept().and_then(|(accepted, _)| {
            let (Some(place), Some(opening)) = (open.place(), opening.place()) else {
                if said_full.is_none_or(|said| said.elapsed() >= SAY_FULL_AGAIN) {
                    eprintln!("domicile-relay: the {port} port is full, so it hangs up on more");
                    said_full = Some(Instant::now());
                }
                return Ok(());
            };
            let serve = server();
            thread::Builder::new()
                .spawn(move || serve(accepted, place, opening))
                .map(drop)
        });
        if let Err(why) = started {
            eprintln!("domicile-relay: could not take a connection: {why}");
            thread::sleep(ACCEPT_AGAIN);
        }
    }
}

fn said(mut stream: &TcpStream, message: &RelaySays) -> io::Result<()> {
    let mut line = serde_json::to_vec(message).expect("it serializes");
    line.push(b'\n');
    stream.write_all(&line)
}

fn heard(reader: &mut impl BufRead) -> Option<DeskSays> {
    let mut line = String::new();
    reader
        .by_ref()
        .take(LONGEST_LINE)
        .read_line(&mut line)
        .ok()?;
    serde_json::from_str(line.trim()).ok()
}

/// Passes bytes both ways until either side ends, `early` going to the
/// client first: the bursts that went to the desk and to the client, timed
/// from `accepted` if it is given.
fn spliced(
    client: TcpStream,
    desk: TcpStream,
    early: &[u8],
    accepted: Option<Instant>,
) -> (Bursts, Bursts) {
    let (Ok(mut client_reads), Ok(mut desk_writes)) = (client.try_clone(), desk.try_clone()) else {
        return (Bursts::default(), Bursts::default());
    };
    let up = thread::Builder::new().spawn(move || {
        let mut bursts = Bursts::default();
        let _ = copied(&mut client_reads, &mut desk_writes, accepted, &mut bursts);
        let _ = desk_writes.shutdown(Shutdown::Write);
        bursts
    });
    let Ok(up) = up else {
        return (Bursts::default(), Bursts::default());
    };
    let (mut desk_reads, mut client_writes) = (desk, client);
    let mut down = Bursts::default();
    if client_writes.write_all(early).is_ok() {
        // The desk's reader may have read past its line; that went first.
        if let (Some(accepted), false) = (accepted, early.is_empty()) {
            down.read(accepted.elapsed(), early.len());
        }
        let _ = copied(&mut desk_reads, &mut client_writes, accepted, &mut down);
    }
    let _ = client_writes.shutdown(Shutdown::Write);
    (up.join().unwrap_or_default(), down)
}

/// Copies `from` to `to` until `from` ends, counting each read in `bursts`
/// when timed from `accepted`.
fn copied(
    from: &mut impl Read,
    to: &mut impl Write,
    accepted: Option<Instant>,
    bursts: &mut Bursts,
) -> io::Result<()> {
    let mut read = [0; 16 * 1024];
    loop {
        let count = from.read(&mut read)?;
        if count == 0 {
            return Ok(());
        }
        if let Some(accepted) = accepted {
            bursts.read(accepted.elapsed(), count);
        }
        to.write_all(&read[..count])?;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ms(ms: u64) -> Duration {
        Duration::from_millis(ms)
    }

    #[test]
    fn reads_close_together_are_one_burst_and_a_pause_starts_another() {
        let mut bursts = Bursts::default();
        bursts.read(ms(5), 100);
        bursts.read(ms(10), 50);
        bursts.read(ms(4000), 7);
        assert_eq!(bursts.started, vec![(ms(5), 150), (ms(4000), 7)]);
        assert_eq!(bursts.listed(), "+5 150B, +4000 7B");
    }

    #[test]
    fn bursts_past_the_most_are_counted_not_listed() {
        let mut bursts = Bursts::default();
        for at in 0..MOST_BURSTS as u64 + 2 {
            bursts.read(ms(at * 100), 1);
        }
        assert_eq!(bursts.started.len(), MOST_BURSTS);
        assert!(bursts.listed().ends_with("and 2 more"));
        assert_eq!(Bursts::default().listed(), "nothing");
    }

    const ZONE: &str = "relay.example";

    /// A relay, its public and desk ports, and its secrets all one value.
    fn relay() -> (Arc<Relay>, u16, u16) {
        limited(Limits::default())
    }

    /// As [`relay`], within `limits`.
    fn limited(limits: Limits) -> (Arc<Relay>, u16, u16) {
        let public = TcpListener::bind("127.0.0.1:0").unwrap();
        let desks = TcpListener::bind("127.0.0.1:0").unwrap();
        let ports = (
            public.local_addr().unwrap().port(),
            desks.local_addr().unwrap().port(),
        );
        let relay = Relay::limited(ZONE, || [1; 32], None, limits);
        let serving = Arc::clone(&relay);
        thread::spawn(move || serving.serve(public, desks));
        (relay, ports.0, ports.1)
    }

    /// Dials in as the desk whose key's seed is `seed`: its label and its
    /// connection, once the relay lists it.
    fn dialed_in(relay: &Relay, port: u16, seed: u8) -> (String, BufReader<TcpStream>) {
        use ed25519_dalek::Signer;
        let key = ed25519_dalek::SigningKey::from_bytes(&[seed; 32]);
        let mut desk = TcpStream::connect(("127.0.0.1", port)).unwrap();
        desk.set_read_timeout(Some(ms(5000))).unwrap();
        let mut reader = BufReader::new(desk.try_clone().unwrap());
        let challenge = hex(&[1; 32]);
        let signed = [PROOF_CONTEXT, challenge.as_bytes()].concat();
        let hello = DeskSays::Hello {
            key: hex(key.verifying_key().as_bytes()),
        };
        let signature = DeskSays::Signature {
            signature: hex(&key.sign(&signed).to_bytes()),
        };
        for says in [hello, signature] {
            writeln!(desk, "{}", serde_json::to_string(&says).unwrap()).unwrap();
            reader.read_line(&mut String::new()).unwrap();
        }
        let label = label(key.verifying_key().as_bytes());
        let deadline = Instant::now() + ms(5000);
        while !relay
            .desks
            .try_lock()
            .is_ok_and(|desks| desks.contains_key(&label))
        {
            assert!(Instant::now() < deadline, "the relay never listed it");
            thread::sleep(ms(1));
        }
        (label, reader)
    }

    /// A client connecting to the desk at `label`.
    fn client(port: u16, label: &str) -> TcpStream {
        let mut client = TcpStream::connect(("127.0.0.1", port)).unwrap();
        client
            .write_all(&sni::client_hello(&format!("{label}.{ZONE}")))
            .unwrap();
        client
    }

    #[test]
    fn a_desk_that_reads_nothing_holds_up_no_other() {
        let (relay, public, desks) = relay();
        let (stuck, _unread) = dialed_in(&relay, desks, 1);
        let control = Arc::clone(&relay.desks.lock().unwrap()[&stuck].control);
        let mut control = &control.stream;
        control.set_nonblocking(true).unwrap();
        while control.write(&[b' '; 64 * 1024]).is_ok() {}
        control.set_nonblocking(false).unwrap();
        let _waits = client(public, &stuck);
        while relay.waiting.lock().unwrap().is_empty() {
            thread::sleep(ms(1));
        }

        let (other, mut reader) = dialed_in(&relay, desks, 2);
        let _client = client(public, &other);
        let mut asked = String::new();
        reader.read_line(&mut asked).unwrap();
        assert!(asked.starts_with("{\"open\""), "{asked}");
    }

    #[test]
    fn a_desk_silent_past_its_heartbeats_is_let_go() {
        let (relay, _, desks) = relay();
        let (label, _desk) = dialed_in(&relay, desks, 1);
        let desks = relay.desks.lock().unwrap();
        assert_eq!(
            desks[&label].control.stream.read_timeout().unwrap(),
            Some(MOST_SILENCE)
        );
    }

    /// How long a test waits for the relay before failing.
    const LONG: Duration = Duration::from_secs(5);

    /// Limits no test reaches, but those it sets.
    fn roomy() -> Limits {
        Limits {
            patience: Duration::from_secs(60),
            ..Limits::default()
        }
    }

    /// Whether the relay hangs up on `stream` having said nothing.
    fn hung_up_on(mut stream: &TcpStream) -> bool {
        stream.set_read_timeout(Some(LONG)).unwrap();
        match stream.read(&mut [0; 64]) {
            Ok(count) => count == 0,
            Err(why) => why.kind() == io::ErrorKind::ConnectionReset,
        }
    }

    #[test]
    fn a_connection_opening_a_byte_at_a_time_is_hung_up_on() {
        let (_relay, public, desks) = limited(Limits {
            patience: ms(200),
            ..Limits::default()
        });
        let hello = sni::client_hello(&format!("{}.{ZONE}", "a".repeat(200)));
        let line = format!("{{\"hello\":{{\"key\":\"{}", "0".repeat(1000));
        for (port, opening) in [(public, hello), (desks, line.into_bytes())] {
            let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
            // Each byte comes well within the patience, and all of them well
            // past it.
            let sent = opening[..100].iter().all(|byte| {
                thread::sleep(ms(20));
                stream.write_all(&[*byte]).is_ok()
            });
            assert!(!sent, "port {port} waited for it all");
        }
    }

    #[test]
    fn connections_past_the_most_opening_are_hung_up_on_until_one_goes() {
        let (relay, public, desks) = limited(Limits {
            opening: 1,
            ..roomy()
        });
        let (label, mut control) = dialed_in(&relay, desks, 1);
        for port in [public, desks] {
            let idle = TcpStream::connect(("127.0.0.1", port)).unwrap();
            let another = TcpStream::connect(("127.0.0.1", port)).unwrap();
            assert!(hung_up_on(&another), "port {port}");
            drop(idle);
        }
        let _client = asked_for(&mut control, public, &label);
    }

    #[test]
    fn a_client_whose_desk_opened_is_no_longer_opening() {
        let (relay, public, desks) = limited(Limits {
            opening: 1,
            ..roomy()
        });
        let (label, mut control) = dialed_in(&relay, desks, 1);
        let (_client, token) = asked_for(&mut control, public, &label);
        let _opened = accepted(desks, token);
        asked_for(&mut control, public, &label);
    }

    #[test]
    fn a_client_and_desk_that_say_nothing_are_let_go() {
        let (relay, public, desks) = limited(Limits {
            idle: ms(100),
            ..roomy()
        });
        let (label, mut control) = dialed_in(&relay, desks, 1);
        let (client, token) = asked_for(&mut control, public, &label);
        let _opened = accepted(desks, token);
        assert!(hung_up_on(&client));
    }

    #[test]
    fn a_client_that_reads_nothing_is_let_go() {
        let (relay, public, desks) = limited(Limits {
            idle: ms(100),
            ..roomy()
        });
        let (label, mut control) = dialed_in(&relay, desks, 1);
        let (_client, token) = asked_for(&mut control, public, &label);
        let mut opened = accepted(desks, token);
        opened.set_write_timeout(Some(LONG)).unwrap();
        let ended = loop {
            if let Err(why) = opened.write_all(&[0; 64 * 1024]) {
                break why.kind();
            }
        };
        assert_ne!(ended, io::ErrorKind::WouldBlock, "the relay kept it");
    }

    #[test]
    fn clients_past_the_most_are_hung_up_on_until_one_goes() {
        let (relay, public, desks) = limited(Limits {
            clients: 1,
            ..roomy()
        });
        let (label, mut control) = dialed_in(&relay, desks, 1);
        let (first, token) = asked_for(&mut control, public, &label);
        let opened = accepted(desks, token);
        assert!(hung_up_on(&client(public, &label)));
        drop((first, opened));
        asked_for(&mut control, public, &label);
    }

    #[test]
    fn desks_past_the_most_are_hung_up_on() {
        let (relay, _, desks) = limited(Limits {
            desks: 1,
            ..roomy()
        });
        let _first = dialed_in(&relay, desks, 1);
        let another = TcpStream::connect(("127.0.0.1", desks)).unwrap();
        assert!(hung_up_on(&another));
    }

    /// A client the relay asks the desk at `label` to open for, trying until
    /// it has room, and the token it asks with.
    fn asked_for(
        control: &mut BufReader<TcpStream>,
        public: u16,
        label: &str,
    ) -> (TcpStream, String) {
        let deadline = Instant::now() + LONG;
        control.get_ref().set_read_timeout(Some(ms(10))).unwrap();
        let mut asked = String::new();
        let mut trying = client(public, label);
        while control.read_line(&mut asked).is_err() {
            assert!(Instant::now() < deadline, "the relay never had room");
            trying.set_nonblocking(true).unwrap();
            let waits = trying
                .read(&mut [0])
                .is_err_and(|why| why.kind() == io::ErrorKind::WouldBlock);
            trying.set_nonblocking(false).unwrap();
            if !waits {
                trying = client(public, label);
            }
        }
        let RelaySays::Open { token } = serde_json::from_str(&asked).unwrap() else {
            panic!("{asked}");
        };
        (trying, token)
    }

    /// Opens the desk's connection for `token`.
    fn accepted(port: u16, token: String) -> TcpStream {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let line = serde_json::to_string(&DeskSays::Accept { token }).unwrap();
        writeln!(stream, "{line}").unwrap();
        // The client's hello comes first, once the relay joins the two.
        stream.set_read_timeout(Some(LONG)).unwrap();
        stream.read_exact(&mut [0; 16]).unwrap();
        stream
    }
}

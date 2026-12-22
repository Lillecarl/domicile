//! Tests for the relay: desks dial in and prove their key, and clients are
//! passed to them whole.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use domicile_relay::{hex, label, DeskSays, Relay, RelaySays, PROOF_CONTEXT};
use ed25519_dalek::{Signer, SigningKey};

const ZONE: &str = "relay.example";

/// A relay on ports of its own: (public, desks).
fn relay() -> (u16, u16) {
    timed_relay(None)
}

/// As [`relay`], saying its connection timings to `timings`.
fn timed_relay(timings: Option<domicile_relay::Says>) -> (u16, u16) {
    let public = TcpListener::bind("127.0.0.1:0").unwrap();
    let desks = TcpListener::bind("127.0.0.1:0").unwrap();
    let ports = (
        public.local_addr().unwrap().port(),
        desks.local_addr().unwrap().port(),
    );
    let counter = AtomicU8::new(0);
    let relay = Relay::timed(
        ZONE,
        move || [counter.fetch_add(1, Ordering::SeqCst); 32],
        timings,
    );
    thread::spawn(move || relay.serve(public, desks));
    ports
}

/// A desk's line-speaking connection to the relay.
struct Line {
    stream: TcpStream,
    reader: BufReader<TcpStream>,
}

impl Line {
    fn to(port: u16) -> Line {
        let stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let reader = BufReader::new(stream.try_clone().unwrap());
        Line { stream, reader }
    }

    fn say(&mut self, message: &DeskSays) {
        let mut line = serde_json::to_vec(message).unwrap();
        line.push(b'\n');
        self.stream.write_all(&line).unwrap();
    }

    fn hear(&mut self) -> Option<RelaySays> {
        let mut line = String::new();
        self.reader.read_line(&mut line).ok()?;
        serde_json::from_str(line.trim()).ok()
    }
}

/// Dials in as the desk holding `key`, signing with `signer`: the host it is
/// welcomed at, and its connection.
fn dialed_in(port: u16, key: &SigningKey, signer: &SigningKey) -> (Option<RelaySays>, Line) {
    let mut line = Line::to(port);
    line.say(&DeskSays::Hello {
        key: hex(key.verifying_key().as_bytes()),
    });
    let Some(RelaySays::Challenge { challenge }) = line.hear() else {
        panic!("no challenge");
    };
    let mut signed = PROOF_CONTEXT.to_vec();
    signed.extend(challenge.as_bytes());
    line.say(&DeskSays::Signature {
        signature: hex(&signer.sign(&signed).to_bytes()),
    });
    (line.hear(), line)
}

fn key(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32])
}

fn client_hello(name: &str) -> Vec<u8> {
    let mut list = vec![0];
    list.extend((name.len() as u16).to_be_bytes());
    list.extend(name.as_bytes());
    let mut extension = vec![0, 0];
    extension.extend(((list.len() + 2) as u16).to_be_bytes());
    extension.extend((list.len() as u16).to_be_bytes());
    extension.extend(list);
    let mut body = vec![3, 3];
    body.extend([7; 32]);
    body.extend([0, 0, 2, 0x13, 0x01, 1, 0]);
    body.extend((extension.len() as u16).to_be_bytes());
    body.extend(extension);
    let mut handshake = vec![1];
    handshake.extend(&(body.len() as u32).to_be_bytes()[1..]);
    handshake.extend(body);
    let mut record = vec![22, 3, 1];
    record.extend((handshake.len() as u16).to_be_bytes());
    record.extend(handshake);
    record
}

#[test]
fn a_desk_proving_its_key_is_welcomed_at_its_label() {
    let (_, desks) = relay();
    let (welcome, _line) = dialed_in(desks, &key(1), &key(1));
    assert_eq!(
        welcome,
        Some(RelaySays::Welcome {
            host: format!("{}.{ZONE}", label(key(1).verifying_key().as_bytes()))
        })
    );
    assert_eq!(label(key(1).verifying_key().as_bytes()).len(), 16);
    assert_ne!(
        label(key(1).verifying_key().as_bytes()),
        label(key(2).verifying_key().as_bytes())
    );
}

#[test]
fn a_desk_signing_with_another_key_is_refused() {
    let (_, desks) = relay();
    let (refused, _line) = dialed_in(desks, &key(1), &key(2));
    assert!(
        matches!(refused, Some(RelaySays::Refused { .. })),
        "{refused:?}"
    );
}

#[test]
fn a_client_for_a_desk_is_passed_to_it_whole_both_ways() {
    let (public, desks) = relay();
    let (_, mut control) = dialed_in(desks, &key(1), &key(1));
    let host = format!("{}.{ZONE}", label(key(1).verifying_key().as_bytes()));

    let mut client = TcpStream::connect(("127.0.0.1", public)).unwrap();
    client
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let hello = client_hello(&host.to_uppercase());
    client.write_all(&hello).unwrap();
    client.write_all(b"after the hello").unwrap();

    let Some(RelaySays::Open { token }) = control.hear() else {
        panic!("not asked to open");
    };
    let mut opened = Line::to(desks);
    opened.say(&DeskSays::Accept { token });
    let mut got = vec![0; hello.len() + "after the hello".len()];
    opened.reader.read_exact(&mut got).unwrap();
    assert_eq!(&got[..hello.len()], &hello[..]);
    assert_eq!(&got[hello.len()..], b"after the hello");

    opened.stream.write_all(b"from the desk").unwrap();
    opened.stream.shutdown(Shutdown::Write).unwrap();
    let mut answer = String::new();
    client.read_to_string(&mut answer).unwrap();
    assert_eq!(answer, "from the desk");
}

#[test]
fn a_client_for_no_desk_or_another_zone_is_hung_up_on() {
    let (public, desks) = relay();
    let (_, _control) = dialed_in(desks, &key(1), &key(1));
    for host in [
        format!("nobodyhere000000.{ZONE}"),
        format!(
            "{}.elsewhere.example",
            label(key(1).verifying_key().as_bytes())
        ),
        format!("a.{}.{ZONE}", label(key(1).verifying_key().as_bytes())),
    ] {
        let mut client = TcpStream::connect(("127.0.0.1", public)).unwrap();
        client
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        client.write_all(&client_hello(&host)).unwrap();
        let mut rest = Vec::new();
        assert_eq!(client.read_to_end(&mut rest).unwrap(), 0, "{host}");
    }
}

#[test]
fn accepting_a_token_nobody_waits_on_gets_nothing() {
    let (_, desks) = relay();
    let mut opened = Line::to(desks);
    opened.say(&DeskSays::Accept {
        token: "00".repeat(32),
    });
    let mut rest = Vec::new();
    assert_eq!(opened.reader.read_to_end(&mut rest).unwrap(), 0);
}

#[test]
fn a_desk_dialing_in_again_replaces_its_old_connection() {
    let (_, desks) = relay();
    let (_, mut old) = dialed_in(desks, &key(1), &key(1));
    let (welcome, _new) = dialed_in(desks, &key(1), &key(1));
    assert!(matches!(welcome, Some(RelaySays::Welcome { .. })));
    assert_eq!(old.hear(), None, "the old connection is hung up");
}

#[test]
fn an_answer_in_pieces_is_not_held_back_for_an_acknowledgment() {
    let (public, desks) = relay();
    let (_, mut control) = dialed_in(desks, &key(1), &key(1));
    let host = format!("{}.{ZONE}", label(key(1).verifying_key().as_bytes()));
    let mut client = TcpStream::connect(("127.0.0.1", public)).unwrap();
    client.set_nodelay(true).unwrap();
    client
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let hello = client_hello(&host);
    client.write_all(&hello).unwrap();
    let Some(RelaySays::Open { token }) = control.hear() else {
        panic!("not asked to open");
    };
    let mut opened = Line::to(desks);
    opened.stream.set_nodelay(true).unwrap();
    opened.say(&DeskSays::Accept { token });
    let mut got = vec![0; hello.len()];
    opened.reader.read_exact(&mut got).unwrap();

    // Each asks and answers in two pieces, as TLS records go, apart enough
    // for the relay to pass each on alone.
    let quickest = quickest(|| {
        client.write_all(b"as").unwrap();
        thread::sleep(Duration::from_millis(5));
        client.write_all(b"ks").unwrap();
        let mut asked = [0; 4];
        opened.reader.read_exact(&mut asked).unwrap();
        assert_eq!(&asked, b"asks");
        opened.stream.write_all(b"head").unwrap();
        thread::sleep(Duration::from_millis(5));
        opened.stream.write_all(b"body").unwrap();
        let mut answer = [0; 8];
        client.read_exact(&mut answer).unwrap();
        assert_eq!(&answer, b"headbody");
    });
    assert!(
        quickest < Duration::from_millis(30),
        "the quickest answer took {quickest:?}"
    );
}

/// The quickest of five runs of `exchange` on a connection already in use. A
/// piece held back for an acknowledgment holds every run for ~40 ms.
fn quickest(mut exchange: impl FnMut()) -> Duration {
    exchange();
    (0..5)
        .map(|_| {
            let started = std::time::Instant::now();
            exchange();
            started.elapsed()
        })
        .min()
        .unwrap()
}

#[test]
fn a_timed_relay_says_when_each_side_of_a_connection_sent_but_not_what() {
    let (said, heard) = mpsc::channel::<String>();
    let said = std::sync::Mutex::new(said);
    let (public, desks) = timed_relay(Some(Box::new(move |line: &str| {
        let _ = said.lock().unwrap().send(line.to_string());
    })));
    let (_, mut control) = dialed_in(desks, &key(1), &key(1));
    let host = format!("{}.{ZONE}", label(key(1).verifying_key().as_bytes()));
    let mut client = TcpStream::connect(("127.0.0.1", public)).unwrap();
    client
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let hello = client_hello(&host);
    client.write_all(&hello).unwrap();
    let Some(RelaySays::Open { token }) = control.hear() else {
        panic!("not asked to open");
    };
    let mut opened = Line::to(desks);
    opened.say(&DeskSays::Accept { token });
    let mut got = vec![0; hello.len()];
    opened.reader.read_exact(&mut got).unwrap();
    // A pause between two requests, which go as bursts of their own.
    thread::sleep(Duration::from_millis(100));
    client.write_all(b"secret request").unwrap();
    let mut asked = [0; 14];
    opened.reader.read_exact(&mut asked).unwrap();
    opened.stream.write_all(b"secret answer").unwrap();
    opened.stream.shutdown(Shutdown::Write).unwrap();
    let mut answer = String::new();
    client.read_to_string(&mut answer).unwrap();
    client.shutdown(Shutdown::Write).unwrap();

    let line = heard.recv_timeout(Duration::from_secs(5)).unwrap();
    let desk: String = label(key(1).verifying_key().as_bytes())
        .chars()
        .take(4)
        .collect();
    assert!(
        line.starts_with(&format!("connection 0 to desk {desk}…: hello +")),
        "{line}"
    );
    assert!(line.contains("desk opened +"), "{line}");
    assert!(
        line.contains(" 14B"),
        "the request is its own burst: {line}"
    );
    assert!(line.contains("out: +"), "{line}");
    assert!(line.contains(" 13B"), "{line}");
    assert!(!line.contains("secret"), "{line}");
    assert!(!line.contains("127.0.0.1"), "{line}");
}

#[test]
fn a_port_that_fails_to_accept_a_connection_takes_the_next() {
    let public = TcpListener::bind("127.0.0.1:0").unwrap();
    let desks = TcpListener::bind("127.0.0.1:0").unwrap();
    let ports = (
        public.local_addr().unwrap().port(),
        desks.local_addr().unwrap().port(),
    );
    // Accepting fails whenever nobody is waiting.
    public.set_nonblocking(true).unwrap();
    desks.set_nonblocking(true).unwrap();
    let relay = Relay::new(ZONE, || [1; 32]);
    thread::spawn(move || relay.serve(public, desks));
    thread::sleep(Duration::from_millis(50));

    let (welcome, mut control) = dialed_in(ports.1, &key(1), &key(1));
    assert!(matches!(welcome, Some(RelaySays::Welcome { .. })));
    let host = format!("{}.{ZONE}", label(key(1).verifying_key().as_bytes()));
    let mut client = TcpStream::connect(("127.0.0.1", ports.0)).unwrap();
    client.write_all(&client_hello(&host)).unwrap();
    assert!(matches!(control.hear(), Some(RelaySays::Open { .. })));
}

/// `domicile-relay` itself, ended when this drops.
struct Running(std::process::Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// Hangs up on `stream` and waits for the relay to let go of it.
fn hung_up(mut stream: TcpStream) {
    let _ = stream.shutdown(Shutdown::Write);
    let _ = stream.read_to_end(&mut Vec::new());
}

/// `domicile-relay` on ports of its own, run by `sh` after `limited`, once it
/// listens: (its process, public, desks).
fn running(limited: &str) -> (Running, u16, u16) {
    let free = || {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.local_addr().unwrap().port()
    };
    let (public, desks) = (free(), free());
    let relay = Running(
        std::process::Command::new("sh")
            .arg("-c")
            .arg(format!(
                "{limited} exec '{}' --zone {ZONE} --public 127.0.0.1:{public} --desks 127.0.0.1:{desks}",
                env!("CARGO_BIN_EXE_domicile-relay")
            ))
            .spawn()
            .unwrap(),
    );
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    while TcpStream::connect(("127.0.0.1", desks)).is_err() {
        assert!(std::time::Instant::now() < deadline, "it never listened");
        thread::sleep(Duration::from_millis(10));
    }
    (relay, public, desks)
}

#[test]
fn a_relay_out_of_file_descriptors_serves_again_once_it_has_some() {
    let (_relay, public, desks) = running("ulimit -n 24;");

    // Each idle client holds one descriptor, so a desk dials in with every
    // number of them left.
    let mut idle = Vec::new();
    for _ in 0..24 {
        idle.push(TcpStream::connect(("127.0.0.1", public)).unwrap());
        let mut desk = Line::to(desks);
        desk.stream
            .set_read_timeout(Some(Duration::from_millis(300)))
            .unwrap();
        desk.say(&DeskSays::Hello {
            key: hex(key(1).verifying_key().as_bytes()),
        });
        let _ = desk.hear();
        hung_up(desk.stream);
    }
    idle.into_iter().for_each(hung_up);

    let (welcome, _control) = dialed_in(desks, &key(1), &key(1));
    assert!(
        matches!(welcome, Some(RelaySays::Welcome { .. })),
        "{welcome:?}"
    );
}

#[test]
fn a_relay_out_of_threads_serves_again_once_it_has_some() {
    // Each thread takes 64 MB of the 1 GB of addresses it may use, so a
    // dozen or so are all it can start.
    let (_relay, public, desks) =
        running("export RUST_MIN_STACK=67108864 MALLOC_ARENA_MAX=1; ulimit -v 1048576;");
    let idle: Vec<_> = (0..24)
        .map(|_| TcpStream::connect(("127.0.0.1", public)).unwrap())
        .collect();
    idle.into_iter().for_each(hung_up);

    let (welcome, _control) = dialed_in(desks, &key(1), &key(1));
    assert!(
        matches!(welcome, Some(RelaySays::Welcome { .. })),
        "{welcome:?}"
    );
}

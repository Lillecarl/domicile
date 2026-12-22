//! Tests for the desk's side of the relay: an agent's TLS connection to the
//! desk's address reaches the HTTP server on the desk, through the relay.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use domicile_mcp::web::{
    dial, reach, retry_now, serve, server_config, Certificates, Reach, WebStatus,
};
use domicile_relay::{Relay, RelaySays};
use rustls::pki_types::ServerName;
use rustls::{ClientConfig, ClientConnection, RootCertStore, StreamOwned};

/// A relay for `relay.example`: (public port, desk address).
fn relay() -> (u16, String) {
    let public = TcpListener::bind("127.0.0.1:0").unwrap();
    let desks = TcpListener::bind("127.0.0.1:0").unwrap();
    let ports = (
        public.local_addr().unwrap().port(),
        desks.local_addr().unwrap().to_string(),
    );
    let counter = AtomicU8::new(0);
    let relay = Relay::new("relay.example", move || {
        [counter.fetch_add(1, Ordering::SeqCst); 32]
    });
    thread::spawn(move || relay.serve(public, desks));
    ports
}

/// An HTTP server that answers every request "hello".
fn local() -> std::net::SocketAddr {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            let mut read = Vec::new();
            let mut byte = [0];
            while !read.ends_with(b"\r\n\r\n") && stream.read(&mut byte).unwrap() == 1 {
                read.push(byte[0]);
            }
            assert!(read.starts_with(b"GET /mcp HTTP/1.1\r\n"));
            stream
                .write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello",
                )
                .unwrap();
        }
    });
    address
}

/// An agent's TLS connection to a desk dialed in to a relay, whose
/// plaintext goes to the HTTP server at `local`, and the desk's host.
fn connected(local: std::net::SocketAddr) -> (StreamOwned<ClientConnection, TcpStream>, String) {
    let (public, desks) = relay();
    let dialed = dial(&desks, &[9; 32]).unwrap();
    let host = dialed.host.clone();
    assert!(host.ends_with(".relay.example"), "{host}");

    // A certificate authority the agent trusts, and the desk's certificate.
    let authority_key = rcgen::KeyPair::generate().unwrap();
    let mut params = rcgen::CertificateParams::new(Vec::<String>::new()).unwrap();
    params.is_ca = rcgen::IsCa::Ca(rcgen::BasicConstraints::Unconstrained);
    let authority = params.self_signed(&authority_key).unwrap();
    let issuer = rcgen::Issuer::from_params(&params, &authority_key);
    let desk_key = rcgen::KeyPair::generate().unwrap();
    let desk = rcgen::CertificateParams::new(vec![host.clone()])
        .unwrap()
        .signed_by(&desk_key, &issuer)
        .unwrap();
    let certificates = Arc::new(Certificates::default());
    assert!(!certificates.ready());
    certificates
        .set(&desk.pem(), &desk_key.serialize_pem())
        .unwrap();
    assert!(certificates.ready());

    let config = server_config(Arc::clone(&certificates));
    thread::spawn(move || serve(dialed, &desks, &config, local));

    let mut roots = RootCertStore::empty();
    roots.add(authority.der().clone()).unwrap();
    let mut client_config = ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::aws_lc_rs::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .unwrap()
    .with_root_certificates(roots)
    .with_no_client_auth();
    client_config.alpn_protocols = vec![b"h2".to_vec(), b"http/1.1".to_vec()];
    let connection = ClientConnection::new(
        Arc::new(client_config),
        ServerName::try_from(host.clone()).unwrap(),
    )
    .unwrap();
    let tcp = TcpStream::connect(("127.0.0.1", public)).unwrap();
    tcp.set_read_timeout(Some(std::time::Duration::from_secs(10)))
        .unwrap();
    (StreamOwned::new(connection, tcp), host)
}

#[test]
fn an_agent_reaches_the_desk_through_the_relay_and_only_the_desk_decrypts() {
    let (mut tls, host) = connected(local());
    tls.write_all(format!("GET /mcp HTTP/1.1\r\nHost: {host}\r\n\r\n").as_bytes())
        .unwrap();
    let mut answer = String::new();
    let _ = tls.read_to_string(&mut answer);
    assert!(answer.ends_with("\r\n\r\nhello"), "{answer}");
}

#[test]
fn an_exchange_in_pieces_is_not_held_back_for_an_acknowledgment() {
    // A server that answers each four bytes asked in two pieces, sending
    // each at once, as `domicile mcp --http` does.
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let local = listener.local_addr().unwrap();
    thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream.set_nodelay(true).unwrap();
        let mut asked = [0; 4];
        while stream.read_exact(&mut asked).is_ok() {
            stream.write_all(b"head").unwrap();
            thread::sleep(Duration::from_millis(5));
            stream.write_all(b"body").unwrap();
        }
    });
    let (mut tls, _) = connected(local);
    tls.sock.set_nodelay(true).unwrap();

    // Each piece is a TLS record of its own, apart enough for the desk to
    // pass each on alone.
    let quickest = quickest(|| {
        tls.write_all(b"as").unwrap();
        thread::sleep(Duration::from_millis(5));
        tls.write_all(b"ks").unwrap();
        let mut answer = [0; 8];
        tls.read_exact(&mut answer).unwrap();
        assert_eq!(&answer, b"headbody");
    });
    assert!(
        quickest < Duration::from_millis(30),
        "the quickest exchange took {quickest:?}"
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

/// How long a test waits for something before failing.
const PATIENCE: Duration = Duration::from_secs(10);

/// The desk's address at [`answered`]'s relay.
const HOST: &str = "desk.relay.example";

/// Answers the desk that dials `relay` next, whatever its key. The relay hangs
/// up when what this returns drops.
fn answered(relay: &TcpListener) -> TcpStream {
    let (mut stream, _) = relay.accept().unwrap();
    let mut desk = BufReader::new(stream.try_clone().unwrap());
    for says in [
        RelaySays::Challenge {
            challenge: "00".into(),
        },
        RelaySays::Welcome { host: HOST.into() },
    ] {
        desk.read_line(&mut String::new()).unwrap();
        writeln!(stream, "{}", serde_json::to_string(&says).unwrap()).unwrap();
    }
    stream
}

/// Waits for the desk's status at `path` to be one `wanted` accepts.
fn status_when(path: &std::path::Path, wanted: impl Fn(&WebStatus) -> bool) -> WebStatus {
    let deadline = Instant::now() + PATIENCE;
    loop {
        let status = WebStatus::load(path);
        match status {
            Some(status) if wanted(&status) => return status,
            _ => assert!(Instant::now() < deadline, "the status is {status:?}"),
        }
        thread::sleep(Duration::from_millis(10));
    }
}

/// How to reach a desk that keeps its things in `home`, through `relay`. Its
/// certificates come from an authority that hangs up on each request, which
/// is counted.
fn reaching(home: &std::path::Path, relay: &TcpListener) -> (Reach, Arc<AtomicU8>) {
    let authority = TcpListener::bind("127.0.0.1:0").unwrap();
    let directory = format!("http://{}/directory", authority.local_addr().unwrap());
    let asked = Arc::new(AtomicU8::new(0));
    let counted = Arc::clone(&asked);
    thread::spawn(move || {
        for stream in authority.incoming() {
            drop(stream.unwrap());
            counted.fetch_add(1, Ordering::SeqCst);
        }
    });
    let reach = Reach {
        relay: relay.local_addr().unwrap().to_string(),
        state: Some(home.join("state/relay.json")),
        directory,
        local: local(),
        clock: Arc::new(|| 2000),
        status: Some(home.join("run/web-agents.json")),
    };
    (reach, asked)
}

#[test]
fn a_desk_with_a_kept_certificate_is_ready_at_once_and_dials_again_when_the_relay_hangs_up() {
    let home = tempfile::tempdir().unwrap();
    let relay = TcpListener::bind("127.0.0.1:0").unwrap();
    let (reaches, asked) = reaching(home.path(), &relay);
    let state = reaches.state.clone().unwrap();
    let status = reaches.status.clone().unwrap();
    let made = rcgen::generate_simple_self_signed(vec![HOST.into()]).unwrap();
    let kept = serde_json::json!({
        "seed": "09".repeat(32),
        "certificate": {
            "host": HOST,
            "chain_pem": made.cert.pem(),
            "key_pem": made.signing_key.serialize_pem(),
            "issued_ms": 1000,
        },
    });
    std::fs::create_dir_all(state.parent().unwrap()).unwrap();
    std::fs::write(&state, kept.to_string()).unwrap();

    let desk = thread::spawn(move || reach(reaches).unwrap());
    let control = answered(&relay);
    assert_eq!(desk.join().unwrap(), HOST);
    let reached = WebStatus {
        address: Some(format!("https://{HOST}/mcp")),
        ready: true,
        problem: None,
    };
    assert_eq!(WebStatus::load(&status), Some(reached.clone()));

    drop(control);
    let lost = status_when(&status, |status| status.problem.is_some());
    assert_eq!(
        lost,
        WebStatus {
            problem: Some("Lost the relay; reconnecting".into()),
            ..reached.clone()
        }
    );
    let _control = answered(&relay);
    assert_eq!(
        status_when(&status, |status| status.problem.is_none()),
        reached
    );
    assert_eq!(
        asked.load(Ordering::SeqCst),
        0,
        "a certificate that is not due is not renewed"
    );
}

#[test]
fn a_desk_that_gets_no_certificate_says_so_keeps_its_key_and_tries_again_when_asked() {
    let home = tempfile::tempdir().unwrap();
    let relay = TcpListener::bind("127.0.0.1:0").unwrap();
    let (reaches, asked) = reaching(home.path(), &relay);
    let state = reaches.state.clone().unwrap();
    let status = reaches.status.clone().unwrap();

    let desk = thread::spawn(move || reach(reaches).unwrap());
    let _control = answered(&relay);
    desk.join().unwrap();

    let failed = status_when(&status, |status| status.problem.is_some());
    assert!(!failed.ready);
    let problem = failed.problem.unwrap();
    assert!(
        problem.starts_with("Couldn't get a certificate, trying again in 2 minutes: "),
        "{problem}"
    );
    // Its address is named for its key, so a restart must find the same one.
    let kept: serde_json::Value = serde_json::from_slice(&std::fs::read(&state).unwrap()).unwrap();
    assert_eq!(kept["seed"].as_str().unwrap().len(), 64);
    assert!(kept["account"].is_string());

    let before = asked.load(Ordering::SeqCst);
    retry_now(&status).unwrap();
    let deadline = Instant::now() + PATIENCE;
    while asked.load(Ordering::SeqCst) == before {
        assert!(Instant::now() < deadline, "it never asked again");
        thread::sleep(Duration::from_millis(10));
    }
}

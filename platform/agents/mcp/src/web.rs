//! The desk's side of the relay (`domicile-relay`): `domicile mcp --relay`
//! dials it, is given an address named for the desk's key, and takes each
//! connection agents make to that address. TLS ends here, with a certificate
//! only the desk holds ([`super::acme`]); what's inside goes to the HTTP
//! server ([`super::http`]) on this computer. See `docs/AGENTS.md`.

use std::fmt;
use std::fs;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{Shutdown, SocketAddr, TcpStream};
use std::os::fd::AsRawFd;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use std::thread;
use std::time::{Duration, Instant};

use domicile_protocol::{LogLevel, Subsystem};
use domicile_relay::{hex, unhex, DeskSays, Opening, RelaySays, PATIENCE, PROOF_CONTEXT};
use ed25519_dalek::{Signer, SigningKey};
use rustls::crypto::aws_lc_rs::sign::any_supported_type;
use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use rustls::server::{ClientHello, ResolvesServerCert};
use rustls::sign::CertifiedKey;
use rustls::{ServerConfig, ServerConnection};

use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};

use super::acme::{self, AccountKey, Answer, Challenge, Http, Issued};

/// The relay Domicile runs, at `<label>.mcp.domicile-desktop.com`.
pub const RELAY: &str = "mcp.domicile-desktop.com:7444";

/// Let's Encrypt's ACME directory.
pub const LETS_ENCRYPT: &str = "https://acme-v02.api.letsencrypt.org/directory";

/// How often the desk tells the relay it's still there, so nothing between
/// them drops a quiet connection; and how long the relay has to acknowledge
/// it before the desk gives up on the connection and dials again.
const HEARTBEAT: Duration = Duration::from_secs(30);

/// How long a connection opened for an agent goes quiet before the desk
/// checks that the relay is still there, how often it checks, and how many
/// checks unanswered end the connection, in seconds.
const CHECK_AFTER_S: libc::c_int = 30;
const CHECK_EVERY_S: libc::c_int = 10;
const MOST_UNANSWERED: libc::c_int = 3;

/// The longest the desk waits before dialing a relay that hung up again.
const MOST_BACKOFF: Duration = Duration::from_secs(5 * 60);

/// How long the desk first waits to ask for a certificate again after
/// failing; it doubles each time, up to [`MOST_RETRY_ISSUE`]. Kept well
/// inside Let's Encrypt's limit of five failed validations an hour.
const RETRY_ISSUE: Duration = Duration::from_secs(2 * 60);
const MOST_RETRY_ISSUE: Duration = Duration::from_secs(60 * 60);

/// The ALPN protocol an ACME authority checks a TLS-ALPN-01 challenge with.
const ACME_TLS: &[u8] = b"acme-tls/1";

/// The certificates the desk answers with: its own, and while an authority
/// checks it, the challenge's.
#[derive(Default)]
pub struct Certificates {
    current: RwLock<Option<Arc<CertifiedKey>>>,
    challenge: RwLock<Option<Arc<CertifiedKey>>>,
}

impl fmt::Debug for Certificates {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("Certificates")
    }
}

impl Certificates {
    /// Answers with `chain_pem`, signed by `key_pem`, from now on.
    pub fn set(&self, chain_pem: &str, key_pem: &str) -> Result<(), String> {
        let chain = CertificateDer::pem_slice_iter(chain_pem.as_bytes())
            .collect::<Result<Vec<_>, _>>()
            .map_err(|why| format!("the certificate is unreadable: {why}"))?;
        if chain.is_empty() {
            return Err("the certificate is empty".into());
        }
        let key = PrivateKeyDer::from_pem_slice(key_pem.as_bytes())
            .map_err(|why| format!("the key is unreadable: {why}"))?;
        let key = any_supported_type(&key).map_err(|why| why.to_string())?;
        *self.current.write().unwrap() = Some(Arc::new(CertifiedKey::new(chain, key)));
        Ok(())
    }

    /// Whether there is a certificate to answer with yet.
    pub fn ready(&self) -> bool {
        self.current.read().unwrap().is_some()
    }

    /// Answers `acme-tls/1` with `challenge`'s certificate, or with none.
    pub(super) fn challenge(&self, challenge: Option<&Challenge>) -> Result<(), String> {
        let certified = match challenge {
            None => None,
            Some(challenge) => {
                let key = rcgen::KeyPair::generate().map_err(|why| why.to_string())?;
                let mut params = rcgen::CertificateParams::new(vec![challenge.host.clone()])
                    .map_err(|why| why.to_string())?;
                params.custom_extensions = vec![rcgen::CustomExtension::new_acme_identifier(
                    &challenge.digest,
                )];
                let cert = params.self_signed(&key).map_err(|why| why.to_string())?;
                let der = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key.serialize_der()));
                let signing = any_supported_type(&der).map_err(|why| why.to_string())?;
                Some(Arc::new(CertifiedKey::new(
                    vec![cert.der().clone()],
                    signing,
                )))
            }
        };
        *self.challenge.write().unwrap() = certified;
        Ok(())
    }
}

impl ResolvesServerCert for Certificates {
    fn resolve(&self, hello: ClientHello<'_>) -> Option<Arc<CertifiedKey>> {
        let checking = hello
            .alpn()
            .is_some_and(|mut offered| offered.any(|protocol| protocol == ACME_TLS));
        if checking {
            self.challenge.read().unwrap().clone()
        } else {
            self.current.read().unwrap().clone()
        }
    }
}

/// TLS for agents' connections, answered from `certificates`.
pub fn server_config(certificates: Arc<Certificates>) -> Arc<ServerConfig> {
    let mut config = ServerConfig::builder_with_provider(Arc::new(
        rustls::crypto::aws_lc_rs::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .expect("aws-lc-rs supports the default versions")
    .with_no_client_auth()
    .with_cert_resolver(certificates);
    config.alpn_protocols = vec![b"http/1.1".to_vec(), ACME_TLS.to_vec()];
    Arc::new(config)
}

/// The desk dialed in to a relay.
pub struct Dialed {
    /// The address agents reach it at.
    pub host: String,
    control: BufReader<TcpStream>,
}

/// Dials the relay's desk port at `relay` as the desk whose Ed25519 key is
/// `seed`. Fails when the relay leaves it without an answer for [`PATIENCE`].
pub fn dial(relay: &str, seed: &[u8; 32]) -> io::Result<Dialed> {
    let key = SigningKey::from_bytes(seed);
    let mut stream = TcpStream::connect(relay)?;
    stream.set_read_timeout(Some(PATIENCE))?;
    given_up_unacknowledged(&stream, HEARTBEAT)?;
    let mut control = BufReader::new(stream.try_clone()?);
    said(
        &mut stream,
        &DeskSays::Hello {
            key: hex(key.verifying_key().as_bytes()),
        },
    )?;
    let RelaySays::Challenge { challenge } = answer(&mut control)? else {
        return Err(io::Error::other("the relay sent no challenge"));
    };
    let mut signed = PROOF_CONTEXT.to_vec();
    signed.extend(challenge.as_bytes());
    said(
        &mut stream,
        &DeskSays::Signature {
            signature: hex(&key.sign(&signed).to_bytes()),
        },
    )?;
    match answer(&mut control)? {
        RelaySays::Welcome { host } => {
            stream.set_read_timeout(None)?;
            Ok(Dialed { host, control })
        }
        RelaySays::Refused { why } => Err(io::Error::other(format!("the relay refused: {why}"))),
        other => Err(io::Error::other(format!("the relay said {other:?}"))),
    }
}

/// Takes each connection the relay asks the desk to open, ending TLS with
/// `config` and passing what's inside to `local`, until the relay hangs up.
pub fn serve(
    mut dialed: Dialed,
    relay: &str,
    config: &Arc<ServerConfig>,
    local: SocketAddr,
) -> io::Result<()> {
    let mut beating = dialed.control.get_ref().try_clone()?;
    thread::Builder::new().spawn(move || {
        // The relay reads past a blank line; one that fails is a hangup,
        // which the reading side sees too.
        while beating.write_all(b"\n").is_ok() {
            thread::sleep(HEARTBEAT);
        }
    })?;
    loop {
        let token = match heard(&mut dialed.control) {
            Ok(RelaySays::Open { token }) => token,
            Ok(_) => continue,
            Err(why) if why.kind() == io::ErrorKind::UnexpectedEof => return Ok(()),
            Err(why) => return Err(why),
        };
        let relay = relay.to_string();
        let config = Arc::clone(config);
        let started = thread::Builder::new().spawn(move || {
            let opened = TcpStream::connect(&relay).and_then(|mut stream| {
                // Each write goes out at once. Nagle's algorithm would hold
                // one back until the last is acknowledged, which a peer
                // delays ~40 ms, on every exchange.
                stream.set_nodelay(true)?;
                checked_while_quiet(&stream)?;
                said(&mut stream, &DeskSays::Accept { token })?;
                Ok(stream)
            });
            if let Ok(stream) = opened {
                let _ = bridged(stream, &config, local);
            }
        });
        // The relay hangs up on the agent, and the desk takes the next one.
        if let Err(why) = started {
            crate::said::say(
                Subsystem::Agents,
                LogLevel::Warn,
                &format!("could not take an agent's connection: {why}"),
            );
        }
    }
}

/// Ends TLS on `tls` and passes its plaintext to and from `local`. An agent
/// whose handshake takes longer than [`PATIENCE`] is hung up on.
fn bridged(tls: TcpStream, config: &Arc<ServerConfig>, local: SocketAddr) -> io::Result<()> {
    let mut connection = ServerConnection::new(Arc::clone(config)).map_err(io::Error::other)?;
    let mut opening = Opening::new(tls, Instant::now() + PATIENCE);
    while connection.is_handshaking() {
        connection.complete_io(&mut opening)?;
    }
    let mut tls = opening.opened();
    tls.set_read_timeout(None)?;
    // The authority checks the certificate, and says nothing.
    if connection.alpn_protocol() == Some(ACME_TLS) {
        connection.send_close_notify();
        let _ = connection.complete_io(&mut tls);
        return Ok(());
    }
    let mut plain = TcpStream::connect(local)?;
    plain.set_nodelay(true)?;
    // The handshake's last read may have brought the agent's first request.
    let mut early = Vec::new();
    match connection.reader().read_to_end(&mut early) {
        Err(why) if why.kind() == io::ErrorKind::WouldBlock => {}
        Err(why) => return Err(why),
        Ok(_) => {}
    }
    plain.write_all(&early)?;
    let connection = Arc::new(Mutex::new(connection));
    let up = {
        let (connection, mut from) = (Arc::clone(&connection), tls.try_clone()?);
        let (to, mut answer) = (plain.try_clone()?, tls.try_clone()?);
        thread::Builder::new().spawn(move || {
            let mut read = [0; 16 * 1024];
            let mut passed = || loop {
                let count = from.read(&mut read)?;
                if count == 0 {
                    return Ok(());
                }
                let mut unread = &read[..count];
                let mut plaintext = Vec::new();
                let closed = {
                    let mut connection = connection.lock().unwrap();
                    let mut closed = false;
                    while !unread.is_empty() {
                        connection.read_tls(&mut unread)?;
                        let state = connection.process_new_packets().map_err(io::Error::other)?;
                        let mut more = vec![0; state.plaintext_bytes_to_read()];
                        connection.reader().read_exact(&mut more)?;
                        plaintext.extend(more);
                        closed |= state.peer_has_closed();
                    }
                    // Records go out in the order they were made, so they
                    // are written under the lock.
                    while connection.wants_write() {
                        connection.write_tls(&mut answer)?;
                    }
                    closed
                };
                (&to).write_all(&plaintext)?;
                if closed {
                    return Ok(());
                }
            };
            let ended: io::Result<()> = passed();
            // An agent done sending still reads its answer. One whose
            // connection broke doesn't, so the server's side ends too.
            let _ = to.shutdown(match ended {
                Ok(()) => Shutdown::Write,
                Err(_) => Shutdown::Both,
            });
        })?
    };
    let mut from = plain;
    let mut read = [0; 16 * 1024];
    loop {
        let count = from.read(&mut read)?;
        let mut connection = connection.lock().unwrap();
        if count == 0 {
            connection.send_close_notify();
        } else {
            connection.writer().write_all(&read[..count])?;
        }
        while connection.wants_write() {
            connection.write_tls(&mut tls)?;
        }
        if count == 0 {
            break;
        }
    }
    let _ = tls.shutdown(Shutdown::Write);
    let _ = up.join();
    Ok(())
}

/// Sets `TCP_USER_TIMEOUT` on `socket`: data unacknowledged for `after`
/// fails it. A connection made on a network the computer has left gets no
/// acknowledgment, and without this the kernel probes it for good, so the
/// desk never hears that it is gone and never dials again. The heartbeat
/// keeps data in flight, so a dead relay is noticed within two of them.
fn given_up_unacknowledged(socket: &impl AsRawFd, after: Duration) -> io::Result<()> {
    let after = libc::c_int::try_from(after.as_millis()).map_err(io::Error::other)?;
    set_option(socket, libc::IPPROTO_TCP, libc::TCP_USER_TIMEOUT, after)
}

/// Has the kernel check that `socket`'s peer is still there while the
/// connection is quiet, so one on a network the computer has left ends. It
/// has no heartbeat, and a slow agent may leave it data to acknowledge for
/// longer than [`given_up_unacknowledged`] would wait.
fn checked_while_quiet(socket: &impl AsRawFd) -> io::Result<()> {
    set_option(socket, libc::SOL_SOCKET, libc::SO_KEEPALIVE, 1)?;
    for (option, value) in [
        (libc::TCP_KEEPIDLE, CHECK_AFTER_S),
        (libc::TCP_KEEPINTVL, CHECK_EVERY_S),
        (libc::TCP_KEEPCNT, MOST_UNANSWERED),
    ] {
        set_option(socket, libc::IPPROTO_TCP, option, value)?;
    }
    Ok(())
}

fn set_option(
    socket: &impl AsRawFd,
    level: libc::c_int,
    option: libc::c_int,
    value: libc::c_int,
) -> io::Result<()> {
    // SAFETY: the descriptor is the socket's, open for this call, and each
    // option set here is an `int`, the size it says.
    let set = unsafe {
        libc::setsockopt(
            socket.as_raw_fd(),
            level,
            option,
            std::ptr::from_ref(&value).cast(),
            std::mem::size_of_val(&value) as libc::socklen_t,
        )
    };
    match set {
        0 => Ok(()),
        _ => Err(io::Error::last_os_error()),
    }
}

/// What the relay answers while a desk dials in, or that it answers nothing.
fn answer(reader: &mut BufReader<TcpStream>) -> io::Result<RelaySays> {
    heard(reader).map_err(|why| match why.kind() {
        io::ErrorKind::WouldBlock => io::Error::new(
            io::ErrorKind::TimedOut,
            "it accepts connections but doesn't answer",
        ),
        _ => why,
    })
}

fn said(stream: &mut TcpStream, message: &DeskSays) -> io::Result<()> {
    let mut line = serde_json::to_vec(message).expect("it serializes");
    line.push(b'\n');
    stream.write_all(&line)
}

fn heard(reader: &mut BufReader<TcpStream>) -> io::Result<RelaySays> {
    let mut line = String::new();
    if reader.read_line(&mut line)? == 0 {
        return Err(io::ErrorKind::UnexpectedEof.into());
    }
    serde_json::from_str(line.trim()).map_err(io::Error::other)
}

/// What the desk keeps of its relay address, in the state directory: its
/// key, its ACME account and its certificate. Only its user may read it.
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
pub struct Kept {
    /// The Ed25519 seed the address is named for, in hex.
    seed: String,
    /// The ACME account's PKCS#8 key, in hex.
    #[serde(default)]
    account: Option<String>,
    #[serde(default)]
    certificate: Option<KeptCertificate>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct KeptCertificate {
    host: String,
    chain_pem: String,
    key_pem: String,
    /// When it was issued, which earlier versions renew it by.
    issued_ms: u64,
}

impl KeptCertificate {
    /// What the authority `issued` for `host` at `now`, unless it is due
    /// renewal already: this computer's clock is wrong, and keeping it would
    /// ask for another at once, without end.
    fn new(host: &str, issued: Issued, now: u64) -> Result<KeptCertificate, String> {
        let kept = KeptCertificate {
            host: host.to_string(),
            chain_pem: issued.chain_pem,
            key_pem: issued.key_pem,
            issued_ms: now,
        };
        match kept.renew_at() {
            Some(at) if at > now => Ok(kept),
            Some(_) => Err(
                "the new certificate has run out by this computer's clock; check its date".into(),
            ),
            None => Err("the new certificate is unreadable".into()),
        }
    }

    /// When it is good from and until, in milliseconds since the epoch, if it
    /// is readable.
    fn good(&self) -> Option<(u64, u64)> {
        let der = CertificateDer::pem_slice_iter(self.chain_pem.as_bytes())
            .next()?
            .ok()?;
        crate::validity::validity(&der)
    }

    /// When to renew it: with a third of its life left to retry in, however
    /// long the authority makes that.
    fn renew_at(&self) -> Option<u64> {
        let (from, until) = self.good()?;
        Some(until - until.saturating_sub(from) / 3)
    }
}

impl Kept {
    /// What `path` keeps, or a new key when it keeps nothing readable.
    pub fn load(path: Option<&Path>) -> Kept {
        let read = path.and_then(|path| fs::read(path).ok());
        let kept: Option<Kept> = read.and_then(|bytes| match serde_json::from_slice(&bytes) {
            Ok(kept) => Some(kept),
            Err(why) => {
                crate::said::say(
                    Subsystem::Agents,
                    LogLevel::Error,
                    &format!(
                        "the relay's keys are unreadable, so the desk gets a new address: {why}"
                    ),
                );
                None
            }
        });
        match kept {
            Some(kept) if kept.seed().is_some() => kept,
            _ => Kept {
                seed: hex(&secret()),
                ..Kept::default()
            },
        }
    }

    pub fn seed(&self) -> Option<[u8; 32]> {
        unhex(&self.seed).and_then(|seed| seed.try_into().ok())
    }

    /// Writes this to `path`, readable only by its user.
    pub fn save(&self, path: &Path) -> io::Result<()> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let fresh = path.with_extension("json.new");
        fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&fresh)?
            .write_all(&serde_json::to_vec_pretty(self).expect("it serializes"))?;
        fs::rename(&fresh, path)
    }

    /// The certificate kept for `host`.
    fn certificate_for(&self, host: &str) -> Option<&KeptCertificate> {
        self.certificate.as_ref().filter(|kept| kept.host == host)
    }

    /// The certificate kept for `host`, if it has not expired at `now`. It
    /// may be due renewal.
    fn working(&self, host: &str, now: u64) -> Option<&KeptCertificate> {
        self.certificate_for(host)
            .filter(|kept| kept.good().is_some_and(|(_, until)| now < until))
    }

    /// How long after `now` the certificate kept for `host` is due renewal,
    /// or `None` if it is, or there is none to keep.
    fn renewed_in(&self, host: &str, now: u64) -> Option<Duration> {
        self.certificate_for(host)?
            .renew_at()?
            .checked_sub(now)
            .filter(|left| *left > 0)
            .map(Duration::from_millis)
    }
}

/// A secret from the system, which needs no file descriptor.
pub fn secret() -> [u8; 32] {
    let mut bytes = [0; 32];
    SystemRandom::new()
        .fill(&mut bytes)
        .expect("the system makes secrets");
    bytes
}

/// How the desk's relay address is doing, for Settings to show; see
/// [`Reach::status`].
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
pub struct WebStatus {
    /// Where agents reach it, once the relay has said.
    pub address: Option<String>,
    /// Whether it has a certificate, so agents can connect.
    pub ready: bool,
    /// What keeps agents from reaching it, if anything.
    pub problem: Option<String>,
}

impl WebStatus {
    /// What `path` says, if anything readable.
    pub fn load(path: &Path) -> Option<WebStatus> {
        serde_json::from_slice(&fs::read(path).ok()?).ok()
    }
}

/// Where `domicile mcp --relay` writes its [`WebStatus`]:
/// `$XDG_RUNTIME_DIR/domicile/web-agents.json`.
pub fn status_file(env: &dyn Fn(&str) -> Option<String>) -> Option<PathBuf> {
    env("XDG_RUNTIME_DIR").map(|runtime| {
        PathBuf::from(runtime)
            .join("domicile")
            .join("web-agents.json")
    })
}

/// The file beside the status file `status` that asks the desk to try for a
/// certificate again now, rather than when it would: [`retry_now`] touches
/// it.
fn retry_file(status: &Path) -> PathBuf {
    status.with_file_name("web-agents.retry")
}

/// Asks the desk whose status is at `status` to try for its certificate
/// again now, as Settings' Try again does.
pub fn retry_now(status: &Path) -> io::Result<()> {
    let retry = retry_file(status);
    if let Some(directory) = retry.parent() {
        fs::create_dir_all(directory)?;
    }
    fs::write(&retry, format!("{:?}\n", std::time::SystemTime::now()))
}

/// When the file `retry` last changed, if it is there.
fn touched(retry: &Path) -> Option<std::time::SystemTime> {
    fs::metadata(retry)
        .and_then(|metadata| metadata.modified())
        .ok()
}

/// Waits `wait`, or until `retry` is touched after `since`.
fn waited(wait: Duration, retry: Option<&Path>, since: Option<std::time::SystemTime>) {
    let started = Instant::now();
    while started.elapsed() < wait {
        if let Some(retry) = retry {
            if touched(retry) != since {
                return;
            }
        }
        thread::sleep(Duration::from_secs(1).min(wait.saturating_sub(started.elapsed())));
    }
}

/// `wait` as people read it: "a minute", "4 minutes", "an hour".
fn in_words(wait: Duration) -> String {
    match wait.as_secs() / 60 {
        0 | 1 => "a minute".to_string(),
        60 => "an hour".to_string(),
        minutes => format!("{minutes} minutes"),
    }
}

/// How the desk is doing, which its status is written from each time it
/// changes.
struct Told {
    path: Option<PathBuf>,
    telling: Mutex<Telling>,
}

/// What keeps agents out is kept by what it is about, so the relay coming
/// back leaves the certificate's problem showing, and the other way around.
#[derive(Default)]
struct Telling {
    address: Option<String>,
    ready: bool,
    relay: Option<String>,
    certificate: Option<String>,
}

impl Telling {
    fn status(&self) -> WebStatus {
        WebStatus {
            address: self.address.clone(),
            ready: self.ready,
            problem: self.relay.clone().or_else(|| self.certificate.clone()),
        }
    }
}

impl Told {
    /// When the user last asked to try again.
    fn asked_again(&self) -> Option<std::time::SystemTime> {
        self.path
            .as_deref()
            .map(retry_file)
            .as_deref()
            .and_then(touched)
    }

    /// Waits `wait`, or until the user asks to try again after `since`.
    fn waited(&self, wait: Duration, since: Option<std::time::SystemTime>) {
        waited(wait, self.path.as_deref().map(retry_file).as_deref(), since);
    }

    fn update(&self, change: impl FnOnce(&mut Telling)) {
        let mut telling = self.telling.lock().unwrap();
        change(&mut telling);
        let Some(path) = &self.path else { return };
        let written = path
            .parent()
            .map_or(Ok(()), fs::create_dir_all)
            .and_then(|()| {
                let fresh = path.with_extension("json.new");
                fs::write(
                    &fresh,
                    serde_json::to_vec(&telling.status()).expect("it serializes"),
                )?;
                fs::rename(&fresh, path)
            });
        if let Err(why) = written {
            crate::said::say(
                Subsystem::Agents,
                LogLevel::Error,
                &format!("could not write {}: {why}", path.display()),
            );
        }
    }
}

/// Where and how the desk is reached through a relay.
pub struct Reach {
    /// The relay's desk port, such as [`RELAY`].
    pub relay: String,
    /// Where [`Kept`] is kept, if anywhere.
    pub state: Option<PathBuf>,
    /// The ACME directory certificates come from, such as [`LETS_ENCRYPT`].
    pub directory: String,
    /// The HTTP server agents' requests go to.
    pub local: SocketAddr,
    /// Milliseconds since the epoch.
    pub clock: Arc<dyn Fn() -> u64 + Send + Sync>,
    /// Where [`WebStatus`] is written, if anywhere.
    pub status: Option<PathBuf>,
}

/// Dials in to `reach.relay` and keeps the desk reachable there, in the
/// background: dialing again when it hangs up, and getting and renewing the
/// certificate for its address. Returns the address once the relay answers.
pub fn reach(reach: Reach) -> io::Result<String> {
    let mut kept = Kept::load(reach.state.as_deref());
    let seed = kept.seed().expect("a kept seed reads back");
    let told = Arc::new(Told {
        path: reach.status.clone(),
        telling: Mutex::new(Telling::default()),
    });
    let dialed = first_dial(&reach.relay, &seed, &told);
    let host = dialed.host.clone();
    if kept.account.is_none() {
        kept.account = Some(hex(AccountKey::generate().pkcs8()));
    }
    if let Some(path) = &reach.state {
        kept.save(path)?;
    }
    let certificates = Arc::new(Certificates::default());
    let unusable = kept
        .working(&host, (reach.clock)())
        .and_then(|working| certificates.set(&working.chain_pem, &working.key_pem).err());
    if let Some(why) = unusable {
        crate::said::say(
            Subsystem::Agents,
            LogLevel::Warn,
            &format!("the kept certificate is unusable, so the desk gets another: {why}"),
        );
        kept.certificate = None;
    }
    told.update(|telling| {
        *telling = Telling {
            address: Some(format!("https://{host}/mcp")),
            ready: certificates.ready(),
            ..Telling::default()
        };
    });
    let config = server_config(Arc::clone(&certificates));
    {
        let (relay, local, told) = (reach.relay.clone(), reach.local, Arc::clone(&told));
        thread::spawn(move || kept_dialed(dialed, &relay, &seed, &config, local, &told));
    }
    {
        let host = host.clone();
        thread::spawn(move || kept_certified(&certificates, kept, &reach, &host, &told));
    }
    Ok(host)
}

/// Dials `relay` until it answers, waiting longer each time. At login the
/// network is often not up yet, so failing here would only start over: the
/// first failure is said once, and the rest are in the status.
fn first_dial(relay: &str, seed: &[u8; 32], told: &Told) -> Dialed {
    let mut backoff = Duration::from_secs(1);
    let mut said = false;
    loop {
        let since;
        match dial(relay, seed) {
            Ok(dialed) => {
                if said {
                    crate::said::say(
                        Subsystem::Agents,
                        LogLevel::Info,
                        &format!("reached the relay at {relay}"),
                    );
                }
                return dialed;
            }
            Err(why) => {
                if !said {
                    crate::said::say(
                        Subsystem::Agents,
                        LogLevel::Warn,
                        &format!(
                            "can't reach the relay at {relay} yet ({why}); trying until it answers"
                        ),
                    );
                    said = true;
                }
                since = told.asked_again();
                told.update(|telling| {
                    telling.relay = Some(format!("Can't reach the relay: {why}"))
                });
            }
        }
        told.waited(backoff, since);
        backoff = (backoff * 2).min(MOST_BACKOFF);
    }
}

/// Serves `dialed`, and dials again each time the relay hangs up, waiting
/// longer each time it can't be reached.
fn kept_dialed(
    mut dialed: Dialed,
    relay: &str,
    seed: &[u8; 32],
    config: &Arc<ServerConfig>,
    local: SocketAddr,
    told: &Told,
) {
    let host = dialed.host.clone();
    let mut backoff = Duration::from_secs(1);
    loop {
        let started = Instant::now();
        let ended = serve(dialed, relay, config, local);
        crate::said::say(
            Subsystem::Agents,
            LogLevel::Warn,
            &format!("the relay hung up ({ended:?}), dialing again"),
        );
        // Before each failure is told, as in `kept_certified`.
        let mut since = told.asked_again();
        told.update(|telling| telling.relay = Some("Lost the relay; reconnecting".into()));
        if started.elapsed() > MOST_BACKOFF {
            backoff = Duration::from_secs(1);
        }
        dialed = loop {
            told.waited(backoff, since);
            backoff = (backoff * 2).min(MOST_BACKOFF);
            match dial(relay, seed) {
                Ok(dialed) => break dialed,
                Err(why) => {
                    crate::said::say(
                        Subsystem::Agents,
                        LogLevel::Warn,
                        &format!("could not reach the relay at {relay}: {why}"),
                    );
                    since = told.asked_again();
                    told.update(|telling| {
                        telling.relay = Some(format!("Can't reach the relay: {why}"));
                    });
                }
            }
        };
        if dialed.host != host {
            // Its certificate and the address agents have are for the old
            // one; starting over gets both for the new.
            crate::said::say(
                Subsystem::Agents,
                LogLevel::Warn,
                &format!(
                    "the relay moved the desk from {host} to {}; starting over",
                    dialed.host
                ),
            );
            std::process::exit(1);
        }
        told.update(|telling| telling.relay = None);
    }
}

/// Gets a certificate for `host` when there is none or it is due renewal,
/// and keeps it, forever.
fn kept_certified(
    certificates: &Certificates,
    mut kept: Kept,
    reach: &Reach,
    host: &str,
    told: &Told,
) {
    let account = kept
        .account
        .as_deref()
        .and_then(unhex)
        .and_then(|pkcs8| AccountKey::from_pkcs8(&pkcs8))
        .unwrap_or_else(AccountKey::generate);
    let mut http = Ureq::new();
    let mut wait = RETRY_ISSUE;
    loop {
        let now = (reach.clock)();
        if let Some(left) = kept.renewed_in(host, now) {
            // Checked at least daily, so a clock that jumps is caught.
            thread::sleep(left.min(Duration::from_secs(24 * 60 * 60)));
            continue;
        }
        let works = kept.working(host, now).is_some();
        if !works {
            told.update(|telling| telling.ready = false);
        }
        let issued = acme::issue(
            &mut http,
            &reach.directory,
            &account,
            host,
            &mut |challenge| {
                if let Err(why) = certificates.challenge(challenge.as_ref()) {
                    crate::said::say(
                        Subsystem::Agents,
                        LogLevel::Error,
                        &format!("could not answer the certificate's challenge: {why}"),
                    );
                }
            },
            &mut || thread::sleep(Duration::from_secs(2)),
        )
        .and_then(|issued| {
            let kept = KeptCertificate::new(host, issued, now)?;
            certificates.set(&kept.chain_pem, &kept.key_pem)?;
            Ok(kept)
        });
        match issued {
            Ok(issued) => {
                crate::said::say(
                    Subsystem::Agents,
                    LogLevel::Info,
                    &format!("got a certificate for {host}"),
                );
                wait = RETRY_ISSUE;
                told.update(|telling| {
                    telling.ready = true;
                    telling.certificate = None;
                });
                kept.certificate = Some(issued);
                if let Some(path) = &reach.state {
                    if let Err(why) = kept.save(path) {
                        crate::said::say(
                            Subsystem::Agents,
                            LogLevel::Error,
                            &format!(
                                "could not keep the certificate in {}: {why}",
                                path.display()
                            ),
                        );
                    }
                }
            }
            Err(why) => {
                let when = in_words(wait);
                // Before the failure is told, so a retry asked for the moment it
                // shows is not missed.
                let since = told.asked_again();
                crate::said::say(
                    Subsystem::Agents,
                    LogLevel::Error,
                    &format!(
                        "could not get a certificate for {host}, trying again in {when}: {why}"
                    ),
                );
                // A renewal that fails leaves the current one working.
                if !works {
                    told.update(|telling| {
                        telling.certificate = Some(format!(
                            "Couldn't get a certificate, trying again in {when}: {why}"
                        ));
                    });
                }
                told.waited(wait, since);
                wait = (wait * 2).min(MOST_RETRY_ISSUE);
                told.update(|telling| telling.certificate = None);
            }
        }
    }
}

/// HTTPS to the ACME authority, with `ureq`.
struct Ureq(ureq::Agent);

/// The most of an authority's answer read.
const LONGEST_ANSWER: u64 = 1024 * 1024;

impl Ureq {
    fn new() -> Ureq {
        Ureq(
            ureq::Agent::config_builder()
                .http_status_as_error(false)
                .timeout_global(Some(Duration::from_secs(30)))
                .build()
                .into(),
        )
    }
}

fn answered(answer: Result<ureq::http::Response<ureq::Body>, ureq::Error>) -> io::Result<Answer> {
    let mut answer = answer.map_err(io::Error::other)?;
    let header = |name: &str| {
        answer
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .map(str::to_string)
    };
    let (location, nonce) = (header("location"), header("replay-nonce"));
    let status = answer.status().as_u16();
    let body = answer
        .body_mut()
        .with_config()
        .limit(LONGEST_ANSWER)
        .read_to_vec()
        .map_err(io::Error::other)?;
    Ok(Answer {
        status,
        location,
        nonce,
        body,
    })
}

impl Http for Ureq {
    fn head(&mut self, url: &str) -> io::Result<Answer> {
        answered(self.0.head(url).call())
    }

    fn get(&mut self, url: &str) -> io::Result<Answer> {
        answered(self.0.get(url).call())
    }

    fn post(&mut self, url: &str, body: &[u8]) -> io::Result<Answer> {
        answered(
            self.0
                .post(url)
                .header("Content-Type", "application/jose+json")
                .send(body),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_kept_reads_back_readable_only_by_its_user() {
        let directory = std::env::temp_dir().join(format!("domicile-kept-{}", std::process::id()));
        let path = directory.join("relay.json");
        let mut kept = Kept::load(Some(&path));
        assert!(kept.seed().is_some());
        kept.certificate = Some(KeptCertificate {
            host: "desk.relay.example".into(),
            chain_pem: "chain".into(),
            key_pem: "key".into(),
            issued_ms: 1000,
        });
        kept.save(&path).unwrap();
        let mode = fs::metadata(&path).unwrap().permissions();
        assert_eq!(
            std::os::unix::fs::PermissionsExt::mode(&mode) & 0o777,
            0o600
        );
        let again = Kept::load(Some(&path));
        assert_eq!(again.seed(), kept.seed());
        let certificate = again.certificate_for("desk.relay.example").unwrap();
        assert_eq!(certificate.chain_pem, "chain");
        fs::remove_dir_all(directory).unwrap();
    }

    const DAY: Duration = Duration::from_secs(24 * 60 * 60);

    /// A certificate for `desk.relay.example`, good for `days` from the epoch.
    fn issued(days: u32) -> Issued {
        let key = rcgen::KeyPair::generate().unwrap();
        let mut params = rcgen::CertificateParams::new(vec!["desk.relay.example".into()]).unwrap();
        params.not_before = rcgen::date_time_ymd(1970, 1, 1);
        params.not_after = params.not_before + DAY * days;
        Issued {
            chain_pem: params.self_signed(&key).unwrap().pem(),
            key_pem: key.serialize_pem(),
        }
    }

    fn ms(time: Duration) -> u64 {
        time.as_millis() as u64
    }

    #[test]
    fn a_certificate_is_renewed_with_a_third_of_its_life_left_or_for_another_address() {
        for days in [90, 45] {
            let host = "desk.relay.example";
            let kept = Kept {
                seed: hex(&[1; 32]),
                account: None,
                certificate: Some(KeptCertificate::new(host, issued(days), 0).unwrap()),
            };
            let due = DAY * (days / 3 * 2);
            assert_eq!(kept.renewed_in(host, ms(due - DAY)), Some(DAY));
            assert_eq!(kept.renewed_in(host, ms(due)), None);
            assert_eq!(kept.renewed_in("other.relay.example", 0), None);
            assert!(kept.working(host, ms(DAY * days) - 1).is_some());
            assert!(kept.working(host, ms(DAY * days)).is_none());
        }
    }

    #[test]
    fn a_new_certificate_run_out_by_this_computers_clock_is_refused() {
        let refused = KeptCertificate::new("desk.relay.example", issued(90), ms(DAY * 400));
        assert!(refused.unwrap_err().contains("clock"));
    }

    #[test]
    fn nothing_kept_is_a_new_key_each_time() {
        assert_ne!(Kept::load(None).seed(), Kept::load(None).seed());
    }

    #[test]
    fn the_challenge_is_answered_only_to_acme_and_only_while_set() {
        let certificates = Certificates::default();
        certificates
            .challenge(Some(&Challenge {
                host: "desk.relay.example".into(),
                digest: [7; 32],
            }))
            .unwrap();
        assert!(certificates.challenge.read().unwrap().is_some());
        assert!(!certificates.ready());
        certificates.challenge(None).unwrap();
        assert!(certificates.challenge.read().unwrap().is_none());
    }

    #[test]
    fn a_retry_ends_the_wait_at_once() {
        let state = tempfile::tempdir().expect("a temporary directory");
        let status = state.path().join("domicile/web-agents.json");
        let retry = retry_file(&status);
        retry_now(&status).expect("written");
        let since = touched(&retry);
        let started = Instant::now();
        let waiting = thread::spawn(move || waited(Duration::from_secs(60), Some(&retry), since));
        thread::sleep(Duration::from_millis(1100));
        retry_now(&status).expect("written again");
        waiting.join().expect("waiting does not panic");
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    /// The time can run out between seeing some is left and taking the rest.
    #[test]
    fn a_wait_that_runs_out_while_checking_for_a_retry_ends() {
        let state = tempfile::tempdir().expect("a temporary directory");
        let retry = state.path().join("web-agents.retry");
        for nanoseconds in 0..2000 {
            waited(Duration::from_nanos(nanoseconds), Some(&retry), None);
        }
    }

    #[test]
    fn a_relay_that_stops_acknowledging_the_heartbeat_is_given_up_on() {
        let desks = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = desks.local_addr().unwrap().to_string();
        let public = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let relay = domicile_relay::Relay::new("relay.example", || [1; 32]);
        thread::spawn(move || relay.serve(public, desks));
        let dialed = dial(&address, &[2; 32]).unwrap();
        let mut timeout: libc::c_uint = 0;
        let mut size = std::mem::size_of_val(&timeout) as libc::socklen_t;
        // SAFETY: the descriptor is the control connection's, open for this
        // call, and the option is the size it says.
        let got = unsafe {
            libc::getsockopt(
                std::os::fd::AsRawFd::as_raw_fd(dialed.control.get_ref()),
                libc::IPPROTO_TCP,
                libc::TCP_USER_TIMEOUT,
                std::ptr::from_mut(&mut timeout).cast(),
                &mut size,
            )
        };
        assert_eq!(got, 0);
        assert_eq!(u128::from(timeout), HEARTBEAT.as_millis());
    }

    #[test]
    fn waits_read_in_words() {
        assert_eq!(in_words(RETRY_ISSUE), "2 minutes");
        assert_eq!(in_words(MOST_RETRY_ISSUE), "an hour");
    }
}

//! One cast, start to end: the picture from the portal, the link to the TV,
//! the RTSP session the TV opens, and the pipeline that sends.

use std::cell::LazyCell;
use std::net::{IpAddr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use zbus::Connection;

use crate::mice::{self, Display, MiceError};
use crate::p2p::{Address, P2p, P2pError};
use crate::portal::{self, PortalError};
use crate::session::{self, Ended, SessionError};
use crate::stream::{self, Encoder};
use crate::wfd::RTSP_PORT;

/// How long the TV may take to open RTSP once linked.
const CONNECT_BACK_WITHIN: Duration = Duration::from_secs(30);

/// How often a wait looks at its stop flag.
const TICK: Duration = Duration::from_millis(250);

/// A TV to cast to.
#[derive(Debug, Clone)]
pub enum Tv {
    /// A Wi-Fi Direct peer, by its NetworkManager path.
    P2p(String),
    Lan(Display),
}

#[derive(Debug, thiserror::Error)]
pub enum CastError {
    #[error(transparent)]
    Portal(#[from] PortalError),
    #[error(transparent)]
    P2p(#[from] P2pError),
    #[error(transparent)]
    Mice(#[from] MiceError),
    #[error(transparent)]
    Session(#[from] SessionError),
    #[error("another cast is already running")]
    Busy,
    #[error(
        "the TV didn't connect back to this computer: a firewall may be blocking TCP port 7236"
    )]
    NoConnectBack,
    #[error("the picture couldn't be sent: {0}")]
    Pipeline(std::io::Error),
    #[error("the picture stopped: its encoder ended")]
    PipelineEnded,
    #[error("the cast was stopped before it started")]
    Stopped,
}

/// The buses a cast talks on.
pub struct Buses {
    pub session: Connection,
    pub system: Connection,
}

/// Casts to `tv` until it ends or `stop` is set, calling `started` once the
/// TV plays. `name` is what a LAN TV is told this computer is called.
pub fn run(
    buses: &Buses,
    tv: &Tv,
    name: &str,
    stop: &Arc<AtomicBool>,
    started: impl FnOnce(),
) -> Result<Ended, CastError> {
    // The picture first, so a cancel in the share picker touches no Wi-Fi.
    let shared = portal::share(&buses.session)?;
    let listener =
        TcpListener::bind(("0.0.0.0", RTSP_PORT)).map_err(|error| match error.kind() {
            std::io::ErrorKind::AddrInUse => CastError::Busy,
            _ => CastError::Pipeline(error),
        })?;
    // Held for the cast: dropping either ends the TV's link.
    let (_p2p_link, _announced, local, (rtsp, peer)) = match tv {
        Tv::P2p(peer) => {
            let (link, address) = P2p::open(&buses.system)?.connect(peer)?;
            let connected = accept(&listener, stop, p2p_tv(address))?;
            (Some(link), None, IpAddr::V4(address.ip), connected)
        }
        Tv::Lan(display) => {
            let announced = mice::announce(&buses.system, display, name)?;
            let is_tv = lan_tv(announced.display.address, || {
                announced.display.addresses(&buses.system)
            });
            let connected = accept(&listener, stop, is_tv)?;
            let local = announced.local;
            (None, Some(announced), local, connected)
        }
    };
    let connection = rtsp.try_clone().map_err(CastError::Pipeline)?;
    let playing = session::start(rtsp, &local.to_string())?;
    let target = stream::Target {
        address: peer.ip(),
        negotiated: playing.negotiated.clone(),
        node: shared.node,
    };
    let child = stream::spawn(
        &target,
        shared.remote.try_clone().map_err(CastError::Pipeline)?,
        Encoder::found(),
    )
    .map_err(CastError::Pipeline)?;
    started();
    let pipeline = watch(child, stop.clone(), move || {
        // The TV may have closed it already.
        let _ = connection.shutdown(Shutdown::Both);
    });
    let ended = playing.serve(stop);
    let died = pipeline.end();
    drop(shared);
    match (ended?, died) {
        (_, true) => Err(CastError::PipelineEnded),
        (ended, false) => Ok(ended),
    }
}

/// Both ends of a connection to the RTSP port.
struct Ends {
    local: IpAddr,
    peer: IpAddr,
}

/// Tells a LAN TV's connections: from the address `resolved`, or another of
/// its own, which a TV on both Wi-Fi and Ethernet may connect back from.
/// `addresses` looks those up, once.
fn lan_tv(resolved: IpAddr, addresses: impl FnOnce() -> Vec<IpAddr>) -> impl FnMut(Ends) -> bool {
    let others = LazyCell::new(addresses);
    move |ends| ends.peer == resolved || others.contains(&ends.peer)
}

/// Tells a Wi-Fi Direct TV's connections: over the link, where this computer
/// is at `link`. The TV's own address is not known before it connects.
fn p2p_tv(link: Address) -> impl FnMut(Ends) -> bool {
    move |ends| ends.local == link.ip && link.reaches(ends.peer)
}

/// The TV's RTSP connection, once it opens one. One that `is_tv` denies is
/// closed.
fn accept(
    listener: &TcpListener,
    stop: &AtomicBool,
    mut is_tv: impl FnMut(Ends) -> bool,
) -> Result<(TcpStream, SocketAddr), CastError> {
    listener
        .set_nonblocking(true)
        .map_err(CastError::Pipeline)?;
    let deadline = Instant::now() + CONNECT_BACK_WITHIN;
    while Instant::now() < deadline {
        if stop.load(Ordering::Relaxed) {
            return Err(CastError::Stopped);
        }
        match listener.accept() {
            Ok((stream, peer)) => {
                let ends = Ends {
                    local: stream.local_addr().map_err(CastError::Pipeline)?.ip(),
                    peer: peer.ip(),
                };
                if is_tv(ends) {
                    stream.set_nonblocking(false).map_err(CastError::Pipeline)?;
                    return Ok((stream, peer));
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => thread::sleep(TICK),
            Err(error) => return Err(CastError::Pipeline(error)),
        }
    }
    Err(CastError::NoConnectBack)
}

/// The pipeline, watched on its own thread: its exit sets the cast's stop
/// flag. [`session::TEAR_DOWN_WITHIN`] after another sets it, the pipeline is
/// ended and `hang_up` called, whatever the TV does.
struct Watched {
    kill: mpsc::Sender<()>,
    done: thread::JoinHandle<bool>,
}

fn watch(
    mut child: std::process::Child,
    stop: Arc<AtomicBool>,
    hang_up: impl FnOnce() + Send + 'static,
) -> Watched {
    let (kill, killed) = mpsc::channel();
    let mut stopped_at = None;
    let done = thread::spawn(move || loop {
        if let Ok(Some(_)) = child.try_wait() {
            stop.store(true, Ordering::Relaxed);
            return true;
        }
        if stop.load(Ordering::Relaxed) {
            stopped_at.get_or_insert_with(Instant::now);
        }
        let overdue =
            stopped_at.is_some_and(|since: Instant| since.elapsed() > session::TEAR_DOWN_WITHIN);
        if killed.recv_timeout(TICK).is_ok() || overdue {
            let _ = child.kill();
            let _ = child.wait();
            hang_up();
            return false;
        }
    });
    Watched { kill, done }
}

impl Watched {
    /// Ends the pipeline: whether it had ended on its own.
    fn end(self) -> bool {
        let _ = self.kill.send(());
        self.done.join().unwrap_or(true)
    }
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;
    use std::net::Ipv4Addr;
    use std::os::fd::{FromRawFd, OwnedFd};

    use super::*;

    /// A connection to `listener` from `address`, one of this computer's own.
    fn from(address: &str, listener: &TcpListener) -> TcpStream {
        // SAFETY: plain socket calls on a descriptor this function owns,
        // with an address that outlives them.
        unsafe {
            let fd = libc::socket(libc::AF_INET, libc::SOCK_STREAM, 0);
            assert!(fd >= 0, "a socket");
            let socket = TcpStream::from(OwnedFd::from_raw_fd(fd));
            let port = listener.local_addr().expect("an address").port();
            for (call, to, port) in [
                (libc::bind as unsafe extern "C" fn(_, _, _) -> _, address, 0),
                (libc::connect, "127.0.0.1", port),
            ] {
                let ip: Ipv4Addr = to.parse().expect("an address");
                let mut name: libc::sockaddr_in = std::mem::zeroed();
                name.sin_family = libc::AF_INET as libc::sa_family_t;
                name.sin_port = port.to_be();
                name.sin_addr.s_addr = u32::from(ip).to_be();
                let length = std::mem::size_of_val(&name) as libc::socklen_t;
                assert_eq!(call(fd, (&raw const name).cast(), length), 0, "{to}");
            }
            socket
        }
    }

    #[test]
    fn waits_for_the_tv_past_a_connection_that_is_not_its() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("a listener");
        let _other = from("127.0.0.3", &listener);
        let _tv = from("127.0.0.2", &listener);
        let tv: IpAddr = "127.0.0.2".parse().expect("an address");

        let (_, peer) = accept(&listener, &AtomicBool::new(false), |ends| ends.peer == tv)
            .expect("the TV connects");

        assert_eq!(peer.ip(), tv);
    }

    #[test]
    fn a_lan_tv_connects_back_from_any_address_it_has() {
        let looked_up = Cell::new(0);
        let resolved: IpAddr = "192.168.1.20".parse().expect("an address");
        let other: IpAddr = "192.168.1.21".parse().expect("an address");
        let mut is_tv = lan_tv(resolved, || {
            looked_up.set(looked_up.get() + 1);
            vec![resolved, other]
        });
        let ends = |peer: &str| Ends {
            local: "192.168.1.5".parse().expect("an address"),
            peer: peer.parse().expect("an address"),
        };

        assert!(is_tv(ends("192.168.1.20")));
        assert_eq!(looked_up.get(), 0);
        assert!(!is_tv(ends("192.168.1.66")));
        assert!(is_tv(ends("192.168.1.21")));
        assert_eq!(looked_up.get(), 1);
    }

    #[test]
    fn a_wifi_direct_tv_connects_back_over_its_link() {
        let mut is_tv = p2p_tv(Address {
            ip: "192.168.49.1".parse().expect("an address"),
            prefix: 24,
        });
        let mut connects = |local: &str, peer: &str| {
            is_tv(Ends {
                local: local.parse().expect("an address"),
                peer: peer.parse().expect("an address"),
            })
        };

        // The link's DHCP server picks the TV's address, so any on it is.
        assert!(connects("192.168.49.1", "192.168.49.10"));
        assert!(connects("192.168.49.1", "192.168.49.200"));
        // Another network's, to this computer's address there or on the link.
        assert!(!connects("192.168.1.5", "192.168.1.66"));
        assert!(!connects("192.168.49.1", "192.168.1.66"));
    }

    #[test]
    fn stops_the_picture_soon_after_the_cast_is_stopped() {
        let child = std::process::Command::new("sleep")
            .arg("60")
            .spawn()
            .expect("a pipeline");
        let stop = Arc::new(AtomicBool::new(false));
        let (hang_up, hung_up) = mpsc::channel();
        let pipeline = watch(child, stop.clone(), move || {
            hang_up.send(()).expect("the test waits");
        });

        stop.store(true, Ordering::Relaxed);

        let deadline = Instant::now() + Duration::from_secs(5);
        while !pipeline.done.is_finished() && Instant::now() < deadline {
            thread::sleep(TICK);
        }
        assert!(pipeline.done.is_finished(), "the picture is still sent");
        assert!(!pipeline.end(), "it did not end on its own");
        assert!(hung_up.try_recv().is_ok(), "the TV is hung up on");
    }
}

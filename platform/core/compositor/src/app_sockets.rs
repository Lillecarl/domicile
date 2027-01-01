//! Finds the processes asking a running app for something over its Unix socket.
//!
//! `emacsclient` and the like open no window: they ask an app that is already
//! running, which opens it. The window's process says nothing of who asked;
//! the connection between the two does. The kernel lists each Unix socket with
//! the one it is connected to (`sock_diag(7)`), and `/proc` says which process
//! has which.

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{self, Read, Write};
use std::os::fd::FromRawFd;

/// `<linux/sock_diag.h>` and `<linux/unix_diag.h>`, which `libc` leaves out.
const SOCK_DIAG_BY_FAMILY: u16 = 20;
const UDIAG_SHOW_NAME: u32 = 1;
const UDIAG_SHOW_PEER: u32 = 4;
const UNIX_DIAG_NAME: u16 = 0;
const UNIX_DIAG_PEER: u16 = 2;

/// The lengths of `nlmsghdr` and `unix_diag_msg`, and where the latter has the
/// socket's inode.
const NLMSGHDR: usize = 16;
const UNIX_DIAG_MSG: usize = 16;
const INODE: usize = 4;

/// Of `candidates`, the first process connected to a socket the process `app`
/// listens on.
pub fn asking(app: u32, candidates: impl Iterator<Item = u32>) -> io::Result<Option<u32>> {
    let sockets = unix_sockets()?;
    // A socket accepted from a listening one has its name; one that dialed has
    // none. So an app that dialed a candidate, such as a key agent, is not
    // asked by it.
    let askers: HashSet<u32> = sockets_of(app)?
        .iter()
        .filter_map(|inode| sockets.get(inode))
        .filter(|socket| socket.named)
        .filter_map(|socket| socket.peer)
        .collect();
    for candidate in candidates {
        match sockets_of(candidate) {
            Ok(its) if !its.is_disjoint(&askers) => return Ok(Some(candidate)),
            Ok(_) => {}
            // It ended meanwhile, or runs as another user, as `sudo` does.
            Err(why)
                if matches!(
                    why.kind(),
                    io::ErrorKind::NotFound | io::ErrorKind::PermissionDenied
                ) => {}
            Err(why) => return Err(why),
        }
    }
    Ok(None)
}

/// Every running process.
pub fn processes() -> io::Result<Vec<u32>> {
    let entries = std::fs::read_dir("/proc")?.collect::<io::Result<Vec<_>>>()?;
    Ok(entries
        .iter()
        .filter_map(|entry| entry.file_name().to_str()?.parse().ok())
        .collect())
}

/// The inodes of the sockets process `pid` has open.
fn sockets_of(pid: u32) -> io::Result<HashSet<u32>> {
    let open = std::fs::read_dir(format!("/proc/{pid}/fd"))?.collect::<io::Result<Vec<_>>>()?;
    Ok(open
        .iter()
        // One closed since it was listed has no link.
        .filter_map(|fd| std::fs::read_link(fd.path()).ok())
        .filter_map(|link| {
            link.to_str()?
                .strip_prefix("socket:[")?
                .strip_suffix(']')?
                .parse()
                .ok()
        })
        .collect())
}

/// One Unix socket, as the kernel lists it.
#[derive(Debug, PartialEq, Eq)]
struct UnixSocket {
    named: bool,
    /// The inode of the socket it is connected to.
    peer: Option<u32>,
}

/// Every Unix socket, by its inode.
fn unix_sockets() -> io::Result<HashMap<u32, UnixSocket>> {
    // SAFETY: a plain socket call; the result is checked before use.
    let fd = unsafe {
        libc::socket(
            libc::AF_NETLINK,
            libc::SOCK_DGRAM | libc::SOCK_CLOEXEC,
            libc::NETLINK_SOCK_DIAG,
        )
    };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: `fd` is a socket this process just opened and owns.
    let mut kernel = unsafe { File::from_raw_fd(fd) };
    // An unconnected netlink socket reads and writes with the kernel.
    kernel.write_all(&every_unix_socket())?;
    let mut sockets = HashMap::new();
    // Larger than any datagram of a dump.
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let length = kernel.read(&mut buffer)?;
        if read_sockets(&buffer[..length], &mut sockets)? {
            return Ok(sockets);
        }
    }
}

/// The request to list every Unix socket with its name and its peer: an
/// `nlmsghdr`, then a `unix_diag_req`.
fn every_unix_socket() -> Vec<u8> {
    let length = 40u32.to_ne_bytes();
    let flags = (libc::NLM_F_REQUEST | libc::NLM_F_DUMP) as u16;
    let header = [
        length.as_slice(),
        &SOCK_DIAG_BY_FAMILY.to_ne_bytes(),
        &flags.to_ne_bytes(),
        // The sequence number and port, which the kernel fills in.
        &[0; 8],
    ];
    let request = [
        [libc::AF_UNIX as u8, 0, 0, 0].as_slice(),
        // In any state, and of any inode.
        &u32::MAX.to_ne_bytes(),
        &0u32.to_ne_bytes(),
        &(UDIAG_SHOW_NAME | UDIAG_SHOW_PEER).to_ne_bytes(),
        // No cookie.
        &[0xff; 8],
    ];
    [header.concat(), request.concat()].concat()
}

/// Reads the sockets a `datagram` of the kernel's answer lists into `sockets`.
/// Returns whether it ends the answer.
fn read_sockets(datagram: &[u8], sockets: &mut HashMap<u32, UnixSocket>) -> io::Result<bool> {
    for (kind, body) in parts(datagram, NLMSGHDR, |header| {
        (number(header, 0) as usize, half(header, 4))
    }) {
        match libc::c_int::from(kind) {
            libc::NLMSG_DONE => return Ok(true),
            libc::NLMSG_ERROR => {
                return Err(io::Error::from_raw_os_error(
                    (number(body, 0) as i32).wrapping_neg(),
                ))
            }
            _ => {
                let mut socket = UnixSocket {
                    named: false,
                    peer: None,
                };
                for (kind, value) in parts(&body[UNIX_DIAG_MSG..], 4, |header| {
                    (usize::from(half(header, 0)), half(header, 2))
                }) {
                    match kind {
                        UNIX_DIAG_NAME => socket.named = true,
                        UNIX_DIAG_PEER => socket.peer = Some(number(value, 0)),
                        _ => {}
                    }
                }
                sockets.insert(number(body, INODE), socket);
            }
        }
    }
    Ok(false)
}

/// The type and value of each part of `bytes`, whose `header` bytes `read`
/// takes the part's length and type from. Each starts on a multiple of 4.
fn parts(
    bytes: &[u8],
    header: usize,
    read: impl Fn(&[u8]) -> (usize, u16),
) -> impl Iterator<Item = (u16, &[u8])> {
    let mut rest = bytes;
    std::iter::from_fn(move || {
        if rest.is_empty() {
            return None;
        }
        let (length, kind) = read(rest);
        let value = &rest[header..length];
        rest = &rest[length.next_multiple_of(4).min(rest.len())..];
        Some((kind, value))
    })
}

fn number(bytes: &[u8], at: usize) -> u32 {
    u32::from_ne_bytes(bytes[at..at + 4].try_into().expect("four bytes"))
}

fn half(bytes: &[u8], at: usize) -> u16 {
    u16::from_ne_bytes(bytes[at..at + 2].try_into().expect("two bytes"))
}

#[cfg(test)]
mod tests {
    use std::os::fd::AsRawFd;
    use std::os::unix::net::{UnixListener, UnixStream};

    use super::*;

    #[test]
    fn a_process_that_dialed_an_apps_socket_asks_it() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("app.sock");
        let listening = UnixListener::bind(&path).unwrap();
        let me = std::process::id();
        let _dialed = UnixStream::connect(&path).unwrap();
        let _accepted = listening.accept().unwrap();

        assert_eq!(asking(me, [me].into_iter()).unwrap(), Some(me));
    }

    #[test]
    fn the_kernel_lists_which_end_of_a_connection_has_a_name() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("app.sock");
        let listening = UnixListener::bind(&path).unwrap();
        let dialed = UnixStream::connect(&path).unwrap();
        let (accepted, _) = listening.accept().unwrap();

        let sockets = unix_sockets().unwrap();

        let inode = |fd: &UnixStream| {
            let link = std::fs::read_link(format!("/proc/self/fd/{}", fd.as_raw_fd())).unwrap();
            let link = link.to_str().unwrap();
            link["socket:[".len()..link.len() - 1].parse().unwrap()
        };
        let (dialed, accepted): (u32, u32) = (inode(&dialed), inode(&accepted));
        assert_eq!(
            sockets[&accepted],
            UnixSocket {
                named: true,
                peer: Some(dialed)
            }
        );
        assert_eq!(
            sockets[&dialed],
            UnixSocket {
                named: false,
                peer: Some(accepted)
            }
        );
    }

    #[test]
    fn a_process_that_ended_asks_nothing() {
        assert_eq!(
            asking(std::process::id(), [u32::MAX].into_iter()).unwrap(),
            None
        );
    }
}

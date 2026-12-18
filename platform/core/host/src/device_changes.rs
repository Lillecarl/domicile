//! The kernel's device changes, for [`SystemRequest::WatchDevices`]: what
//! `/sys` can't report to an inotify watch.
//!
//! A device added, removed or changed is a uevent on a
//! `NETLINK_KOBJECT_UEVENT` socket. A network link's carrier, global
//! addresses and IPv4 default route send no uevent, so `net` also listens to
//! the kernel's link, address and route messages on a `NETLINK_ROUTE` socket. Each watch has its own sockets: the kernel copies every message to
//! every listener, so no watch takes one from another.
//!
//! [`SystemRequest::WatchDevices`]: domicile_protocol::SystemRequest::WatchDevices

use std::io;
use std::os::fd::{AsFd, AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::net::UnixStream;
use std::thread;

/// The subsystem whose changes include its links' carrier, addresses and
/// routes.
const NET: &str = "net";

/// What a running watch hears.
#[derive(Debug)]
pub enum Heard<'a> {
    /// A device of this subsystem was added, removed or changed. When the
    /// kernel dropped messages for a full socket, every watched subsystem is
    /// heard, since any of them may have changed.
    Changed(&'a str),
    /// The watch can't go on, and ends.
    Failed(io::Error),
}

/// A running watch, which ends when it drops.
pub struct DeviceWatch {
    /// Its thread ends when this end of the pair closes.
    _stop: UnixStream,
}

/// Starts watching the devices of `subsystems`, and calls `heard` on the
/// watch's own thread for each change, or once with the failure that ends it.
pub fn watch(
    subsystems: Vec<String>,
    heard: impl Fn(Heard) + Send + 'static,
) -> io::Result<DeviceWatch> {
    let uevents = netlink(libc::NETLINK_KOBJECT_UEVENT, KERNEL_UEVENTS)?;
    let links = match subsystems.iter().any(|subsystem| subsystem == NET) {
        true => Some(netlink(libc::NETLINK_ROUTE, ROUTE_GROUPS)?),
        false => None,
    };
    let (stop, stopped) = UnixStream::pair()?;
    thread::spawn(move || {
        if let Err(error) = listen(&subsystems, &uevents, links.as_ref(), &stopped, &heard) {
            heard(Heard::Failed(error));
        }
    });
    Ok(DeviceWatch { _stop: stop })
}

/// The multicast group the kernel sends its uevents to; udev's own are 2.
const KERNEL_UEVENTS: u32 = 1;

/// The `NETLINK_ROUTE` groups of links, IPv4 and IPv6 addresses, and IPv4
/// routes: what `system-network` reads of them.
const ROUTE_GROUPS: u32 = (libc::RTMGRP_LINK
    | libc::RTMGRP_IPV4_IFADDR
    | libc::RTMGRP_IPV6_IFADDR
    | libc::RTMGRP_IPV4_ROUTE) as u32;

/// A netlink socket of `protocol` bound to the multicast `groups`.
fn netlink(protocol: libc::c_int, groups: u32) -> io::Result<OwnedFd> {
    // SAFETY: a plain socket call; the result is checked before use.
    let fd = unsafe {
        libc::socket(
            libc::AF_NETLINK,
            libc::SOCK_DGRAM | libc::SOCK_CLOEXEC,
            protocol,
        )
    };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: `fd` is a socket this process just opened and owns.
    let socket = unsafe { OwnedFd::from_raw_fd(fd) };
    // SAFETY: `sockaddr_nl` is plain data, so zeroed is a valid value.
    let mut address: libc::sockaddr_nl = unsafe { std::mem::zeroed() };
    address.nl_family = libc::AF_NETLINK as libc::sa_family_t;
    address.nl_groups = groups;
    // SAFETY: `address` is a valid `sockaddr_nl` of the length given.
    let bound = unsafe {
        libc::bind(
            socket.as_raw_fd(),
            std::ptr::addr_of!(address).cast(),
            std::mem::size_of::<libc::sockaddr_nl>() as libc::socklen_t,
        )
    };
    match bound {
        0 => Ok(socket),
        _ => Err(io::Error::last_os_error()),
    }
}

/// Reads the sockets until `stopped`'s other end closes, telling `heard` of
/// each change to one of `subsystems`.
fn listen(
    subsystems: &[String],
    uevents: &OwnedFd,
    links: Option<&OwnedFd>,
    stopped: &UnixStream,
    heard: &impl Fn(Heard),
) -> io::Result<()> {
    // Room for the largest message either socket sends.
    let mut buffer = vec![0u8; 64 * 1024];
    let mut polled = [uevents.as_fd(), stopped.as_fd()]
        .into_iter()
        .chain(links.map(AsFd::as_fd))
        .map(|fd| libc::pollfd {
            fd: fd.as_raw_fd(),
            events: libc::POLLIN,
            revents: 0,
        })
        .collect::<Vec<_>>();
    loop {
        // SAFETY: `polled` is a valid array of its own length.
        let ready = unsafe { libc::poll(polled.as_mut_ptr(), polled.len() as libc::nfds_t, -1) };
        if ready < 0 {
            let error = io::Error::last_os_error();
            match error.kind() {
                io::ErrorKind::Interrupted => continue,
                _ => return Err(error),
            }
        }
        if polled[1].revents != 0 {
            return Ok(());
        }
        if polled[0].revents != 0 {
            match received(uevents, &mut buffer)? {
                Received::Datagram(length) => {
                    if let Some(subsystem) = uevent_subsystem(&buffer[..length])
                        .and_then(|subsystem| subsystems.iter().find(|s| *s == subsystem))
                    {
                        heard(Heard::Changed(subsystem));
                    }
                }
                Received::Dropped => subsystems.iter().for_each(|s| heard(Heard::Changed(s))),
                Received::Nothing => {}
            }
        }
        if let Some(links) = links.filter(|_| polled[2].revents != 0) {
            match received(links, &mut buffer)? {
                Received::Datagram(length) => {
                    if net_changed(&buffer[..length]) {
                        heard(Heard::Changed(NET));
                    }
                }
                Received::Dropped => subsystems.iter().for_each(|s| heard(Heard::Changed(s))),
                Received::Nothing => {}
            }
        }
    }
}

/// What one read of a netlink socket gave.
enum Received {
    /// A datagram of this many bytes, at the start of the buffer.
    Datagram(usize),
    /// The kernel dropped messages because the socket was full.
    Dropped,
    /// Nothing from the kernel: none was queued after all, or a process
    /// with `CAP_NET_ADMIN` sent it.
    Nothing,
}

fn received(socket: &OwnedFd, buffer: &mut [u8]) -> io::Result<Received> {
    loop {
        // SAFETY: `sockaddr_nl` is plain data, so zeroed is a valid value.
        let mut sender: libc::sockaddr_nl = unsafe { std::mem::zeroed() };
        let mut sender_length = std::mem::size_of::<libc::sockaddr_nl>() as libc::socklen_t;
        // SAFETY: `buffer` is valid to write for its own length, and `sender`
        // for `sender_length`. Not waiting keeps a spurious wakeup from
        // blocking the thread past its stop.
        let length = unsafe {
            libc::recvfrom(
                socket.as_raw_fd(),
                buffer.as_mut_ptr().cast(),
                buffer.len(),
                libc::MSG_DONTWAIT,
                std::ptr::addr_of_mut!(sender).cast(),
                &mut sender_length,
            )
        };
        if length >= 0 {
            return Ok(match sender.nl_pid {
                0 => Received::Datagram(length as usize),
                _ => Received::Nothing,
            });
        }
        let error = io::Error::last_os_error();
        match error.raw_os_error() {
            Some(libc::EINTR) => continue,
            Some(libc::EAGAIN) => return Ok(Received::Nothing),
            Some(libc::ENOBUFS) => return Ok(Received::Dropped),
            _ => return Err(error),
        }
    }
}

/// The subsystem a kernel uevent is about: `add@/devices/…`, then
/// NUL-separated `KEY=value` pairs, one of them `SUBSYSTEM`.
fn uevent_subsystem(datagram: &[u8]) -> Option<&str> {
    datagram
        .split(|byte| *byte == 0)
        .find_map(|pair| pair.strip_prefix(b"SUBSYSTEM="))
        .and_then(|subsystem| std::str::from_utf8(subsystem).ok())
}

/// Whether a `NETLINK_ROUTE` datagram says a link, a global address or a
/// default route was added, removed or changed. A wireless event, which rides
/// a link message, isn't a change to the link. Other routes, such as the
/// local ones an address brings, and link-scope addresses change nothing
/// shown, and would wake a reader on every VPN or container start.
fn net_changed(datagram: &[u8]) -> bool {
    messages(datagram).any(|(kind, body)| match kind {
        libc::RTM_NEWLINK | libc::RTM_DELLINK => {
            !attributes(body.get(IFINFOMSG..).unwrap_or_default())
                .any(|attribute| attribute == libc::IFLA_WIRELESS)
        }
        // `ifaddrmsg`'s scope.
        libc::RTM_NEWADDR | libc::RTM_DELADDR => body.get(3) == Some(&libc::RT_SCOPE_UNIVERSE),
        // `rtmsg`'s destination length: 0 for a default route.
        libc::RTM_NEWROUTE | libc::RTM_DELROUTE => body.get(1) == Some(&0),
        _ => false,
    })
}

/// The length of `nlmsghdr`, which starts each netlink message.
const NLMSGHDR: usize = 16;

/// The length of `ifinfomsg`, which starts a link message's body.
const IFINFOMSG: usize = 16;

/// A netlink message's or attribute's start, rounded up to 4 bytes.
fn aligned(length: usize) -> usize {
    length.next_multiple_of(4)
}

/// The type and body of each netlink message in `datagram`.
fn messages(datagram: &[u8]) -> impl Iterator<Item = (u16, &[u8])> {
    let mut rest = datagram;
    std::iter::from_fn(move || {
        let length = u32::from_ne_bytes(rest.get(..4)?.try_into().ok()?) as usize;
        let kind = u16::from_ne_bytes(rest.get(4..6)?.try_into().ok()?);
        let body = rest.get(NLMSGHDR..length)?;
        rest = rest.get(aligned(length)..).unwrap_or_default();
        Some((kind, body))
    })
}

/// The type of each `rtattr` in `body`.
fn attributes(body: &[u8]) -> impl Iterator<Item = u16> + '_ {
    let mut rest = body;
    std::iter::from_fn(move || {
        let length = u16::from_ne_bytes(rest.get(..2)?.try_into().ok()?) as usize;
        let kind = u16::from_ne_bytes(rest.get(2..4)?.try_into().ok()?);
        // A length shorter than its own header would never move on.
        rest = rest.get(aligned(length.max(4))..).unwrap_or_default();
        Some(kind)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A uevent as the kernel sends it.
    fn uevent(pairs: &[&str]) -> Vec<u8> {
        ["add@/devices/pci0000:00/0000:00:1f.3/sound/card0"]
            .iter()
            .chain(pairs)
            .flat_map(|part| part.bytes().chain([0]))
            .collect()
    }

    #[test]
    fn a_uevent_names_its_subsystem() {
        assert_eq!(
            uevent_subsystem(&uevent(&[
                "ACTION=add",
                "DEVPATH=/devices/pci0000:00/0000:00:1f.3/sound/card0",
                "SUBSYSTEM=sound",
                "SEQNUM=4012",
            ])),
            Some("sound")
        );
    }

    #[test]
    fn a_message_without_a_subsystem_names_none() {
        assert_eq!(uevent_subsystem(&uevent(&["ACTION=add"])), None);
        // udev's own messages, which only its group carries, start so.
        assert_eq!(uevent_subsystem(b"libudev\0\xfe\xed\xca\xfe"), None);
    }

    /// One `NETLINK_ROUTE` message of `kind`, its `ifinfomsg` and attributes.
    fn route_message(kind: u16, attributes: &[(u16, &[u8])]) -> Vec<u8> {
        let body = [0u8; 16]
            .into_iter()
            .chain(attributes.iter().flat_map(|(kind, data)| {
                let length = 4 + data.len() as u16;
                let padding = (4 - data.len() % 4) % 4;
                length
                    .to_ne_bytes()
                    .into_iter()
                    .chain(kind.to_ne_bytes())
                    .chain(data.iter().copied())
                    .chain(std::iter::repeat_n(0, padding))
            }))
            .collect::<Vec<_>>();
        let length = 16 + body.len() as u32;
        length
            .to_ne_bytes()
            .into_iter()
            .chain(kind.to_ne_bytes())
            .chain([0u8; 10])
            .chain(body)
            .collect()
    }

    #[test]
    fn a_link_added_removed_or_changed_is_a_change() {
        let name: (u16, &[u8]) = (libc::IFLA_IFNAME, b"eth0\0");
        assert!(net_changed(&route_message(libc::RTM_NEWLINK, &[name])));
        assert!(net_changed(&route_message(libc::RTM_DELLINK, &[name])));
    }

    /// A message of `kind` whose body starts with `head`.
    fn with_body(kind: u16, head: &[u8]) -> Vec<u8> {
        let mut message = route_message(kind, &[]);
        message[NLMSGHDR..NLMSGHDR + head.len()].copy_from_slice(head);
        message
    }

    #[test]
    fn a_global_address_added_or_removed_is_a_change() {
        // family, prefix length, flags, scope.
        let global = [libc::AF_INET6 as u8, 64, 0, libc::RT_SCOPE_UNIVERSE];
        let link = [libc::AF_INET6 as u8, 64, 0, libc::RT_SCOPE_LINK];
        assert!(net_changed(&with_body(libc::RTM_NEWADDR, &global)));
        assert!(net_changed(&with_body(libc::RTM_DELADDR, &global)));
        assert!(!net_changed(&with_body(libc::RTM_NEWADDR, &link)));
    }

    #[test]
    fn only_a_default_route_is_a_change() {
        // family, destination length.
        let default = [libc::AF_INET as u8, 0];
        let local = [libc::AF_INET as u8, 32];
        assert!(net_changed(&with_body(libc::RTM_NEWROUTE, &default)));
        assert!(net_changed(&with_body(libc::RTM_DELROUTE, &default)));
        assert!(!net_changed(&with_body(libc::RTM_NEWROUTE, &local)));
        assert!(!net_changed(&with_body(libc::RTM_NEWNEIGH, &default)));
    }

    #[test]
    fn net_hears_links_addresses_and_ipv4_routes() {
        assert_eq!(ROUTE_GROUPS, 0x1 | 0x10 | 0x100 | 0x40);
    }

    #[test]
    fn a_wireless_event_is_no_change_to_its_link() {
        let wireless: (u16, &[u8]) = (libc::IFLA_WIRELESS, &[8, 0, 0x19, 0x8b, 0, 0, 0, 0]);
        assert!(!net_changed(&route_message(
            libc::RTM_NEWLINK,
            &[(libc::IFLA_IFNAME, b"wlan0\0"), wireless]
        )));
    }

    #[test]
    fn one_change_among_several_messages_is_a_change() {
        let wireless: (u16, &[u8]) = (libc::IFLA_WIRELESS, &[8, 0, 0x19, 0x8b, 0, 0, 0, 0]);
        let both = [
            route_message(libc::RTM_NEWLINK, &[wireless]),
            route_message(libc::RTM_NEWLINK, &[(libc::IFLA_IFNAME, b"wlan0\0")]),
        ]
        .concat();
        assert!(net_changed(&both));
    }

    #[test]
    fn a_malformed_datagram_is_no_change_and_ends() {
        let whole = route_message(libc::RTM_NEWLINK, &[(libc::IFLA_IFNAME, b"eth0\0")]);
        let with_length = |length: u32| [&length.to_ne_bytes()[..], &whole[4..]].concat();
        // Shorter than its own header, longer than the datagram, cut mid-header.
        assert!(!net_changed(&with_length(0)));
        assert!(!net_changed(&with_length(15)));
        assert!(!net_changed(&with_length(u32::MAX)));
        assert!(!net_changed(&whole[..10]));
        assert!(!net_changed(&[]));
    }

    #[test]
    fn a_malformed_attribute_ends_the_attributes() {
        // Zero-length and oversized attributes still end.
        assert_eq!(attributes(&[0, 0, 3, 0, 0, 0, 4, 0]).count(), 2);
        assert_eq!(attributes(&[0xff, 0xff, 3, 0]).collect::<Vec<_>>(), [3]);
        assert_eq!(attributes(&[4, 0, 3]).count(), 0);
    }

    #[test]
    fn the_watch_ends_its_thread_when_it_drops() {
        let (alive, ended) = std::sync::mpsc::channel::<()>();
        let watch = watch(vec![NET.into()], move |_| {
            let _ = &alive;
        })
        .unwrap();
        drop(watch);
        // The thread drops `heard`, and with it the sender, as it ends.
        assert_eq!(
            ended.recv_timeout(std::time::Duration::from_secs(5)),
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected)
        );
    }
}

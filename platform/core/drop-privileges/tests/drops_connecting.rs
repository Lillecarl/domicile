//! See `drops_the_network_and_programs.rs` on one test a file.

use std::io::{ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::os::fd::AsRawFd;

use domicile_drop_privileges::{drop_privileges, Privilege};

/// Points `socket`, already connected, at `address`: the kernel first lets go
/// of the old one, asked with an address of no family.
fn pointed_at(socket: &TcpStream, address: SocketAddr) -> std::io::Result<()> {
    let SocketAddr::V4(address) = address else {
        panic!("the test listens on IPv4");
    };
    let to = |family: libc::c_int| libc::sockaddr_in {
        sin_family: family.try_into().expect("a family fits"),
        sin_port: address.port().to_be(),
        sin_addr: libc::in_addr {
            s_addr: u32::from(*address.ip()).to_be(),
        },
        sin_zero: [0; 8],
    };
    let length = std::mem::size_of::<libc::sockaddr_in>()
        .try_into()
        .expect("an address is short");
    for family in [libc::AF_UNSPEC, libc::AF_INET] {
        let to = to(family);
        // SAFETY: `to` is live and `length` long, and the socket is open.
        if unsafe { libc::connect(socket.as_raw_fd(), (&raw const to).cast(), length) } < 0 {
            return Err(std::io::Error::last_os_error());
        }
    }
    Ok(())
}

#[test]
fn a_server_answers_but_points_no_socket_elsewhere() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("a listener");
    let elsewhere = TcpListener::bind("127.0.0.1:0").expect("a listener");
    let listening = listener.local_addr().expect("its address");
    let new = elsewhere.local_addr().expect("its address");
    let mut client = TcpStream::connect(listening).expect("it listens");
    let _other = TcpStream::connect(listening).expect("it listens");
    let (mut accepted, _) = listener.accept().expect("the client");
    let (pointed, _) = listener.accept().expect("the other client");
    pointed_at(&pointed, new).expect("without the filter, a socket points anywhere");

    drop_privileges(&[Privilege::Network, Privilege::Connecting]).expect("the kernel has seccomp");

    let refused = pointed_at(&accepted, new).expect_err("the filter refuses it");
    assert_eq!(refused.kind(), ErrorKind::PermissionDenied);
    accepted.write_all(b"answer").expect("it still answers");
    let mut heard = [0; 6];
    client.read_exact(&mut heard).expect("the client hears it");
    assert_eq!(&heard, b"answer");
}

//! See `drops_the_network_and_programs.rs` on one test a file.

use std::net::TcpListener;
use std::process::Command;

use domicile_drop_privileges::{drop_privileges, Privilege};

#[test]
fn a_server_keeps_the_network_and_loses_programs() {
    drop_privileges(&[Privilege::Programs]).expect("the kernel has seccomp");

    assert!(TcpListener::bind("127.0.0.1:0").is_ok());
    assert!(Command::new("true").status().is_err());
}

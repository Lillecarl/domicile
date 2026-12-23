//! See `drops_the_network_and_programs.rs` on one test a file.

use std::net::TcpListener;
use std::process::Command;

use domicile_drop_privileges::{drop_privileges, Privilege};

#[test]
fn a_started_program_has_no_network_either() {
    let reaches = || {
        Command::new("bash")
            .args(["-c", "exec 3<>/dev/udp/127.0.0.1/9"])
            .output()
            .expect("bash runs")
            .status
            .success()
    };
    assert!(reaches());

    drop_privileges(&[Privilege::Network]).expect("the kernel has seccomp");

    assert!(!reaches());
    assert!(TcpListener::bind("127.0.0.1:0").is_err());
}

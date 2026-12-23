//! `domicile-relay` itself, as its host runs it.

use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;
use std::process::{Command, Stdio};

use domicile_relay::{hex, DeskSays, RelaySays};

/// A loopback address no other test process has.
fn own_address() -> String {
    let [_, high, middle, low] = std::process::id().to_be_bytes();
    format!("127.{high}.{middle}.{low}")
}

/// How many system call filters are on process `pid`.
fn filters_on(pid: u32) -> u32 {
    let status = std::fs::read_to_string(format!("/proc/{pid}/status")).expect("it runs");
    status
        .lines()
        .find_map(|line| line.strip_prefix("Seccomp_filters:"))
        .expect("the kernel says how many")
        .trim()
        .parse()
        .expect("a number")
}

#[test]
fn it_answers_a_desk_with_the_filter_on() {
    let address = own_address();
    let desks = format!("{address}:7444");
    let mut relay = Command::new(env!("CARGO_BIN_EXE_domicile-relay"))
        .args(["--zone", "relay.example"])
        .args(["--public", &format!("{address}:7443")])
        .args(["--desks", &desks])
        .stderr(Stdio::piped())
        .spawn()
        .expect("the relay starts");
    let mut said = BufReader::new(relay.stderr.take().expect("stderr is piped")).lines();
    let started = said.next().expect("it says it started").expect("UTF-8");

    let filters = filters_on(relay.id());
    let mut desk = TcpStream::connect(&desks).expect("the relay listens");
    let hello = DeskSays::Hello { key: hex(&[1; 32]) };
    let hello = serde_json::to_string(&hello).expect("a message is JSON");
    writeln!(desk, "{hello}").expect("the relay hears");
    let mut answer = String::new();
    BufReader::new(desk)
        .read_line(&mut answer)
        .expect("the relay answers");
    relay.kill().expect("the relay is stopped");
    relay.wait().expect("the relay ends");

    assert!(started.contains("dialing in"), "{started}");
    // Its own, on top of any this test runs under, such as a container's.
    assert_eq!(filters, filters_on(std::process::id()) + 1);
    assert!(
        matches!(
            serde_json::from_str(&answer),
            Ok(RelaySays::Challenge { .. })
        ),
        "{answer}"
    );
}

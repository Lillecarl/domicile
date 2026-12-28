//! A command whose reader has gone, as `domicile logs | head -1` leaves it,
//! ends quietly.

use std::io::{BufRead as _, BufReader, Read as _, Write as _};
use std::os::fd::OwnedFd;
use std::os::unix::net::{UnixListener, UnixStream};
use std::process::{Command, Stdio};
use std::time::Duration;

#[test]
fn a_command_whose_reader_has_gone_ends_quietly() {
    let (reader, writer) = std::io::pipe().expect("a pipe");
    drop(reader);
    let ended = Command::new(env!("CARGO_BIN_EXE_domicile"))
        .arg("help")
        .stdout(writer)
        .stderr(Stdio::piped())
        .output()
        .expect("domicile starts");
    assert_eq!(String::from_utf8_lossy(&ended.stderr), "");
    assert!(ended.status.success(), "{}", ended.status);
}

#[test]
fn a_subscription_whose_pipe_has_no_reader_ends_on_a_quiet_desktop() {
    let (reader, writer) = std::io::pipe().expect("a pipe");
    subscription_ends_with(reader.into(), writer.into());
}

/// Node gives the programs it starts sockets for their output.
#[test]
fn a_subscription_whose_socket_has_no_reader_ends_on_a_quiet_desktop() {
    let (reader, writer) = UnixStream::pair().expect("a pair of sockets");
    subscription_ends_with(reader.into(), writer.into());
}

/// Checks that `domicile subscribe`, writing to `writer`, prints what the
/// desktop says while `reader` is open, and ends once it closes, with the
/// desktop saying nothing more.
fn subscription_ends_with(reader: OwnedFd, writer: OwnedFd) {
    let scratch = tempfile::tempdir().expect("a scratch directory");
    let socket = scratch.path().join("control.sock");
    let listener = UnixListener::bind(&socket).expect("the desktop binds its socket");
    let subscriber = Command::new(env!("CARGO_BIN_EXE_domicile"))
        .args(["subscribe", "status"])
        .env("DOMICILE_SOCK", &socket)
        .stdout(writer)
        .stderr(Stdio::piped())
        .spawn()
        .expect("domicile starts");
    let (desktop, _) = listener.accept().expect("the command dialed");
    let mut asked = BufReader::new(&desktop);
    asked
        .read_line(&mut String::new())
        .expect("the command asked");
    (&desktop)
        .write_all(b"{\"type\":\"heard\",\"message\":{\"type\":\"theme\",\"theme\":\"dark\"}}\n")
        .expect("the desktop answered");
    let mut output = BufReader::new(std::fs::File::from(reader));
    let mut line = String::new();
    output.read_line(&mut line).expect("the command printed");
    assert_eq!(line, "{\"type\":\"theme\",\"theme\":\"dark\"}\n");

    drop(output);

    // How long a command that never ends is waited for before this fails.
    desktop
        .set_read_timeout(Some(Duration::from_secs(30)))
        .expect("a timeout");
    assert_eq!(
        asked.read(&mut [0]).expect("the command hung up"),
        0,
        "the command said more"
    );
    let ended = subscriber.wait_with_output().expect("domicile ends");
    assert_eq!(String::from_utf8_lossy(&ended.stderr), "");
    assert!(ended.status.success(), "{}", ended.status);
}

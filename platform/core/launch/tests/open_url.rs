//! `domicile-open-url`, which apps run as `BROWSER`, against a stand-in
//! desktop's control socket.

use std::io::{BufRead as _, BufReader, Write as _};
use std::os::unix::net::UnixListener;
use std::process::{Command, Output};

use domicile_control::{to_line, Response};

/// What opening an address says and exits with when the desktop answers
/// `response`.
fn opened(response: &Response) -> Output {
    let directory = tempfile::tempdir().expect("a temp dir");
    let socket = directory.path().join("desktop.sock");
    let desktop = UnixListener::bind(&socket).expect("the socket binds");
    let answer = to_line(response);
    let answering = std::thread::spawn(move || {
        let (mut asked, _) = desktop.accept().expect("the command dials");
        let mut request = String::new();
        BufReader::new(&asked)
            .read_line(&mut request)
            .expect("the command asks");
        asked
            .write_all(answer.as_bytes())
            .expect("the command hears the answer");
    });
    let output = Command::new(env!("CARGO_BIN_EXE_domicile-open-url"))
        .arg("https://example.com")
        .env("DOMICILE_SOCK", &socket)
        .output()
        .expect("the command runs");
    answering.join().expect("the desktop answered");
    output
}

#[test]
fn an_address_the_desktop_refuses_fails_and_says_why() {
    let output = opened(&Response::Refused {
        why: "the shell has no window".into(),
    });

    assert_eq!(
        String::from_utf8_lossy(&output.stderr),
        "domicile-open-url: the shell has no window\n"
    );
    assert_eq!(output.status.code(), Some(1));
}

#[test]
fn an_address_the_desktop_opens_says_nothing() {
    let output = opened(&Response::Opened);

    assert!(output.stderr.is_empty(), "{output:?}");
    assert!(output.status.success());
}

//! The compositor's limit on open files, which every client's connection,
//! buffers and shared memory count against.

mod running;

use std::os::unix::net::UnixStream;

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use domicile_protocol::{ChromeMessage, HostMessage, SystemEvent, SystemRequest};

use crate::running::Compositor;

const ONE_DISPLAY: &str = r#"
{ "output": { "displays": [{ "name": "left", "size": [1920, 1080] }] } }
"#;

/// The soft limit the compositor starts with: enough to start on, fewer than
/// the connections below.
const STARTED_WITH: libc::rlim_t = 256;

/// At its limit, accepting the next client would fail, which ends the event
/// loop and the desktop with it.
#[test]
fn the_desktop_serves_more_files_than_the_limit_it_was_started_with() {
    let compositor = Compositor::started_with_open_files(ONE_DISPLAY, STARTED_WITH);
    let _held: Vec<UnixStream> = (0..STARTED_WITH + 16)
        .map(|_| {
            UnixStream::connect(compositor.wayland_socket())
                .expect("the compositor takes a connection")
        })
        .collect();

    let mut client = compositor.client("one more");

    assert!(
        client.wait_for_trace("keymap(", 1),
        "the client is served:\n{}\n{}",
        client.trace(),
        compositor.complaint()
    );
}

/// A program that uses `select` breaks on a file past 1024, so what the
/// desktop starts gets the limit the desktop was started with.
#[test]
fn what_the_desktop_starts_keeps_the_limit_the_desktop_was_started_with() {
    let compositor = Compositor::started_with_open_files(ONE_DISPLAY, STARTED_WITH);
    let mut chrome = compositor.chrome();
    let limit = compositor.scratch_file("limit");

    chrome
        .say(&ChromeMessage::Spawn {
            command: vec![
                "sh".into(),
                "-c".into(),
                // By rename, since `await_file` can read a plain redirect
                // while it is still empty.
                format!("ulimit -Sn > {0}.new && mv {0}.new {0}", limit.display()),
            ],
            from: None,
        })
        .expect("the chrome socket takes a spawn");
    assert_eq!(
        compositor.await_file(&limit).trim(),
        STARTED_WITH.to_string(),
        "a client"
    );

    chrome
        .say(&ChromeMessage::SystemRequest {
            id: 1,
            request: SystemRequest::Spawn {
                argv: ["sh", "-c", "ulimit -Sn"].map(String::from).into(),
                cwd: None,
                env: Default::default(),
                stdin: false,
                terminal: None,
            },
        })
        .expect("the chrome socket takes a system call");
    let heard = chrome
        .wait_for(|message| {
            matches!(
                message,
                HostMessage::SystemEvent {
                    id: 1,
                    event: SystemEvent::Output { .. },
                }
            )
        })
        .expect("the process writes its limit");
    let HostMessage::SystemEvent {
        event: SystemEvent::Output { data, .. },
        ..
    } = heard
    else {
        unreachable!("the wait matched on this variant")
    };
    assert_eq!(
        STANDARD.decode(data).expect("base64"),
        format!("{STARTED_WITH}\n").into_bytes(),
        "a page's process"
    );
}

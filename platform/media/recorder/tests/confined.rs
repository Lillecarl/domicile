//! The recorder records without the network or starting programs.

use std::os::unix::net::{UnixListener, UnixStream};
use std::process::{Child, Command, Stdio};
use std::time::Duration;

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

/// The connection `recorder` makes to `pipewire`. Fails if it ends first, as
/// it does without GStreamer's PipeWire plugin.
fn connection(recorder: &mut Child, pipewire: &UnixListener) -> UnixStream {
    pipewire.set_nonblocking(true).expect("it can be polled");
    loop {
        if let Ok((connection, _)) = pipewire.accept() {
            return connection;
        }
        let ended = recorder.try_wait().expect("the recorder is ours");
        assert_eq!(ended, None, "the recorder ended before it connected");
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// A PipeWire that never answers holds the recorder where it starts to
/// record.
#[test]
fn the_filter_is_on_before_it_connects_to_pipewire() {
    let dir = tempfile::tempdir().expect("a temporary directory");
    let socket = dir.path().join("pipewire");
    let pipewire = UnixListener::bind(&socket).expect("the socket is bound");
    let mut recorder = Command::new(env!("CARGO_BIN_EXE_domicile-recorder"))
        .args(["--video", "1"])
        .arg(dir.path().join("recording.webm"))
        .env("PIPEWIRE_REMOTE", &socket)
        .stdin(Stdio::piped())
        .spawn()
        .expect("the recorder starts");

    let _connection = connection(&mut recorder, &pipewire);
    let filters = filters_on(recorder.id());
    recorder.kill().expect("the recorder is stopped");
    recorder.wait().expect("the recorder ends");

    // Its own, on top of any this test runs under, such as a container's.
    assert_eq!(filters, filters_on(std::process::id()) + 1);
}

//! `domicile inhibit-idle`'s command ends when `domicile` does. Alone in its
//! file because it forks, which is safe only while no other test runs.

use std::os::fd::{FromRawFd as _, OwnedFd};
use std::time::Duration;

use domicile_launch::idle_inhibit::held_command;

/// How long the command may outlive its `domicile`.
const ENDS_WITHIN: Duration = Duration::from_secs(10);

#[test]
fn the_command_ends_when_inhibit_idle_is_killed() {
    let directory = tempfile::tempdir().unwrap();
    let pid_file = directory.path().join("pid");
    let script = format!(
        "echo $$ > {}.new && mv {0}.new {0} && exec sleep 60",
        pid_file.display()
    );
    // SAFETY: no other test runs in this binary, and the child only spawns,
    // waits for a file and exits, as `domicile` killed with the command
    // running.
    let inhibitor = unsafe { libc::fork() };
    assert!(inhibitor >= 0, "fork: {}", std::io::Error::last_os_error());
    if inhibitor == 0 {
        let spawned = held_command(&["sh".to_string(), "-c".to_string(), script]).spawn();
        while spawned.is_ok() && !pid_file.exists() {
            std::thread::sleep(Duration::from_millis(10));
        }
        // SAFETY: ends the forked child without running the test's teardown.
        unsafe { libc::_exit(i32::from(spawned.is_err())) };
    }
    let mut status = 0;
    // SAFETY: `inhibitor` is this process's child.
    assert_eq!(
        unsafe { libc::waitpid(inhibitor, &mut status, 0) },
        inhibitor
    );
    assert_eq!(status, 0, "the command started");
    let command: libc::pid_t = std::fs::read_to_string(&pid_file)
        .unwrap()
        .trim()
        .parse()
        .unwrap();
    // SAFETY: `pidfd_open` takes a pid and flags, and returns a new fd or -1.
    let fd = unsafe { libc::syscall(libc::SYS_pidfd_open, command, 0) };
    if fd < 0 {
        // Gone already.
        assert_eq!(
            std::io::Error::last_os_error().raw_os_error(),
            Some(libc::ESRCH)
        );
        return;
    }
    // SAFETY: the kernel just opened `fd`.
    let fd = unsafe { OwnedFd::from_raw_fd(fd as i32) };
    let mut polled = libc::pollfd {
        fd: std::os::fd::AsRawFd::as_raw_fd(&fd),
        events: libc::POLLIN,
        revents: 0,
    };
    // SAFETY: one live pollfd.
    let ready = unsafe { libc::poll(&mut polled, 1, ENDS_WITHIN.as_millis() as i32) };
    if ready == 0 {
        // SAFETY: stops what the failed test left running.
        unsafe { libc::kill(command, libc::SIGKILL) };
    }
    assert_eq!(ready, 1, "the command outlived inhibit-idle");
}

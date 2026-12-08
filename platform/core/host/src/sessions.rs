//! Starting a process in its own session, away from the compositor's
//! terminal.
//!
//! The compositor runs in a background process group on the tty it was
//! started from. A child left in that group and session shares the tty as its
//! controlling terminal. When it reads the tty or changes its modes, as `git`
//! does to prompt for a password, the kernel sends `SIGTTIN` or `SIGTTOU` to
//! the whole group, and the compositor stops with it: the desktop freezes.
//!
//! A new session has no controlling terminal, so opening `/dev/tty` fails
//! with `ENXIO` and the program says why instead of waiting on a prompt no
//! one sees.

use std::io;
use std::os::unix::process::CommandExt;
use std::process::Command;

/// Makes `command`'s process lead a new session, with no controlling
/// terminal. It also leads its own process group, so a signal sent to the
/// group reaches what it started.
///
/// Fails the spawn if `setsid` does, which happens only when the child
/// already leads a group, as after `process_group(0)`.
pub fn in_its_own_session(command: &mut Command) -> &mut Command {
    // SAFETY: `setsid` and `errno` are async-signal-safe, and nothing here
    // allocates.
    unsafe {
        command.pre_exec(|| match libc::setsid() {
            -1 => Err(io::Error::last_os_error()),
            _ => Ok(()),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The session id and pid `sh` reports for itself, from
    /// `/proc/<pid>/stat`, run through `command`.
    fn session_and_pid(command: &mut Command) -> (String, String) {
        let out = command
            .arg("-c")
            .arg("cut -d' ' -f6,1 /proc/$$/stat")
            .output()
            .expect("sh runs");
        assert!(out.status.success(), "{out:?}");
        let text = String::from_utf8(out.stdout).expect("UTF-8");
        let (pid, session) = text.trim().split_once(' ').expect("two fields");
        (session.into(), pid.into())
    }

    #[test]
    fn the_process_leads_its_own_session() {
        let (session, pid) = session_and_pid(in_its_own_session(&mut Command::new("sh")));
        assert_eq!(session, pid);
    }

    #[test]
    fn without_it_the_process_shares_its_parents_session() {
        let (session, pid) = session_and_pid(&mut Command::new("sh"));
        assert_ne!(session, pid);
        // SAFETY: no preconditions.
        assert_eq!(session, unsafe { libc::getsid(0) }.to_string());
    }
}

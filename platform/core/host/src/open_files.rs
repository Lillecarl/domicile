//! The process's limit on open files: raised for the compositor, and put back
//! for what it starts.
//!
//! Every client's connection, shared memory and buffers are files the
//! compositor keeps open, and the soft limit a login starts with is often 1024.
//! At the limit the compositor can accept no client.

use std::io;
use std::os::unix::process::CommandExt;
use std::process::Command;
use std::sync::OnceLock;

/// The limit the process started with, once [`raise`] raised it.
static STARTED_WITH: OnceLock<libc::rlimit> = OnceLock::new();

/// Raises the soft limit to the hard one. Called once, at startup.
pub fn raise() -> io::Result<()> {
    let mut started_with = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    // SAFETY: `getrlimit` writes only to the struct it is given.
    if unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &mut started_with) } != 0 {
        return Err(io::Error::last_os_error());
    }
    set(&libc::rlimit {
        rlim_cur: started_with.rlim_max,
        ..started_with
    })?;
    STARTED_WITH
        .set(started_with)
        .expect("the limit is raised once");
    Ok(())
}

/// Makes `command`'s process start with the limit this one started with. A
/// program that uses `select` breaks on a file past 1024.
pub fn as_started_with(command: &mut Command) -> &mut Command {
    match STARTED_WITH.get().copied() {
        // SAFETY: `setrlimit` is only a system call, and nothing here
        // allocates.
        Some(limit) => unsafe { command.pre_exec(move || set(&limit)) },
        None => command,
    }
}

fn set(limit: &libc::rlimit) -> io::Result<()> {
    // SAFETY: `setrlimit` only reads the struct.
    match unsafe { libc::setrlimit(libc::RLIMIT_NOFILE, limit) } {
        0 => Ok(()),
        _ => Err(io::Error::last_os_error()),
    }
}

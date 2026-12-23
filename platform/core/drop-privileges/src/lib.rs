//! Lets a running program drop privileges it doesn't need, for good, so a bug
//! in it can't use them.
//!
//! [`drop_privileges`] installs a system call filter (seccomp) on every thread
//! of the process. Each refused call fails with `EPERM`. A program started
//! afterwards inherits the filter, so a process that starts the user's programs
//! can't use this.
//!
//! What it doesn't limit:
//!
//! - Files and Unix sockets, which are enough to have something else start a
//!   program: the session bus, or a file that runs at the next sign-in.
//! - `/proc/<pid>/mem` of the user's other processes, which a filter can't tell
//!   from another file. The kernel allows it wherever it would allow `ptrace`:
//!   with Yama's `ptrace_scope` at 1, for the program's descendants and those
//!   that name it as their tracer.
//! - Internet sockets the program already has open. Dropping
//!   [`Privilege::Connecting`] keeps it from pointing a connected one at a new
//!   address, but a UDP socket still sends anywhere.

mod filter;

use std::io;

pub use filter::Privilege;

/// Why the filter isn't on. The program still has its privileges, so it should
/// stop.
#[derive(Debug, thiserror::Error)]
pub enum DropPrivilegesError {
    #[error("could not rule out new privileges: {0}")]
    NewPrivileges(io::Error),
    #[error("could not install the system call filter: {0}")]
    Install(io::Error),
    #[error("thread {0} could not take the system call filter")]
    Thread(libc::c_long),
}

/// Takes `privileges` from this process, in every thread it has and will have.
///
/// Call it once the program has loaded what it needs: a graphics driver or a
/// GStreamer registry may start a helper as it loads.
pub fn drop_privileges(privileges: &[Privilege]) -> Result<(), DropPrivilegesError> {
    let filter = filter::filter(privileges);
    let program = libc::sock_fprog {
        len: filter
            .len()
            .try_into()
            .expect("a filter has a few dozen instructions"),
        filter: filter.as_ptr().cast_mut(),
    };
    // The kernel takes a filter only from a process that can't gain privileges
    // by running a setuid program.
    // SAFETY: this option reads no pointer.
    if unsafe { libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) } != 0 {
        return Err(DropPrivilegesError::NewPrivileges(
            io::Error::last_os_error(),
        ));
    }
    // SAFETY: `program` points at `filter`, which outlives the call, and the
    // kernel copies it.
    let installed = unsafe {
        libc::syscall(
            libc::SYS_seccomp,
            libc::SECCOMP_SET_MODE_FILTER,
            libc::SECCOMP_FILTER_FLAG_TSYNC,
            &raw const program,
        )
    };
    match installed {
        0 => Ok(()),
        -1 => Err(DropPrivilegesError::Install(io::Error::last_os_error())),
        thread => Err(DropPrivilegesError::Thread(thread)),
    }
}

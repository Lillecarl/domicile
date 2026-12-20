//! Pseudo-terminals for a [`crate::system`] spawn with a terminal.
//!
//! The program gets the terminal's far end as its stdin, stdout, stderr and
//! controlling terminal; the compositor keeps the near end, reads what the
//! program writes from it, writes what the page types to it, and sets its
//! size.

use std::fs::File;
use std::io::{self, Read};
use std::os::fd::{AsFd, AsRawFd, BorrowedFd, FromRawFd, OwnedFd};
use std::os::unix::process::CommandExt;
use std::process::Command;

use domicile_protocol::TerminalSize;

/// A new terminal of `size`: its near end, then its far end. Both close on
/// exec, so no other spawn inherits them.
pub fn open(size: TerminalSize) -> io::Result<(OwnedFd, OwnedFd)> {
    // SAFETY: each call takes plain flags or a descriptor this function owns;
    // `name` outlives `ptsname_r`, which writes at most its length.
    unsafe {
        let near = libc::posix_openpt(libc::O_RDWR | libc::O_NOCTTY | libc::O_CLOEXEC);
        if near == -1 {
            return Err(io::Error::last_os_error());
        }
        let near = OwnedFd::from_raw_fd(near);
        if libc::grantpt(near.as_raw_fd()) == -1 || libc::unlockpt(near.as_raw_fd()) == -1 {
            return Err(io::Error::last_os_error());
        }
        let mut name = [0 as libc::c_char; 64];
        match libc::ptsname_r(near.as_raw_fd(), name.as_mut_ptr(), name.len()) {
            0 => {}
            err => return Err(io::Error::from_raw_os_error(err)),
        }
        let far = libc::open(
            name.as_ptr(),
            libc::O_RDWR | libc::O_NOCTTY | libc::O_CLOEXEC,
        );
        if far == -1 {
            return Err(io::Error::last_os_error());
        }
        let far = OwnedFd::from_raw_fd(far);
        resize(near.as_fd(), size)?;
        Ok((near, far))
    }
}

/// Set the size of the terminal whose near end is `near`. The kernel sends
/// `SIGWINCH` to its foreground process group.
pub fn resize(near: BorrowedFd<'_>, size: TerminalSize) -> io::Result<()> {
    let size = libc::winsize {
        ws_row: size.rows,
        ws_col: size.cols,
        ws_xpixel: 0,
        ws_ypixel: 0,
    };
    // SAFETY: `TIOCSWINSZ` reads one `winsize`, which `size` is.
    match unsafe { libc::ioctl(near.as_raw_fd(), libc::TIOCSWINSZ, &size) } {
        -1 => Err(io::Error::last_os_error()),
        _ => Ok(()),
    }
}

/// Make the terminal on `command`'s stdin its controlling terminal.
///
/// Register it after [`crate::sessions::in_its_own_session`]: only a session
/// leader with no controlling terminal may take one. Without it, a shell runs
/// without job control and Ctrl+C reaches nothing.
pub fn controlling(command: &mut Command) -> &mut Command {
    // SAFETY: `ioctl` and `errno` are async-signal-safe, and nothing here
    // allocates. Stdin is already the terminal when pre-exec hooks run.
    unsafe {
        command.pre_exec(|| match libc::ioctl(0, libc::TIOCSCTTY, 0) {
            -1 => Err(io::Error::last_os_error()),
            _ => Ok(()),
        })
    }
}

/// A flag one thread raises and another polls alongside a terminal.
pub struct Ended(OwnedFd);

impl Ended {
    pub fn new() -> io::Result<Self> {
        // SAFETY: plain flags; the descriptor is owned from here.
        match unsafe { libc::eventfd(0, libc::EFD_CLOEXEC) } {
            -1 => Err(io::Error::last_os_error()),
            fd => Ok(Self(unsafe { OwnedFd::from_raw_fd(fd) })),
        }
    }

    pub fn try_clone(&self) -> io::Result<Self> {
        self.0.try_clone().map(Self)
    }

    pub fn raise(&self) {
        let one: u64 = 1;
        // SAFETY: an eventfd takes one 8-byte count. It fails only when the
        // count would overflow, which a second raise cannot reach.
        unsafe { libc::write(self.0.as_raw_fd(), (&raw const one).cast(), 8) };
    }
}

/// Hand `each` what the program writes to the terminal behind `near`, until
/// the terminal hangs up or `ended` is raised; then hand it what is left.
///
/// `ended` matters because a program the process left running in the
/// background, such as `sleep 60 &`, holds the far end open after the process
/// exits, and the terminal hangs up only when that one exits too.
pub fn read_until(near: File, ended: &Ended, mut each: impl FnMut(&[u8])) {
    let mut buffer = vec![0; 64 * 1024];
    let mut near = near;
    loop {
        let mut fds = [
            libc::pollfd {
                fd: near.as_raw_fd(),
                events: libc::POLLIN,
                revents: 0,
            },
            libc::pollfd {
                fd: ended.0.as_raw_fd(),
                events: libc::POLLIN,
                revents: 0,
            },
        ];
        // SAFETY: `fds` holds two valid `pollfd`s.
        if unsafe { libc::poll(fds.as_mut_ptr(), 2, -1) } == -1 {
            match io::Error::last_os_error().kind() {
                io::ErrorKind::Interrupted => continue,
                _ => return,
            }
        }
        if fds[1].revents != 0 {
            break;
        }
        // A read error is the hang-up: EIO once no process holds the far end.
        match near.read(&mut buffer) {
            Ok(0) | Err(_) => return,
            Ok(read) => each(&buffer[..read]),
        }
    }
    // SAFETY: plain flags on a descriptor `near` owns. Nothing writes to the
    // terminal once its process has exited.
    unsafe {
        let flags = libc::fcntl(near.as_raw_fd(), libc::F_GETFL);
        libc::fcntl(near.as_raw_fd(), libc::F_SETFL, flags | libc::O_NONBLOCK);
    }
    while let Ok(read @ 1..) = near.read(&mut buffer) {
        each(&buffer[..read]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sessions;
    use std::process::Stdio;

    const SIZE: TerminalSize = TerminalSize { cols: 91, rows: 17 };

    /// Run `script` under `sh` on a new terminal and collect what it writes.
    fn on_a_terminal(script: &str, between: impl FnOnce(BorrowedFd<'_>)) -> String {
        let (near, far) = open(SIZE).expect("a terminal opens");
        let mut command = Command::new("sh");
        command
            .args(["-c", script])
            .stdin(Stdio::from(far.try_clone().unwrap()))
            .stdout(Stdio::from(far.try_clone().unwrap()))
            .stderr(Stdio::from(far));
        sessions::in_its_own_session(&mut command);
        controlling(&mut command);
        let mut child = command.spawn().expect("sh starts");
        drop(command);
        between(near.as_fd());
        let ended = Ended::new().unwrap();
        let raiser = ended.try_clone().unwrap();
        let waiter = std::thread::spawn(move || {
            child.wait().unwrap();
            raiser.raise();
        });
        let mut out = Vec::new();
        read_until(File::from(near), &ended, |bytes| {
            out.extend_from_slice(bytes)
        });
        waiter.join().unwrap();
        String::from_utf8(out).expect("UTF-8")
    }

    #[test]
    fn the_program_sees_the_size_it_was_opened_at() {
        assert_eq!(on_a_terminal("stty size", |_| {}).trim(), "17 91");
    }

    #[test]
    fn the_terminal_is_the_controlling_terminal() {
        // Opening /dev/tty fails with ENXIO without a controlling terminal.
        let out = on_a_terminal(
            "test -t 0 && test -t 1 && test -t 2 && exec 3</dev/tty && echo yes",
            |_| {},
        );
        assert_eq!(out.trim(), "yes");
    }

    #[test]
    fn a_resize_reaches_the_program() {
        let out = on_a_terminal("read _; stty size", |near| {
            resize(
                near,
                TerminalSize {
                    cols: 120,
                    rows: 40,
                },
            )
            .unwrap();
            // SAFETY: writes one line to a descriptor `near` borrows.
            unsafe { libc::write(near.as_raw_fd(), b"go\n".as_ptr().cast(), 3) };
        });
        assert_eq!(out.lines().last().unwrap().trim(), "40 120");
    }

    #[test]
    fn a_program_left_in_the_background_does_not_hold_the_end() {
        let started = std::time::Instant::now();
        // Ignoring SIGHUP keeps it alive past the session leader's exit.
        let out = on_a_terminal("(trap '' HUP; exec sleep 30) & echo done", |_| {});
        assert_eq!(out.trim(), "done");
        assert!(started.elapsed() < std::time::Duration::from_secs(10));
    }
}

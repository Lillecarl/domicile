//! The launcher keeps whether the desk is locked, so a compositor that takes
//! over after a crash starts locked too. See `docs/LOCK.md`.
//!
//! The launcher holds one end of a socket pair and the compositor's stdin is
//! the other. No path names it and no process either starts inherits it, so
//! changing what is kept takes the access to alter the compositor itself. The
//! first byte says how the desk starts; the compositor then says each change.
//!
//! Anything but a clear "open" counts as locked.

use std::fs::File;
use std::io::{ErrorKind, Read, Write};
use std::os::fd::{AsRawFd, OwnedFd};
use std::os::unix::net::UnixStream;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

const OPEN: u8 = b'o';
const LOCKED: u8 = b'l';

/// How long to wait for the end of what the last compositor said, or for how
/// the desk starts. Both are there already unless something is wrong.
const SAID_WITHIN: Duration = Duration::from_secs(2);

/// The launcher's side, kept for the whole run.
pub struct KeptLock {
    /// How the desk was before `listening`.
    locked: bool,
    /// Reads what the running compositor says, up to its end, and returns how
    /// it left the desk.
    listening: Option<JoinHandle<bool>>,
}

impl KeptLock {
    /// For a run that starts: nobody has locked it yet.
    pub fn open() -> KeptLock {
        KeptLock {
            locked: false,
            listening: None,
        }
    }

    /// Whether the last compositor left the desk locked. Call it once that
    /// compositor is gone; one that still holds its end counts as locked.
    pub fn locked(&mut self) -> bool {
        if let Some(listening) = self.listening.take() {
            let asked = Instant::now();
            while !listening.is_finished() && asked.elapsed() < SAID_WITHIN {
                std::thread::sleep(Duration::from_millis(1));
            }
            self.locked = !listening.is_finished() || listening.join().unwrap_or(true);
        }
        self.locked
    }

    /// The stdin of the next compositor, which reads how the desk starts from
    /// it.
    pub fn lend(&mut self) -> std::io::Result<OwnedFd> {
        let locked = self.locked();
        let (mut ours, theirs) = UnixStream::pair()?;
        ours.write_all(&[said(locked)])?;
        self.listening = Some(
            std::thread::Builder::new()
                .name("kept lock".into())
                .spawn(move || heard_to_the_end(ours, locked))?,
        );
        Ok(theirs.into())
    }
}

/// How the desk was left by a compositor that started it `locked`.
fn heard_to_the_end(mut ours: UnixStream, mut locked: bool) -> bool {
    let mut byte = [0];
    loop {
        match ours.read(&mut byte) {
            Ok(0) => return locked,
            Ok(_) => locked = byte[0] != OPEN,
            Err(why) if why.kind() == ErrorKind::Interrupted => {}
            // What a compositor that died with an unread byte leaves: it
            // never read how the desk starts, so it changed nothing.
            Err(why) if why.kind() == ErrorKind::ConnectionReset => return locked,
            Err(_) => return true,
        }
    }
}

fn said(locked: bool) -> u8 {
    match locked {
        true => LOCKED,
        false => OPEN,
    }
}

/// The compositor's side: tells the launcher each change.
#[derive(Debug)]
pub struct LockKeeper(UnixStream);

/// How the launcher says the desk starts.
#[derive(Debug)]
pub enum Starts {
    Open,
    Locked,
    /// The launcher could not be heard, so the desk starts locked.
    Unknown(std::io::Error),
}

impl Starts {
    pub fn locked(&self) -> bool {
        !matches!(self, Starts::Open)
    }
}

impl LockKeeper {
    /// Takes the launcher's socket off stdin, which becomes `/dev/null` so no
    /// child gets it, and returns how the desk starts.
    ///
    /// Call it before starting any process.
    pub fn on_stdin() -> std::io::Result<(LockKeeper, Starts)> {
        use std::os::fd::AsFd;
        let ours = std::io::stdin().as_fd().try_clone_to_owned()?;
        let null = File::open("/dev/null")?;
        // SAFETY: both are open descriptors, and nothing reads stdin.
        if unsafe { libc::dup2(null.as_raw_fd(), libc::STDIN_FILENO) } < 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(LockKeeper::over(UnixStream::from(ours)))
    }

    /// The same, over `socket`.
    pub fn over(mut socket: UnixStream) -> (LockKeeper, Starts) {
        let mut byte = [0];
        let heard = socket
            .set_read_timeout(Some(SAID_WITHIN))
            .and_then(|()| socket.read_exact(&mut byte));
        let starts = match heard {
            Ok(()) if byte[0] == OPEN => Starts::Open,
            Ok(()) => Starts::Locked,
            Err(why) => Starts::Unknown(why),
        };
        (LockKeeper(socket), starts)
    }

    /// Tells the launcher the desk is `locked`, or open.
    pub fn tell(&mut self, locked: bool) -> std::io::Result<()> {
        self.0.write_all(&[said(locked)])
    }
}

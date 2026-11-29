//! The client of a running desktop's control socket.
//!
//! The path is `$XDG_RUNTIME_DIR/domicile-ipc.<pid>.sock`, exported to child
//! processes as [`VARIABLE`]. As with sway's `SWAYSOCK`, a per-instance name
//! lets several desktops run in one session. The desktop serves it in
//! `domicile_launch::control_socket`.

use std::io::{BufRead as _, BufReader, Write as _};
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::wire::{parse_response, to_line, Request, Response};

/// How long either end waits for the other.
///
/// A silent client holds a thread of the desktop's until this elapses. Neither
/// side does real work, so a timeout means a stopped process.
pub const PATIENCE: Duration = Duration::from_secs(5);

/// The environment variable holding the control socket path, like
/// `SWAYSOCK`.
pub const VARIABLE: &str = "DOMICILE_SOCK";

/// The control socket path for the desktop supervised by `pid`.
///
/// Keyed on the pid because the socket is bound before the compositor exists,
/// so there is no Wayland display name yet. Without a runtime directory it
/// uses the temp directory, as the run directory does.
pub fn address(runtime_dir: Option<&str>, pid: u32) -> PathBuf {
    let base = runtime_dir.map_or_else(std::env::temp_dir, PathBuf::from);
    base.join(format!("domicile-ipc.{pid}.sock"))
}

/// [`VARIABLE`] is not set.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error(
    "{VARIABLE} is not set, so there is no desktop here to ask. A desktop \
     puts it in the environment of everything it starts — run this from a \
     terminal inside the desktop you mean, or set {VARIABLE} to its socket."
)]
pub struct NotInADesktop;

/// The control socket path from [`VARIABLE`].
///
/// There is no search fallback: a session can run several desktops, and
/// guessing could send a command to the wrong one. `swaymsg` requires
/// `SWAYSOCK` for the same reason.
pub fn advertised(said: Option<&str>) -> Result<PathBuf, NotInADesktop> {
    said.map(PathBuf::from).ok_or(NotInADesktop)
}

/// Why a request to a desktop failed.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum AskError {
    #[error(
        "no desktop is running here — nothing is answering at {path}. A \
         desktop that was killed outright leaves its socket behind and leaves \
         {VARIABLE} pointing at it, so this is also what the terminals that \
         outlived one see."
    )]
    NoDesktop { path: String },

    #[error(
        "the desktop answering at {path} took the command and did not answer. \
         It is running and it is not serving its control socket."
    )]
    NoAnswer { path: String },

    #[error("the desktop at {path} answered something that is not a response: {said}")]
    Unreadable { path: String, said: String },

    #[error("could not reach the desktop at {path}: {kind:?}")]
    Failed {
        path: String,
        kind: std::io::ErrorKind,
    },
}

/// Sends one request to the desktop at `path` and reads its response.
///
/// With no `patience`, waits until the desktop answers or hangs up.
pub fn ask(
    path: &Path,
    request: &Request,
    patience: Option<Duration>,
) -> Result<Response, AskError> {
    exchanged(path, request, patience, true).map(|(response, _)| response)
}

/// [`ask`], keeping the connection open after the response, as a
/// [`Request::VirtualMonitor`] needs. Closing it ends what it holds.
pub fn hold(
    path: &Path,
    request: &Request,
    patience: Option<Duration>,
) -> Result<(Response, UnixStream), AskError> {
    exchanged(path, request, patience, false)
}

/// Sends `request`, as for a [`Request::Subscribe`], and hands `heard` each
/// response until it returns false or the desktop hangs up. Waits as long as
/// the desktop says nothing.
pub fn listen(
    path: &Path,
    request: &Request,
    mut heard: impl FnMut(Response) -> bool,
) -> Result<(), AskError> {
    let mut stream = connected(path)?;
    stream
        .write_all(to_line(request).as_bytes())
        .map_err(|why| unreachable_desktop(path, &why))?;
    for line in BufReader::new(&stream).lines() {
        let line = line.map_err(|why| unreachable_desktop(path, &why))?;
        let response = parse_response(line.trim()).map_err(|_| AskError::Unreadable {
            path: path.display().to_string(),
            said: line.clone(),
        })?;
        if !heard(response) {
            break;
        }
    }
    Ok(())
}

/// A connection to the desktop at `path`.
fn connected(path: &Path) -> Result<UnixStream, AskError> {
    UnixStream::connect(path).map_err(|why| match why.kind() {
        // A missing socket, or a stale one left by a dead desktop.
        std::io::ErrorKind::NotFound | std::io::ErrorKind::ConnectionRefused => {
            AskError::NoDesktop {
                path: path.display().to_string(),
            }
        }
        kind => AskError::Failed {
            kind,
            path: path.display().to_string(),
        },
    })
}

/// Sends `request` and reads the response. `finished` half-closes the
/// connection after the request, so the desktop sees its end.
fn exchanged(
    path: &Path,
    request: &Request,
    patience: Option<Duration>,
    finished: bool,
) -> Result<(Response, UnixStream), AskError> {
    let mut stream = connected(path)?;
    stream
        .set_read_timeout(patience)
        .map_err(|why| unreachable_desktop(path, &why))?;
    stream
        .set_write_timeout(patience)
        .map_err(|why| unreachable_desktop(path, &why))?;
    stream
        .write_all(to_line(request).as_bytes())
        .map_err(|why| unreachable_desktop(path, &why))?;
    if finished {
        stream
            .shutdown(std::net::Shutdown::Write)
            .map_err(|why| unreachable_desktop(path, &why))?;
    }
    // Nothing follows the response but a hang-up, so the reader buffers
    // nothing the caller misses.
    let mut said = String::new();
    BufReader::new(&stream)
        .read_line(&mut said)
        .map_err(|why| unreachable_desktop(path, &why))?;
    match said.trim() {
        // The desktop closed without replying.
        "" => Err(AskError::NoAnswer {
            path: path.display().to_string(),
        }),
        line => parse_response(line)
            .map(|response| (response, stream))
            .map_err(|_| AskError::Unreadable {
                path: path.display().to_string(),
                said: line.to_string(),
            }),
    }
}

/// Classifies an I/O error talking to a connected desktop.
///
/// A desktop that accepted but does not answer is reported separately: its
/// serving thread has stopped. That shows up as `WouldBlock` or `TimedOut`
/// (by platform) or `ConnectionReset` or `BrokenPipe` (by timing). [`ask`]
/// handles an empty read.
fn unreachable_desktop(path: &Path, why: &std::io::Error) -> AskError {
    match why.kind() {
        std::io::ErrorKind::WouldBlock
        | std::io::ErrorKind::TimedOut
        | std::io::ErrorKind::BrokenPipe
        | std::io::ErrorKind::ConnectionReset => AskError::NoAnswer {
            path: path.display().to_string(),
        },
        kind => AskError::Failed {
            kind,
            path: path.display().to_string(),
        },
    }
}

//! The client of a running desktop's control socket.
//!
//! The path is `$XDG_RUNTIME_DIR/domicile-ipc.<pid>.sock`, exported to child
//! processes as [`VARIABLE`]. As with sway's `SWAYSOCK`, a per-instance name
//! lets several desktops run in one session. Without the variable, a client
//! uses the one desktop answering in the runtime directory, its user's own
//! when it has none ([`advertised`]).
//! The desktop serves it in `domicile_launch::control_socket`.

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

/// Why no desktop's socket was found.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum NotInADesktop {
    #[error(
        "{VARIABLE} is not set and no desktop is running in this session, so \
         there is no desktop here to ask. Start one, or set {VARIABLE} to its \
         socket."
    )]
    Nowhere,

    #[error(
        "{VARIABLE} is not set and several desktops are running in this \
         session: {}. Run this from a terminal inside the desktop you mean, or \
         set {VARIABLE} to its socket.",
        sockets.join(", ")
    )]
    Several { sockets: Vec<String> },

    #[error("{VARIABLE} is not set and the runtime directory {dir} could not be read: {kind:?}")]
    Unreadable {
        dir: String,
        kind: std::io::ErrorKind,
    },
}

/// How long a desktop found in the runtime directory has to answer before it
/// counts as busy.
const FOUND_WITHIN: Duration = Duration::from_millis(500);

/// The socket this process's environment advertises in [`VARIABLE`], read
/// by its name so the security gate sees it.
pub fn advertised_in_env() -> Option<std::ffi::OsString> {
    std::env::var_os("DOMICILE_SOCK")
}

/// The control socket of the desktop this process is in: [`advertised`] with
/// its [`VARIABLE`] and `XDG_RUNTIME_DIR`.
pub fn this_desktop() -> Result<PathBuf, NotInADesktop> {
    advertised(
        std::env::var("DOMICILE_SOCK").ok().as_deref(),
        std::env::var("XDG_RUNTIME_DIR").ok().as_deref(),
    )
}

/// The control socket path from [`VARIABLE`], or else the one desktop
/// running in `runtime_dir`, the caller's `XDG_RUNTIME_DIR`, or its
/// user's own runtime directory when it has none.
///
/// The search lets a program started outside the desktop's environment, such
/// as an agent's app's `domicile mcp`, reach it. It never picks among several
/// desktops: that could send a command to the wrong one.
pub fn advertised(said: Option<&str>, runtime_dir: Option<&str>) -> Result<PathBuf, NotInADesktop> {
    if let Some(said) = said {
        return Ok(PathBuf::from(said));
    }
    let mut running = running_desktops(runtime_dir)?;
    match running.len() {
        0 => Err(NotInADesktop::Nowhere),
        1 => Ok(running.remove(0)),
        _ => Err(NotInADesktop::Several {
            sockets: running
                .iter()
                .map(|path| path.display().to_string())
                .collect(),
        }),
    }
}

/// The control sockets of the desktops running in `runtime_dir`, or its
/// user's own runtime directory when it is `None`, sorted.
/// A socket a dead desktop left behind is not among them. A desktop too busy
/// to answer is: leaving it out would say that none runs, or pick another.
pub fn running_desktops(runtime_dir: Option<&str>) -> Result<Vec<PathBuf>, NotInADesktop> {
    let base = searched(runtime_dir, Path::new(USERS_RUNTIME_DIRS), user());
    let unreadable = |why: std::io::Error| NotInADesktop::Unreadable {
        dir: base.display().to_string(),
        kind: why.kind(),
    };
    let entries = match std::fs::read_dir(&base) {
        Ok(entries) => entries,
        // No runtime directory: no desktop made its socket there.
        Err(why) if why.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(why) => return Err(unreadable(why)),
    };
    let mut running = Vec::new();
    for entry in entries {
        let path = entry.map_err(unreadable)?.path();
        if is_control_socket_name(&path) && runs(&path) {
            running.push(path);
        }
    }
    running.sort();
    Ok(running)
}

/// Where logind makes each user's runtime directory, named by uid.
const USERS_RUNTIME_DIRS: &str = "/run/user";

/// The directory to look for desktops in: `runtime_dir`, or, when the caller
/// has none, user `uid`'s own under `users`, where logind makes it. An app
/// such as Codex starts its servers with a trimmed environment, which leaves
/// `XDG_RUNTIME_DIR` out while the desktop's socket is there. With neither, the
/// temp directory, where [`address`] puts a desktop's socket.
fn searched(runtime_dir: Option<&str>, users: &Path, uid: u32) -> PathBuf {
    if let Some(runtime_dir) = runtime_dir {
        return PathBuf::from(runtime_dir);
    }
    let own = users.join(uid.to_string());
    match own.is_dir() {
        true => own,
        false => std::env::temp_dir(),
    }
}

/// The uid this process runs as: the owner of its own `/proc` entry.
fn user() -> u32 {
    use std::os::unix::fs::MetadataExt as _;
    std::fs::metadata("/proc/self")
        .expect("a process can read its own /proc entry")
        .uid()
}

/// Whether a desktop answers at `path`, within [`FOUND_WITHIN`].
pub fn answers(path: &Path) -> bool {
    ask(path, &Request::WhichShell, Some(FOUND_WITHIN)).is_ok()
}

/// Whether a desktop has `path` open, also when it is too slow to answer
/// within [`FOUND_WITHIN`].
fn runs(path: &Path) -> bool {
    matches!(
        ask(path, &Request::WhichShell, Some(FOUND_WITHIN)),
        Ok(_) | Err(AskError::NoAnswer { .. })
    )
}

/// Whether `path` is named as [`address`] names a control socket.
fn is_control_socket_name(path: &Path) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .and_then(|name| name.strip_prefix("domicile-ipc."))
        .and_then(|rest| rest.strip_suffix(".sock"))
        .is_some_and(|pid| !pid.is_empty() && pid.bytes().all(|byte| byte.is_ascii_digit()))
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
/// [`Request::VirtualMonitor`] needs. Closing it ends what it holds. Its
/// reader keeps whatever the desktop sent after the response.
pub fn hold(
    path: &Path,
    request: &Request,
    patience: Option<Duration>,
) -> Result<(Response, BufReader<UnixStream>), AskError> {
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
) -> Result<(Response, BufReader<UnixStream>), AskError> {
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
    let mut said = String::new();
    let mut stream = BufReader::new(stream);
    stream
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

#[cfg(test)]
mod tests {
    #[test]
    fn reads_the_variable_it_names() {
        assert_eq!(super::VARIABLE, "DOMICILE_SOCK");
    }

    use super::*;

    #[test]
    fn the_caller_s_runtime_directory_is_searched() {
        let users = tempfile::tempdir().unwrap();
        std::fs::create_dir(users.path().join("1000")).unwrap();
        assert_eq!(
            searched(Some("/run/elsewhere"), users.path(), 1000),
            PathBuf::from("/run/elsewhere")
        );
    }

    #[test]
    fn with_no_runtime_directory_the_user_s_own_is_searched() {
        // Codex starts its servers without XDG_RUNTIME_DIR.
        let users = tempfile::tempdir().unwrap();
        std::fs::create_dir(users.path().join("1000")).unwrap();
        assert_eq!(
            searched(None, users.path(), 1000),
            users.path().join("1000")
        );
    }

    #[test]
    fn with_no_runtime_directory_at_all_the_temp_directory_is_searched() {
        let users = tempfile::tempdir().unwrap();
        assert_eq!(searched(None, users.path(), 1000), std::env::temp_dir());
    }
}

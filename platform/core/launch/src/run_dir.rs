//! A desktop run's directory under `XDG_RUNTIME_DIR`, for its sockets and
//! session document.

use std::path::{Path, PathBuf};

/// A run's directory, removed when the run ends.
///
/// `XDG_RUNTIME_DIR` lasts as long as the login: an autologin kiosk's never
/// ends, so each desk restart left its dead sockets and session document
/// behind until reboot (about 70 on a meeting-room hub in three days).
#[derive(Debug)]
pub struct RunDir(PathBuf);

impl RunDir {
    /// Creates `domicile-<pid>` in `base`.
    pub fn create_in(base: &Path, pid: u32) -> std::io::Result<Self> {
        let mine = base.join(format!("domicile-{pid}"));
        std::fs::create_dir_all(&mine)?;
        Ok(Self(mine))
    }
}

impl std::ops::Deref for RunDir {
    type Target = Path;

    fn deref(&self) -> &Path {
        &self.0
    }
}

impl Drop for RunDir {
    fn drop(&mut self) {
        match std::fs::remove_dir_all(&self.0) {
            Err(why) if why.kind() != std::io::ErrorKind::NotFound => {
                crate::launcher_log::warn(&format!("could not remove {}: {why}", self.0.display()));
            }
            _ => {}
        }
    }
}

/// Creates this run's directory under `XDG_RUNTIME_DIR` (mode 700), or the
/// temp directory as a fallback.
///
/// The temp directory is world-readable, so there the sockets' own permissions
/// protect them.
pub fn create() -> std::io::Result<RunDir> {
    let base = std::env::var("XDG_RUNTIME_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    RunDir::create_in(&base, std::process::id())
}

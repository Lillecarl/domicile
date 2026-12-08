//! `USER` and `SHELL`, as a login sets them, for an Electron app run on the
//! engine when its session left them out (`runuser`, a systemd unit).
//!
//! Node's `os.userInfo()` reads the user's passwd entry. Bun's, which
//! `electron-host` runs the app's main on, reads these two variables instead
//! and answers `unknown` without them, so an app asking for the login shell
//! (VSCodium resolving its shell environment) gets a shell that doesn't
//! exist. Given them from the passwd entry, Bun answers as Node does.

use std::ffi::{CStr, OsStr, OsString};
use std::os::unix::ffi::OsStrExt;

/// The shell login(1) gives a user whose passwd entry names none.
const DEFAULT_SHELL: &str = "/bin/sh";

/// A passwd entry's login name and shell.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Login {
    name: OsString,
    shell: OsString,
}

/// Which of `USER` and `SHELL` this process's environment lacks, each with
/// the value a login would have given it from the running user's entry.
/// Errs when one is missing and the user has no entry to give it.
pub fn missing_here() -> Result<Vec<(&'static str, OsString)>, String> {
    let user = std::env::var_os("USER").is_some();
    let shell = std::env::var_os("SHELL").is_some();
    if user && shell {
        return Ok(Vec::new());
    }
    // SAFETY: `geteuid` cannot fail.
    let login = running_user(unsafe { libc::geteuid() })?;
    Ok(missing(user, shell, &login))
}

/// The variables a login gives that aren't set (`user`, `shell` say which
/// are), from `login`. An empty shell is login(1)'s `/bin/sh`.
fn missing(user: bool, shell: bool, login: &Login) -> Vec<(&'static str, OsString)> {
    let mut variables = Vec::new();
    if !user {
        variables.push(("USER", login.name.clone()));
    }
    if !shell {
        let given = if login.shell.is_empty() {
            OsString::from(DEFAULT_SHELL)
        } else {
            login.shell.clone()
        };
        variables.push(("SHELL", given));
    }
    variables
}

/// `uid`'s passwd entry, through NSS as Node's `os.userInfo()` reads it.
fn running_user(uid: libc::uid_t) -> Result<Login, String> {
    // SAFETY: all-zero is a valid `passwd`, read only once filled.
    let mut entry: libc::passwd = unsafe { std::mem::zeroed() };
    let mut storage = vec![0 as libc::c_char; 16 * 1024];
    let mut found = std::ptr::null_mut();
    // SAFETY: each pointer is to storage above that outlives the call, and
    // `storage.len()` is its length.
    let failed = unsafe {
        libc::getpwuid_r(
            uid,
            &mut entry,
            storage.as_mut_ptr(),
            storage.len(),
            &mut found,
        )
    };
    if found.is_null() {
        return Err(match failed {
            0 => format!("uid {uid} has no passwd entry"),
            errno => format!(
                "cannot read uid {uid}'s passwd entry: {}",
                std::io::Error::from_raw_os_error(errno)
            ),
        });
    }
    let text = |field: *const libc::c_char| {
        // SAFETY: a found entry's fields are non-null and point into
        // `storage`, NUL-terminated.
        OsStr::from_bytes(unsafe { CStr::from_ptr(field) }.to_bytes()).to_owned()
    };
    Ok(Login {
        name: text(entry.pw_name),
        shell: text(entry.pw_shell),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    fn alice(shell: &str) -> Login {
        Login {
            name: "alice".into(),
            shell: shell.into(),
        }
    }

    #[test]
    fn both_come_from_the_entry_when_neither_is_set() {
        assert_eq!(
            missing(false, false, &alice("/run/current-system/sw/bin/zsh")),
            vec![
                ("USER", OsString::from("alice")),
                ("SHELL", OsString::from("/run/current-system/sw/bin/zsh")),
            ]
        );
    }

    #[test]
    fn a_set_variable_is_left_as_the_session_has_it() {
        assert_eq!(
            missing(true, false, &alice("/bin/bash")),
            vec![("SHELL", OsString::from("/bin/bash"))]
        );
        assert_eq!(
            missing(false, true, &alice("/bin/bash")),
            vec![("USER", OsString::from("alice"))]
        );
        assert!(missing(true, true, &alice("/bin/bash")).is_empty());
    }

    #[test]
    fn an_entry_with_no_shell_gets_the_one_login_gives() {
        assert_eq!(
            missing(true, false, &alice("")),
            vec![("SHELL", OsString::from("/bin/sh"))]
        );
    }

    #[test]
    fn a_user_with_no_entry_is_an_error() {
        assert_eq!(
            running_user(u32::MAX - 1),
            Err(format!("uid {} has no passwd entry", u32::MAX - 1))
        );
    }

    #[test]
    fn the_running_user_is_read_from_passwd_as_getent_has_it() {
        // SAFETY: `getuid` cannot fail.
        let uid = unsafe { libc::getuid() };
        let ran = Command::new("getent")
            .args(["passwd", &uid.to_string()])
            .output()
            .expect("`getent` runs");
        let line = String::from_utf8(ran.stdout).expect("UTF-8");
        assert!(
            ran.status.success(),
            "the user running the tests has no passwd entry: {line}"
        );
        let fields: Vec<&str> = line.trim_end().split(':').collect();

        assert_eq!(
            running_user(uid),
            Ok(Login {
                name: fields[0].into(),
                shell: fields[6].into(),
            })
        );
    }
}

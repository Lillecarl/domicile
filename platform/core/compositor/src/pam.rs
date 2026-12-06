//! The PAM `crate::lock::Verifier`, for the user this process runs as.
//!
//! Runs `pam_authenticate` through `lock.pam_service` (`domicile` unless the
//! config names another), as other Linux lock screens do. See `docs/LOCK.md`.
//!
//! The system must declare the service (as with swaylock's
//! `security.pam.services.swaylock`); a home-manager module cannot. Without
//! the file, Linux-PAM would fall back to the `other` stack: a deny on NixOS,
//! the login stack on Debian. So the file is checked on every lock and every
//! attempt. A desk without it does not lock, since nothing could open it.
//!
//! libpam is loaded at run time rather than linked, so a missing one is
//! reported by name at startup. The flake puts `pam` on the compositor's
//! runpath.
//!
//! Only `pam_authenticate` runs: no `pam_acct_mgmt` or `pam_setcred`. Every
//! prompt is answered with the one passphrase the page sent, so a stack that
//! asks two questions (a password, then a one-time code) fails.

use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::path::{Path, PathBuf};
use std::ptr;

use domicile_protocol::Passphrase;
use libloading::Library;
use thiserror::Error;
use tracing::{debug, error, warn};

use crate::lock::{CouldNotCheck, Verdict, Verifier};

/// Where Linux-PAM reads services from. Passed to `pam_start_confdir` so PAM
/// reads the directory this module checks; the default also tries
/// `/etc/pam.conf` and a vendor directory.
pub const SERVICES: &str = "/etc/pam.d";

/// Linux-PAM's soname. `pam_start_confdir` is 1.4 (2020) and later.
const LIBRARY: &str = "libpam.so.0";

// From `security/_pam_types.h`, which not every build machine has. These are
// Linux-PAM's stable ABI values.
const PAM_SUCCESS: c_int = 0;
const PAM_BUF_ERR: c_int = 5;
const PAM_AUTH_ERR: c_int = 7;
const PAM_CONV_ERR: c_int = 19;
const PAM_PROMPT_ECHO_OFF: c_int = 1;
const PAM_PROMPT_ECHO_ON: c_int = 2;
const PAM_ERROR_MSG: c_int = 3;
const PAM_TEXT_INFO: c_int = 4;

/// Why this desk cannot use PAM at all. Each is fatal at startup, and a reload
/// that hits one keeps the current lock.
#[derive(Debug, Error)]
pub enum NoPam {
    #[error("{library} would not load, so this desk has nothing to unlock it with: {source}")]
    Library {
        library: String,
        #[source]
        source: libloading::Error,
    },

    #[error(
        "{library} loaded but has no {symbol}: it is not Linux-PAM, or it is one older than \
         1.4"
    )]
    Symbol {
        library: String,
        symbol: &'static str,
        #[source]
        source: libloading::Error,
    },

    #[error(
        "this desk runs as uid {uid}, which the password database has no user for, so there \
         is nobody for PAM to authenticate"
    )]
    User { uid: libc::uid_t },
}

/// [`Pam::for_this_user`], logging an error when the machine does not declare
/// the service.
pub fn for_the_desk(service: &str, confdir: &Path) -> Result<Pam, NoPam> {
    let pam = Pam::for_this_user(service, confdir)?;
    if let Some(why) = pam.undeclared() {
        error!(%why, "this desktop does not lock until the file is added");
    }
    Ok(pam)
}

/// The machine does not declare the PAM service, so nothing would unlock the
/// desk, and it does not lock.
#[derive(Debug, Error)]
#[error(
    "there is no {} for PAM to read the service {service:?} from, so this desktop does not \
     lock: nothing could unlock it. Declare the service: on NixOS, `security.pam.services.{service} = \
     {{}};` in the system configuration; elsewhere, install Domicile's package or add that \
     file (see docs/LOCK.md)",
    file.display()
)]
pub struct Undeclared {
    service: String,
    file: PathBuf,
}

/// PAM, for the user this process runs as, through one service.
pub struct Pam {
    libpam: Libpam,
    service: CString,
    /// The service's file, checked before every attempt (see the module
    /// docs).
    file: PathBuf,
    confdir: CString,
    user: CString,
}

impl Pam {
    /// PAM through `service`, read from `confdir` ([`SERVICES`] on a real
    /// desk), for the user this process runs as.
    ///
    /// The user comes from `getuid` and the password database, never `$USER`.
    /// Whoever starts the process controls its environment, so trusting
    /// `$USER` would let them unlock with their own password.
    ///
    /// A service missing from `confdir` is no error here: see
    /// [`Pam::undeclared`].
    pub fn for_this_user(service: &str, confdir: &Path) -> Result<Pam, NoPam> {
        // SAFETY: `getuid` cannot fail and touches nothing.
        let user = user_named_by(unsafe { libc::getuid() })?;
        Ok(Pam {
            libpam: Libpam::load()?,
            service: CString::new(service).expect("the config refuses a service with a NUL in it"),
            file: confdir.join(service),
            confdir: CString::new(confdir.as_os_str().as_encoded_bytes())
                .expect("a command-line argument holds no NUL"),
            user,
        })
    }

    /// Why nothing would unlock the desk, when the machine does not declare the
    /// service.
    pub fn undeclared(&self) -> Option<Undeclared> {
        (!self.file.exists()).then(|| Undeclared {
            service: self.service.to_string_lossy().into_owned(),
            file: self.file.clone(),
        })
    }
}

impl Verifier for Pam {
    /// Run `pam_authenticate` on the thread `crate::lock` checks on. PAM may
    /// sleep a few seconds after a wrong password.
    ///
    /// Only `PAM_AUTH_ERR` is a refusal. Any other failure (a missing module,
    /// a helper that would not run, an unknown user) is an error, not a
    /// mistyped passphrase.
    ///
    /// The passphrase is copied only once, into the `malloc`ed prompt answer.
    /// PAM owns that copy, and Linux-PAM overwrites it before freeing.
    fn opens_the_desk(&self, passphrase: &Passphrase) -> Verdict {
        let typed = passphrase.as_str();
        if typed.contains('\0') {
            // C reads only up to the NUL, so the prefix would also open the
            // desk. No real password contains a NUL.
            Ok(false)
        } else {
            match self.undeclared() {
                Some(why) => Err(CouldNotCheck(why.to_string())),
                None => self.libpam.authenticate(self, typed),
            }
        }
    }

    /// Whether the machine declares the service.
    fn checks_passphrases(&self) -> bool {
        self.undeclared().is_none()
    }
}

/// The libpam entry points used here, and the library that keeps them
/// mapped.
struct Libpam {
    start: PamStartConfdir,
    authenticate: PamAuthenticate,
    end: PamEnd,
    strerror: PamStrerror,
    /// Held so the four above stay mapped. Never read.
    _library: Library,
}

type PamStartConfdir = unsafe extern "C" fn(
    service: *const c_char,
    user: *const c_char,
    conversation: *const PamConv,
    confdir: *const c_char,
    handle: *mut *mut c_void,
) -> c_int;
type PamAuthenticate = unsafe extern "C" fn(handle: *mut c_void, flags: c_int) -> c_int;
type PamEnd = unsafe extern "C" fn(handle: *mut c_void, status: c_int) -> c_int;
type PamStrerror = unsafe extern "C" fn(handle: *mut c_void, status: c_int) -> *const c_char;

impl Libpam {
    /// The system's libpam. Named by a literal, not [`LIBRARY`], so the
    /// security gate's entry for this load pins which library it is.
    fn load() -> Result<Libpam, NoPam> {
        // SAFETY: loading runs libpam's initializers, which are Linux-PAM's
        // own and run by every lock screen that links it.
        Libpam::from(LIBRARY, unsafe { Library::new("libpam.so.0") })
    }

    /// The library named `library`, for tests.
    #[cfg(test)]
    fn load_from(library: &str) -> Result<Libpam, NoPam> {
        // SAFETY: as in `load`; tests name libc or a library that is missing.
        Libpam::from(library, unsafe { Library::new(library) })
    }

    /// The entry points of `loaded`, the library named `library`.
    fn from(library: &str, loaded: Result<Library, libloading::Error>) -> Result<Libpam, NoPam> {
        let loaded = loaded.map_err(|source| NoPam::Library {
            library: library.to_string(),
            source,
        })?;
        // SAFETY: each type above is the prototype in `security/pam_appl.h`.
        let (start, authenticate, end, strerror) = unsafe {
            (
                symbol::<PamStartConfdir>(&loaded, library, "pam_start_confdir")?,
                symbol::<PamAuthenticate>(&loaded, library, "pam_authenticate")?,
                symbol::<PamEnd>(&loaded, library, "pam_end")?,
                symbol::<PamStrerror>(&loaded, library, "pam_strerror")?,
            )
        };
        Ok(Libpam {
            start,
            authenticate,
            end,
            strerror,
            _library: loaded,
        })
    }

    /// One `pam_start_confdir`, `pam_authenticate` and `pam_end`.
    fn authenticate(&self, pam: &Pam, typed: &str) -> Verdict {
        let conversation = PamConv {
            conv: converse,
            appdata_ptr: &typed as *const &str as *mut c_void,
        };
        let mut handle = ptr::null_mut();
        // SAFETY: every pointer is a live NUL-terminated string or the
        // conversation above, which outlives the handle -- `pam_end` is below.
        let started = unsafe {
            (self.start)(
                pam.service.as_ptr(),
                pam.user.as_ptr(),
                &conversation,
                pam.confdir.as_ptr(),
                &mut handle,
            )
        };
        if started == PAM_SUCCESS {
            // SAFETY: a handle `pam_start_confdir` gave, ended once, here.
            let authenticated = unsafe { (self.authenticate)(handle, 0) };
            unsafe { (self.end)(handle, authenticated) };
            match authenticated {
                PAM_SUCCESS => Ok(true),
                PAM_AUTH_ERR => Ok(false),
                failed => Err(self.failure("pam_authenticate", failed)),
            }
        } else {
            // No handle to end: Linux-PAM frees its own on a failed start.
            Err(self.failure("pam_start_confdir", started))
        }
    }

    fn failure(&self, call: &str, status: c_int) -> CouldNotCheck {
        // SAFETY: Linux-PAM's `pam_strerror` ignores the handle and answers a
        // static string for every status, known or not.
        let said = unsafe { CStr::from_ptr((self.strerror)(ptr::null_mut(), status)) };
        CouldNotCheck(format!(
            "{call} failed with {status}: {}",
            said.to_string_lossy()
        ))
    }
}

/// One entry point out of `library`, or which one it lacks.
///
/// # Safety
///
/// `T` has to be the entry point's real type.
unsafe fn symbol<T: Copy>(loaded: &Library, library: &str, name: &'static str) -> Result<T, NoPam> {
    loaded
        .get::<T>(name.as_bytes())
        .map(|found| *found)
        .map_err(|source| NoPam::Symbol {
            library: library.to_string(),
            symbol: name,
            source,
        })
}

/// The name the password database gives `uid`.
fn user_named_by(uid: libc::uid_t) -> Result<CString, NoPam> {
    // SAFETY: all-zero is a valid `passwd` -- null pointers and zero ids -- and
    // it is only read after `getpwuid_r` has filled it.
    let mut entry: libc::passwd = unsafe { std::mem::zeroed() };
    let mut storage = vec![0 as c_char; 16 * 1024];
    let mut found = ptr::null_mut();
    // SAFETY: every pointer is to storage above that outlives the call, and
    // `storage.len()` is its length.
    unsafe {
        libc::getpwuid_r(
            uid,
            &mut entry,
            storage.as_mut_ptr(),
            storage.len(),
            &mut found,
        )
    };
    if found.is_null() {
        Err(NoPam::User { uid })
    } else {
        // SAFETY: a found entry's name points into `storage`, NUL-terminated.
        Ok(unsafe { CStr::from_ptr(entry.pw_name) }.to_owned())
    }
}

#[repr(C)]
struct PamConv {
    conv: extern "C" fn(
        count: c_int,
        messages: *mut *const PamMessage,
        responses: *mut *mut PamResponse,
        appdata: *mut c_void,
    ) -> c_int,
    appdata_ptr: *mut c_void,
}

#[repr(C)]
struct PamMessage {
    msg_style: c_int,
    msg: *const c_char,
}

#[repr(C)]
struct PamResponse {
    resp: *mut c_char,
    resp_retcode: c_int,
}

/// The PAM conversation: answers PAM's prompts with the typed passphrase.
///
/// Every prompt, echoed or not, gets the passphrase. Messages (module errors
/// and notices such as `"Your password expires in 3 days"`) get no answer and
/// are logged, where a locked-out user will look. An unknown style ends the
/// conversation before anything is allocated, so nothing is returned
/// half-built.
///
/// `appdata` is a `&&str`: the passphrase, borrowed for the handle's lifetime.
extern "C" fn converse(
    count: c_int,
    messages: *mut *const PamMessage,
    responses: *mut *mut PamResponse,
    appdata: *mut c_void,
) -> c_int {
    let count = usize::try_from(count).expect("PAM asks a non-negative number of questions");
    // SAFETY: Linux-PAM hands `count` pointers to messages, each with a
    // NUL-terminated text, and `appdata` is what `authenticate` put there.
    let (asked, typed) = unsafe {
        (
            (0..count)
                .map(|each| &**messages.add(each))
                .collect::<Vec<&PamMessage>>(),
            *(appdata as *const &str),
        )
    };
    let known = asked.iter().all(|message| {
        matches!(
            message.msg_style,
            PAM_PROMPT_ECHO_OFF | PAM_PROMPT_ECHO_ON | PAM_ERROR_MSG | PAM_TEXT_INFO
        )
    });
    if !known {
        PAM_CONV_ERR
    } else {
        // SAFETY: PAM frees what it is handed with `free`, so it is allocated
        // with `calloc` and `malloc`; each answer is `typed` and its NUL.
        unsafe {
            let answers =
                libc::calloc(count, std::mem::size_of::<PamResponse>()).cast::<PamResponse>();
            if answers.is_null() {
                PAM_BUF_ERR
            } else {
                for (each, message) in asked.iter().enumerate() {
                    let text = CStr::from_ptr(message.msg).to_string_lossy();
                    match message.msg_style {
                        PAM_ERROR_MSG => warn!(said = %text, "PAM, on unlocking this desktop"),
                        PAM_TEXT_INFO => debug!(said = %text, "PAM, on unlocking this desktop"),
                        _ => (*answers.add(each)).resp = answer(typed),
                    }
                }
                *responses = answers;
                PAM_SUCCESS
            }
        }
    }
}

/// `typed` and a NUL, in a `malloc` for PAM to free. Null if there was no
/// memory, which PAM reads as no answer.
///
/// # Safety
///
/// `typed` has no NUL in it — `opens_the_desk` refuses one that does.
unsafe fn answer(typed: &str) -> *mut c_char {
    let copy = libc::malloc(typed.len() + 1).cast::<c_char>();
    if !copy.is_null() {
        ptr::copy_nonoverlapping(typed.as_ptr().cast::<c_char>(), copy, typed.len());
        *copy.add(typed.len()) = 0;
    }
    copy
}

#[cfg(test)]
mod tests {
    use std::ffi::{c_int, c_void, CStr};
    use std::os::unix::fs::PermissionsExt;
    use std::process::Command;
    use std::ptr;

    use domicile_protocol::Passphrase;
    use tempfile::TempDir;

    use super::{
        converse, user_named_by, Libpam, NoPam, Pam, PamMessage, PamResponse, LIBRARY,
        PAM_CONV_ERR, PAM_SUCCESS,
    };
    use crate::lock::{CouldNotCheck, Verifier};

    /// The service every test reads, from its own directory, so tests do not
    /// depend on the machine's `/etc/pam.d`.
    const SERVICE: &str = "domicile-test";

    /// A PAM service that accepts one word from this process's user and
    /// refuses anything else.
    ///
    /// Real PAM, with the password check replaced by a script. `pam_unix`
    /// needs a real user's password, which no runner has. `pam_exec` with
    /// `expose_authtok` asks the conversation for a password the same way and
    /// passes it to a program. This covers everything except `pam_unix`:
    /// loading libpam, reading the service, the user, the conversation and
    /// the verdict.
    ///
    /// The stack mirrors Debian's `common-auth`: the script succeeding skips
    /// the deny.
    fn a_service_that_takes(word: &str) -> (TempDir, Pam) {
        let confdir = tempfile::tempdir().expect("a directory");
        let script = confdir.path().join("check");
        // Builtins only: `pam_exec` runs this with no `PATH`. `read` fails
        // on input with no trailing newline, which `pam_exec` sends, so the
        // comparisons give the verdict.
        std::fs::write(
            &script,
            format!(
                "#!/bin/sh\nIFS= read -r typed\n[ \"$typed\" = '{word}' ] && [ \"$PAM_USER\" = '{}' ]\n",
                this_user_says_id()
            ),
        )
        .expect("the script");
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755))
            .expect("the script runs");
        std::fs::write(
            confdir.path().join(SERVICE),
            format!(
                "auth [success=1 default=ignore] pam_exec.so expose_authtok quiet {}\n\
                 auth requisite pam_deny.so\n\
                 auth required pam_permit.so\n",
                script.display()
            ),
        )
        .expect("the service");
        let pam = Pam::for_this_user(SERVICE, confdir.path()).expect("PAM, for this user");
        (confdir, pam)
    }

    /// Who this process runs as, found independently of the code under test.
    fn this_user_says_id() -> String {
        let ran = Command::new("id").arg("-un").output().expect("`id` runs");
        String::from_utf8(ran.stdout)
            .expect("a user name")
            .trim()
            .to_string()
    }

    #[test]
    fn the_word_the_service_takes_opens_the_desk_and_another_does_not() {
        let (_confdir, pam) = a_service_that_takes("friend");
        assert_eq!(pam.opens_the_desk(&Passphrase::from("friend")), Ok(true));
        assert_eq!(pam.opens_the_desk(&Passphrase::from("enemy")), Ok(false));
    }

    #[test]
    fn a_passphrase_with_a_nul_in_it_is_not_the_one_before_the_nul() {
        // PAM is C, so `friend\0anything` would reach it as `friend`, a
        // second passphrase that opens the desk. No real password contains a
        // NUL.
        let (_confdir, pam) = a_service_that_takes("friend");
        assert_eq!(
            pam.opens_the_desk(&Passphrase::from("friend\0anything")),
            Ok(false)
        );
    }

    #[test]
    fn a_stack_pam_cannot_run_is_an_error_and_not_a_refusal() {
        // A missing module means nobody can open the desk. That differs from
        // a mistyped passphrase, and the log must say which.
        let confdir = tempfile::tempdir().expect("a directory");
        std::fs::write(
            confdir.path().join(SERVICE),
            "auth required pam_domicile_no_such_module.so\n",
        )
        .expect("the service");
        let pam = Pam::for_this_user(SERVICE, confdir.path()).expect("PAM, for this user");

        let Err(CouldNotCheck(why)) = pam.opens_the_desk(&Passphrase::from("friend")) else {
            panic!("a stack that cannot run is not a verdict");
        };
        assert!(
            why.contains("pam_authenticate"),
            "it says what failed: {why}"
        );
    }

    #[test]
    fn a_service_removed_under_a_running_desk_is_an_error_and_not_pam_s_other() {
        // PAM reads the service on every attempt and falls back to `other`
        // if it is missing. On NixOS that denies, which would look like a
        // wrong passphrase. So the file is checked every time.
        let (confdir, pam) = a_service_that_takes("friend");
        std::fs::remove_file(confdir.path().join(SERVICE)).expect("the service goes");
        std::fs::write(
            confdir.path().join("other"),
            "auth required pam_permit.so\n",
        )
        .expect("and `other` would let anybody in");

        let Err(CouldNotCheck(why)) = pam.opens_the_desk(&Passphrase::from("enemy")) else {
            panic!("a service that went away is not a verdict, and not `other`'s");
        };
        assert!(
            why.contains(&confdir.path().join(SERVICE).display().to_string()),
            "it names the file: {why}"
        );
    }

    #[test]
    fn a_service_the_machine_does_not_declare_opens_nothing_until_it_is_added() {
        // The desk does not lock without the file (see `Lock::shut`). A
        // passphrase offered anyway is an error naming the file, never PAM's
        // `other` stack, and adding the file opens the desk without a restart.
        let confdir = tempfile::tempdir().expect("a directory");
        let pam = Pam::for_this_user(SERVICE, confdir.path())
            .expect("PAM, for this user, before the service exists");
        let file = confdir.path().join(SERVICE).display().to_string();

        let said = pam
            .undeclared()
            .expect("the missing service is reported at startup")
            .to_string();
        assert!(said.contains(&file), "it names the file: {said}");
        assert!(
            said.contains("security.pam.services.domicile-test = {};"),
            "and what a NixOS machine declares: {said}"
        );
        let Err(CouldNotCheck(why)) = pam.opens_the_desk(&Passphrase::from("friend")) else {
            panic!("a service that is not there is not a verdict");
        };
        assert!(
            why.contains(&file),
            "each attempt names the file too: {why}"
        );
        assert!(!pam.checks_passphrases(), "so the desk does not lock");

        std::fs::write(
            confdir.path().join(SERVICE),
            "auth required pam_permit.so\n",
        )
        .expect("the service");
        assert!(pam.undeclared().is_none());
        assert!(pam.checks_passphrases(), "and the next lock happens");
        assert_eq!(pam.opens_the_desk(&Passphrase::from("friend")), Ok(true));
    }

    #[test]
    fn a_machine_without_libpam_is_said_by_name() {
        let Err(NoPam::Library { library, .. }) = Libpam::load_from("libdomicile-no-such-pam.so.0")
        else {
            panic!("a library that is not there is refused");
        };
        assert_eq!(library, "libdomicile-no-such-pam.so.0");
    }

    #[test]
    fn a_library_that_is_not_libpam_is_said_by_what_it_lacks() {
        // libc is on every machine this runs on, and it is not PAM.
        let Err(NoPam::Symbol { symbol, .. }) = Libpam::load_from("libc.so.6") else {
            panic!("a library with no PAM in it is refused");
        };
        assert_eq!(symbol, "pam_start_confdir");
        assert!(Libpam::load().is_ok(), "and the real one loads");
        assert_eq!(LIBRARY, "libpam.so.0", "Libpam::load's literal");
    }

    #[test]
    fn a_uid_with_no_user_is_said_rather_than_guessed() {
        // The user comes from the process, never from `$USER`, so an unknown
        // uid is an error rather than a fallback.
        let nobody_has_this = 0xFFFF_FFF0;
        let Err(NoPam::User { uid }) = user_named_by(nobody_has_this) else {
            panic!("a uid with no entry has no name");
        };
        assert_eq!(uid, nobody_has_this);
        assert_eq!(
            user_named_by(0)
                .expect("uid 0 has a name")
                .to_str()
                .unwrap(),
            "root"
        );
    }

    #[test]
    fn a_prompt_is_answered_with_what_was_typed_and_a_message_is_not() {
        // Every prompt gets the passphrase whether or not it echoes. A
        // message is not a question and gets no answer.
        let typed = "friend";
        let messages = [
            message(super::PAM_PROMPT_ECHO_OFF, text(b"Password: \0")),
            message(super::PAM_TEXT_INFO, text(b"Welcome\0")),
            message(super::PAM_ERROR_MSG, text(b"Your account is fine\0")),
            message(super::PAM_PROMPT_ECHO_ON, text(b"Token: \0")),
        ];
        let (said, answers) = conversation(&messages, typed);
        assert_eq!(said, PAM_SUCCESS);
        assert_eq!(
            answers,
            [Some(typed.into()), None, None, Some(typed.into())]
        );
    }

    #[test]
    fn a_question_this_cannot_answer_ends_the_conversation() {
        // `PAM_BINARY_PROMPT` is for a client-side agent, and there is none.
        const PAM_BINARY_PROMPT: c_int = 7;
        let messages = [
            message(super::PAM_PROMPT_ECHO_OFF, text(b"Password: \0")),
            message(PAM_BINARY_PROMPT, text(b"\0")),
        ];
        let (said, answers) = conversation(&messages, "friend");
        assert_eq!(said, PAM_CONV_ERR);
        assert!(answers.is_empty(), "and nothing is handed back to free");
    }

    fn message(style: c_int, text: &'static CStr) -> PamMessage {
        PamMessage {
            msg_style: style,
            msg: text.as_ptr(),
        }
    }

    fn text(bytes: &'static [u8]) -> &'static CStr {
        CStr::from_bytes_with_nul(bytes).expect("a C string")
    }

    /// Run the conversation over `messages` the way libpam would, and take
    /// back what it answered -- freeing what it allocated, as libpam does.
    fn conversation(messages: &[PamMessage], typed: &str) -> (c_int, Vec<Option<String>>) {
        let mut pointers: Vec<*const PamMessage> =
            messages.iter().map(|m| m as *const PamMessage).collect();
        let mut responses: *mut PamResponse = ptr::null_mut();
        let typed: &str = typed;
        let said = converse(
            c_int::try_from(messages.len()).unwrap(),
            pointers.as_mut_ptr(),
            &mut responses,
            &typed as *const &str as *mut c_void,
        );
        let answers = if responses.is_null() {
            Vec::new()
        } else {
            // SAFETY: the conversation hands back one response per message,
            // each either null or a NUL-terminated `malloc`, in a `calloc`.
            let answers = (0..messages.len())
                .map(|each| unsafe {
                    let answer = (*responses.add(each)).resp;
                    let read = (!answer.is_null())
                        .then(|| CStr::from_ptr(answer).to_str().unwrap().to_string());
                    libc::free(answer.cast());
                    read
                })
                .collect();
            unsafe { libc::free(responses.cast()) };
            answers
        };
        (said, answers)
    }
}

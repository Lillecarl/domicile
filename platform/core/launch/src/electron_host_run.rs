//! Runs `electron-host` for `domicile open --electron`, and says why an app
//! couldn't open. The host's stderr passes through this process, which keeps
//! the line the host gives up with ([`GAVE_UP`]) for the notification.

use std::fs::File;
use std::io::{ErrorKind, Read as _, Write as _};
use std::os::fd::{AsFd as _, AsRawFd as _, BorrowedFd, OwnedFd};
use std::os::unix::process::ExitStatusExt as _;
use std::process::{Command, ExitStatus, Stdio};

use crate::supervise::pid_fd;

/// What starts the line `electron-host` gives up with; the rest says why.
/// Matches `GAVE_UP` in `platform/app-runtimes/electron`.
pub const GAVE_UP: &str = "electron-host: gave up: ";

/// A host that has exited.
pub struct Ran {
    pub status: ExitStatus,
    /// Why the host gave up, if it said.
    pub reason: Option<String>,
    stderr: File,
    out: File,
    lines: Lines,
}

impl Ran {
    /// Passes on what the host's children still write to its stderr, until
    /// the last of them closes it. A host the app relaunched that gives up
    /// calls `gave_up` with why.
    pub fn pass_on_the_rest(mut self, mut gave_up: impl FnMut(&str)) -> std::io::Result<()> {
        set_nonblocking(self.stderr.as_fd(), false)?;
        let mut buffer = [0; 1 << 16];
        loop {
            match self.stderr.read(&mut buffer) {
                Ok(0) => return Ok(()),
                Ok(read) => {
                    self.out.write_all(&buffer[..read])?;
                    self.lines.hear(&buffer[..read]);
                    self.lines.reasons.drain(..).for_each(|why| gave_up(&why));
                }
                Err(why) if why.kind() == ErrorKind::Interrupted => {}
                Err(why) => return Err(why),
            }
        }
    }
}

/// Runs `host` with its stderr through a pipe to `out`, and returns once it
/// exits, with every line it wrote before exiting passed on. On the journal,
/// `JOURNAL_STREAM` names the pipe, so the host still gives its lines their
/// priorities.
pub fn run(host: &mut Command, mut out: File, on_journal: bool) -> std::io::Result<Ran> {
    let (read, write) = std::io::pipe()?;
    if on_journal {
        let stat = fstat(write.as_fd())?;
        host.env("JOURNAL_STREAM", format!("{}:{}", stat.st_dev, stat.st_ino));
    }
    host.stderr(write);
    let spawned = host.spawn();
    // `host` keeps what it was given, which would hold the pipe open.
    host.stderr(Stdio::inherit());
    let mut child = spawned?;
    let mut stderr = File::from(OwnedFd::from(read));
    set_nonblocking(stderr.as_fd(), true)?;
    let exited = pid_fd(&child);
    let mut lines = Lines::default();
    loop {
        let mut polled = [stderr.as_raw_fd(), exited.as_raw_fd()].map(|fd| libc::pollfd {
            fd,
            events: libc::POLLIN,
            revents: 0,
        });
        // SAFETY: `polled` is a live array of two entries.
        if unsafe { libc::poll(polled.as_mut_ptr(), 2, -1) } < 0 {
            let why = std::io::Error::last_os_error();
            match why.kind() {
                ErrorKind::Interrupted => continue,
                _ => return Err(why),
            }
        }
        // What the host wrote before it exited is in the pipe by now.
        let closed = pass_on(&mut stderr, &mut out, &mut lines)?;
        if closed || polled[1].revents != 0 {
            break;
        }
    }
    let reason = lines.reasons.drain(..).next_back();
    Ok(Ran {
        status: child.wait()?,
        reason,
        stderr,
        out,
        lines,
    })
}

/// Passes on what `stderr` holds now to `out`; true once every writer has
/// closed it.
fn pass_on(stderr: &mut File, out: &mut File, lines: &mut Lines) -> std::io::Result<bool> {
    let mut buffer = [0; 1 << 16];
    loop {
        match stderr.read(&mut buffer) {
            Ok(0) => return Ok(true),
            Ok(read) => {
                out.write_all(&buffer[..read])?;
                lines.hear(&buffer[..read]);
            }
            Err(why) if why.kind() == ErrorKind::WouldBlock => return Ok(false),
            Err(why) if why.kind() == ErrorKind::Interrupted => {}
            Err(why) => return Err(why),
        }
    }
}

/// The host's stderr, line by line, for the reason it gave up.
#[derive(Default)]
struct Lines {
    partial: Vec<u8>,
    /// Each give-up heard and not yet taken, oldest first.
    reasons: Vec<String>,
}

impl Lines {
    fn hear(&mut self, bytes: &[u8]) {
        self.partial.extend_from_slice(bytes);
        while let Some(end) = self.partial.iter().position(|&byte| byte == b'\n') {
            let line: Vec<u8> = self.partial.drain(..=end).collect();
            let line = String::from_utf8_lossy(&line[..end]);
            // A journal priority, as `<3>`, may come first.
            let text = match line.strip_prefix('<').and_then(|rest| rest.split_once('>')) {
                Some((priority, text)) if priority.bytes().all(|b| b.is_ascii_digit()) => text,
                _ => &line,
            };
            if let Some(why) = text.strip_prefix(GAVE_UP) {
                self.reasons.push(why.to_string());
            }
        }
    }
}

/// The notification's summary and body for the app `name` whose host ended
/// with `status`, having said `reason`; `None` when it ended well.
pub fn failure(name: &str, status: ExitStatus, reason: Option<&str>) -> Option<(String, String)> {
    if status.success() {
        return None;
    }
    Some(match (reason, status.code(), status.signal()) {
        (Some(why), _, _) => (format!("{name} couldn't open"), why.to_string()),
        (None, Some(code), _) => (
            format!("{name} stopped"),
            format!("It exited with status {code}."),
        ),
        (None, None, signal) => (
            format!("{name} stopped"),
            format!(
                "It was killed by signal {}.",
                signal.expect("a process that didn't exit was killed by a signal")
            ),
        ),
    })
}

fn set_nonblocking(fd: BorrowedFd, nonblocking: bool) -> std::io::Result<()> {
    // SAFETY: F_GETFL and F_SETFL read and set a live fd's status flags.
    let flags = unsafe { libc::fcntl(fd.as_raw_fd(), libc::F_GETFL) };
    if flags < 0 {
        return Err(std::io::Error::last_os_error());
    }
    let flags = match nonblocking {
        true => flags | libc::O_NONBLOCK,
        false => flags & !libc::O_NONBLOCK,
    };
    // SAFETY: as above.
    match unsafe { libc::fcntl(fd.as_raw_fd(), libc::F_SETFL, flags) } {
        0 => Ok(()),
        _ => Err(std::io::Error::last_os_error()),
    }
}

fn fstat(fd: BorrowedFd) -> std::io::Result<libc::stat> {
    // SAFETY: `stat` is plain data that `fstat` fills in.
    let mut stat: libc::stat = unsafe { std::mem::zeroed() };
    // SAFETY: `fd` is live, and `stat` is a valid place to write.
    match unsafe { libc::fstat(fd.as_raw_fd(), &mut stat) } {
        0 => Ok(stat),
        _ => Err(std::io::Error::last_os_error()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A file `run` writes to, and the end its output is read back from.
    fn output() -> (File, File) {
        let (read, write) = std::io::pipe().expect("a pipe");
        (
            File::from(std::os::fd::OwnedFd::from(write)),
            File::from(std::os::fd::OwnedFd::from(read)),
        )
    }

    fn sh(script: &str) -> Command {
        let mut command = Command::new("sh");
        command.args(["-c", script]);
        command
    }

    #[test]
    fn keeps_why_the_host_gave_up_and_passes_on_every_line() {
        let (out, mut read) = output();
        let ran = run(
            &mut sh(
                "echo starting >&2; echo '<3>electron-host: gave up: Signal needs Node' >&2; \
                     echo '<3>electron-host: later' >&2; exit 1",
            ),
            out,
            false,
        )
        .expect("it runs");
        assert_eq!(ran.status.code(), Some(1));
        assert_eq!(ran.reason.as_deref(), Some("Signal needs Node"));
        ran.pass_on_the_rest(|_| {}).expect("it passes on the rest");
        let mut said = String::new();
        read.read_to_string(&mut said).expect("it reads");
        assert_eq!(
            said,
            "starting\n<3>electron-host: gave up: Signal needs Node\n<3>electron-host: later\n"
        );
    }

    #[test]
    fn returns_when_the_host_exits_though_its_children_keep_its_stderr() {
        let (out, _read) = output();
        let mut host =
            sh("sleep 60 & echo $!; echo 'electron-host: gave up: no engine' >&2; exit 1");
        let stdout = tempfile::NamedTempFile::new().expect("a file");
        host.stdout(stdout.reopen().expect("it reopens"));
        let ran = run(&mut host, out, false).expect("it runs");
        assert_eq!(ran.reason.as_deref(), Some("no engine"));
        let child = std::fs::read_to_string(stdout.path()).expect("the child's pid");
        let killed = Command::new("kill")
            .arg(child.trim())
            .status()
            .expect("kill runs");
        assert!(killed.success(), "the host's child was still running");
    }

    #[test]
    fn hears_a_relaunched_host_give_up_after_the_first_exits() {
        let (out, _read) = output();
        let ran = run(
            &mut sh("(sleep 0.1; echo 'electron-host: gave up: again' >&2) & exit 0"),
            out,
            false,
        )
        .expect("it runs");
        assert_eq!(ran.reason, None);
        let mut heard = Vec::new();
        ran.pass_on_the_rest(|why| heard.push(why.to_string()))
            .expect("it passes on the rest");
        assert_eq!(heard, ["again"]);
    }

    #[test]
    fn names_the_journal_stream_the_host_writes_to() {
        let (out, mut read) = output();
        run(
            &mut sh(
                r#"[ "$JOURNAL_STREAM" = "$(stat -L -c %d:%i /proc/self/fd/2)" ] && echo same >&2"#,
            ),
            out,
            true,
        )
        .expect("it runs")
        .pass_on_the_rest(|_| {})
        .expect("it passes on the rest");
        let mut said = String::new();
        read.read_to_string(&mut said).expect("it reads");
        assert_eq!(said, "same\n");
    }

    #[test]
    fn says_why_an_app_couldnt_open() {
        assert_eq!(
            failure(
                "Signal",
                ExitStatus::from_raw(1 << 8),
                Some("Signal needs Node")
            ),
            Some((
                "Signal couldn't open".to_string(),
                "Signal needs Node".to_string()
            ))
        );
    }

    #[test]
    fn says_how_an_app_stopped_without_a_reason() {
        assert_eq!(
            failure("Slack", ExitStatus::from_raw(2 << 8), None),
            Some((
                "Slack stopped".to_string(),
                "It exited with status 2.".to_string()
            ))
        );
        assert_eq!(
            failure("Slack", ExitStatus::from_raw(libc::SIGSEGV), None),
            Some((
                "Slack stopped".to_string(),
                "It was killed by signal 11.".to_string()
            ))
        );
    }

    #[test]
    fn says_nothing_of_an_app_that_ended_well() {
        assert_eq!(failure("Slack", ExitStatus::from_raw(0), None), None);
    }
}

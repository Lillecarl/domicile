//! Screen recording's encoder: `domicile-recorder`, run from beside the
//! compositor's own binary. The recording itself is
//! `domicile_portal_screencast::recording`; the compositor starts the process
//! so the portal crates start none.

use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Arc;
use std::thread;

use domicile_host::sessions;
use domicile_portal_screencast::recording::{Recorder, StartRecorder};
use tracing::debug;

/// The recorder's binary, beside the compositor's.
const RECORDER: &str = "domicile-recorder";

/// `Recordings::start` running `domicile-recorder` from beside the
/// compositor. Never from the `PATH`: the recorder sees the screen, so it is
/// the one built with the compositor or none.
pub fn beside_the_compositor() -> StartRecorder {
    Arc::new(|recorded, died| {
        let binary = std::env::current_exe()
            .map_err(|why| format!("cannot find the compositor's own binary: {why}"))?
            .parent()
            .map(|dir| dir.join(RECORDER))
            .ok_or("the compositor's binary has no directory")?;
        let mut command = Command::new(&binary);
        // Away from the compositor's tty; see `domicile_host::sessions`.
        sessions::in_its_own_session(&mut command);
        command.arg("--video").arg(recorded.video.to_string());
        if let Some(sound) = &recorded.sound {
            command.arg("--sound").arg(sound);
        }
        let mut child = command
            .arg(&recorded.file)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|why| format!("{} did not run: {why}", binary.display()))?;
        let stdin = child.stdin.take().expect("its stdin is piped");
        let mut lines = BufReader::new(child.stdout.take().expect("its stdout is piped")).lines();
        // It says so once its pipeline plays, or exits saying why not.
        match lines
            .next()
            .and_then(Result::ok)
            .as_deref()
            .and_then(started)
        {
            Some(encoder) => debug!(encoder, "the recorder started"),
            None => {
                return Err(match child.wait() {
                    Ok(status) => format!("it {status}"),
                    Err(why) => why.to_string(),
                })
            }
        }
        thread::spawn(move || {
            lines.for_each(drop);
            died("the recorder exited".into());
        });
        Ok(Box::new(Process { child, stdin }) as Box<dyn Recorder>)
    })
}

/// The encoder the recorder's first line names, when it is the line saying
/// it started: `recording with <encoder>`.
fn started(line: &str) -> Option<&str> {
    line.strip_prefix("recording with ")
}

/// `domicile-recorder`, which takes its commands on stdin.
struct Process {
    child: Child,
    stdin: ChildStdin,
}

impl Process {
    fn tell(&mut self, command: &str) -> Result<(), String> {
        writeln!(self.stdin, "{command}").map_err(|why| why.to_string())
    }
}

impl Recorder for Process {
    fn pause(&mut self) -> Result<(), String> {
        self.tell("pause")
    }

    fn resume(&mut self) -> Result<(), String> {
        self.tell("resume")
    }

    fn finish(mut self: Box<Self>) -> Result<(), String> {
        // Already gone when it failed; `wait` says how.
        let _ = self.tell("stop");
        let Process { mut child, stdin } = *self;
        drop(stdin);
        match child.wait() {
            Ok(status) if status.success() => Ok(()),
            Ok(status) => Err(format!("the recorder {status}")),
            Err(why) => Err(why.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_recorder_says_it_started_with_its_encoder() {
        assert_eq!(started("recording with Gpu(Av1)"), Some("Gpu(Av1)"));
        assert_eq!(started("recording"), None);
        assert_eq!(started("no VA-API"), None);
    }
}

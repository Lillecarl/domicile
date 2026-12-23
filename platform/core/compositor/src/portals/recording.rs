//! Screen recording's encoder: `domicile-recorder`, run from beside the
//! compositor's own binary. The recording itself is
//! `domicile_portal_screencast::recording`; the compositor starts the process
//! so the portal crates start none.

use std::ffi::OsString;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Arc;
use std::thread;

use domicile_host::{open_files, sessions};
use domicile_portal_screencast::recording::{Encoder, Recorded, Recorder, StartRecorder};
use tracing::debug;

/// The recorder's binary, beside the compositor's.
const RECORDER: &str = "domicile-recorder";

/// `Recordings::start` running `domicile-recorder` from beside the
/// compositor.
pub fn beside_the_compositor() -> StartRecorder {
    Arc::new(|recorded, died| {
        let (binary, mut command) = recorder()?;
        let mut child = command
            .args(arguments(recorded))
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

/// The recorder's command line for `recorded`.
fn arguments(recorded: &Recorded) -> Vec<OsString> {
    let mut arguments: Vec<OsString> = vec!["--video".into(), recorded.video.to_string().into()];
    if let Some(sound) = &recorded.sound {
        arguments.extend(["--sound".into(), sound.into()]);
    }
    if let Some(microphone) = &recorded.microphone {
        match &microphone.node {
            Some(node) => arguments.extend(["--microphone".into(), node.into()]),
            None => arguments.push("--default-microphone".into()),
        }
        if microphone.own_track {
            arguments.push("--own-microphone-track".into());
        }
    }
    arguments.push(recorded.file.clone().into());
    arguments
}

/// The encoder the recorder's first line names, when it is the line saying
/// it started: `recording with <encoder>`.
fn started(line: &str) -> Option<&str> {
    line.strip_prefix("recording with ")
}

/// `Recordings::encoder` asking the recorder beside the compositor.
pub fn encoder_beside_the_compositor() -> Arc<dyn Fn() -> Result<Encoder, String> + Send + Sync> {
    Arc::new(|| {
        let (binary, mut command) = recorder()?;
        let output = command
            .arg("--encoder")
            .stderr(Stdio::inherit())
            .output()
            .map_err(|why| format!("{} did not run: {why}", binary.display()))?;
        let line = String::from_utf8_lossy(&output.stdout);
        match encoder(line.trim()) {
            Some(encoder) if output.status.success() => Ok(encoder),
            _ => Err(format!("it {} and said {line:?}", output.status)),
        }
    })
}

/// A command running the recorder's binary, beside the compositor's, and
/// that binary. Never from the `PATH`: the recorder sees the screen, so it is
/// the one built with the compositor or none.
fn recorder() -> Result<(PathBuf, Command), String> {
    let binary = std::env::current_exe()
        .map_err(|why| format!("cannot find the compositor's own binary: {why}"))?
        .parent()
        .map(|dir| dir.join(RECORDER))
        .ok_or("the compositor's binary has no directory")?;
    let mut command = Command::new(&binary);
    // Away from the compositor's tty; see `domicile_host::sessions`.
    sessions::in_its_own_session(&mut command);
    open_files::as_started_with(&mut command);
    Ok((binary, command))
}

/// The encoder `--encoder`'s `line` names.
fn encoder(line: &str) -> Option<Encoder> {
    match line {
        "Cpu" => Some(Encoder::Cpu),
        _ if line.starts_with("Gpu(") && line.ends_with(')') => Some(Encoder::Gpu),
        _ => None,
    }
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
    use domicile_protocol::RecordMicrophone;

    #[test]
    fn the_recorder_is_told_its_nodes_microphone_and_file() {
        let recorded = |microphone| Recorded {
            video: 42,
            sound: Some("domicile-sound-desk".into()),
            microphone,
            file: "/tmp/a.webm".into(),
        };

        assert_eq!(
            arguments(&recorded(None)),
            [
                "--video",
                "42",
                "--sound",
                "domicile-sound-desk",
                "/tmp/a.webm"
            ]
        );
        assert_eq!(
            arguments(&recorded(Some(RecordMicrophone {
                node: Some("alsa_input.usb-mic".into()),
                own_track: false,
            }))),
            [
                "--video",
                "42",
                "--sound",
                "domicile-sound-desk",
                "--microphone",
                "alsa_input.usb-mic",
                "/tmp/a.webm"
            ]
        );
        assert_eq!(
            arguments(&recorded(Some(RecordMicrophone {
                node: None,
                own_track: true,
            })))[4..],
            [
                "--default-microphone",
                "--own-microphone-track",
                "/tmp/a.webm"
            ]
        );
    }

    #[test]
    fn the_recorder_names_a_gpu_or_the_cpu() {
        assert_eq!(encoder("Gpu(Av1)"), Some(Encoder::Gpu));
        assert_eq!(encoder("Cpu"), Some(Encoder::Cpu));
        assert_eq!(encoder("Gpu"), None);
        assert_eq!(encoder("no VA-API"), None);
    }

    #[test]
    fn the_recorder_says_it_started_with_its_encoder() {
        assert_eq!(started("recording with Gpu(Av1)"), Some("Gpu(Av1)"));
        assert_eq!(started("recording"), None);
        assert_eq!(started("no VA-API"), None);
    }
}

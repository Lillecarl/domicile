//! `domicile-recorder --video <node> [--sound <node>] [--microphone <node> |
//! --default-microphone [--own-microphone-track]] <file.webm>`: records a
//! screen cast until stdin says `stop` or closes. `domicile-recorder
//! --encoder` prints the encoder a recording would use. See the crate's docs.

#![allow(
    clippy::print_stderr,
    reason = "each line is why the recording failed, for the desktop that ran it"
)]

use std::io::BufRead;
use std::process::ExitCode;
use std::sync::mpsc;
use std::time::Duration;

use domicile_drop_privileges::{drop_privileges, Privilege};
use domicile_recorder::args::{parse, Asked};
use domicile_recorder::command::{self, started, Command};
use domicile_recorder::pipeline::description;
use domicile_recorder::recording::{encoder, Recording};

/// How often the pipeline is checked for errors between commands.
const POLL: Duration = Duration::from_millis(100);

fn main() -> ExitCode {
    let asked = match parse(std::env::args().skip(1)) {
        Ok(asked) => asked,
        Err(usage) => {
            eprintln!("domicile-recorder: {usage}");
            return ExitCode::from(2);
        }
    };
    let encoder = match encoder() {
        Ok(encoder) => encoder,
        Err(why) => {
            eprintln!("domicile-recorder: the recording did not start: {why}");
            return ExitCode::FAILURE;
        }
    };
    let args = match asked {
        Asked::Record(args) => args,
        Asked::Encoder => {
            println!("{}", command::encoder(&encoder));
            return ExitCode::SUCCESS;
        }
    };
    // Once GStreamer has started, which runs a helper to look over its plugins.
    if let Err(why) = drop_privileges(&[Privilege::Network, Privilege::Programs]) {
        eprintln!("domicile-recorder: the recording did not start: {why}");
        return ExitCode::FAILURE;
    }
    let recording = match Recording::start(&description(&args.sources, encoder, &args.file)) {
        Ok(recording) => recording,
        Err(why) => {
            eprintln!("domicile-recorder: the recording did not start: {why}");
            return ExitCode::FAILURE;
        }
    };
    println!("{}", started(&encoder));
    let commands = commands();
    loop {
        match recording.over() {
            Some(Err(why)) => {
                eprintln!("domicile-recorder: the recording failed: {why}");
                return ExitCode::FAILURE;
            }
            Some(Ok(())) => break,
            None => {}
        }
        match commands.recv_timeout(POLL) {
            Ok(Command::Pause) => recording.pause(),
            Ok(Command::Resume) => recording.resume(),
            // A closed stdin means the compositor is gone: keep what was
            // recorded.
            Ok(Command::Stop) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
    }
    match recording.stop() {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("domicile-recorder: the file was not finished: {why}");
            ExitCode::FAILURE
        }
    }
}

/// Stdin's commands, read on a thread of their own. A line that is no
/// command is reported and skipped.
fn commands() -> mpsc::Receiver<Command> {
    let (send, receive) = mpsc::channel();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            match line.parse() {
                Ok(command) => {
                    if send.send(command).is_err() {
                        break;
                    }
                }
                Err(why) => eprintln!("domicile-recorder: {why}"),
            }
        }
    });
    receive
}

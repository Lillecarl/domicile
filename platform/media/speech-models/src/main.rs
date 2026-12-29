//! `domicile-speech-models`: downloads the speech model, and exits once it is
//! here. Each line of stdout is a JSON object; a failure is a line of stderr.
//! It stops when its stdin closes, and the next run goes on from there.

use std::io::{self, Read, Write};
use std::path::Path;
use std::process::ExitCode;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError};
use std::thread;
use std::time::Duration;

use domicile_speech_models::curl;
use domicile_speech_models::install::{held, install};
use domicile_transcribe::model_files::{directory, ModelFile, FILES};
use domicile_xdg::base_dirs::process_env;
use serde::Serialize;
use thiserror::Error;

/// How often a download says how far it is.
const SAYS_EVERY: Duration = Duration::from_millis(250);

/// How far the download is, as the program's stdout says it.
#[derive(Serialize)]
struct Progress {
    held: u64,
    bytes: u64,
}

/// Why a file was not fetched.
#[derive(Debug, Error)]
enum Unfetched {
    #[error("curl: {0}")]
    Curl(#[from] io::Error),
    /// `curl` says why on stderr itself.
    #[error("{0} did not download")]
    Failed(&'static str),
    #[error("stopped")]
    Stopped,
}

fn main() -> ExitCode {
    match download() {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            #[expect(
                clippy::print_stderr,
                reason = "whoever started the program reads why it failed there"
            )]
            {
                eprintln!("domicile-speech-models: {why}");
            }
            ExitCode::FAILURE
        }
    }
}

fn download() -> Result<(), String> {
    let model = directory(&process_env).ok_or("no HOME to keep the speech model in")?;
    let stop = stdin_closes();
    install(&model, &FILES, |file, to| fetch(file, to, &model, &stop))
        .map_err(|why| why.to_string())
}

/// Fetches `file`, saying how far the model is meanwhile.
fn fetch(file: &ModelFile, to: &Path, model: &Path, stop: &Receiver<()>) -> Result<(), Unfetched> {
    let mut curl = curl::fetch(file, to)?;
    loop {
        say(model)?;
        if let Some(ended) = curl.ended()? {
            return if ended.success() {
                Ok(())
            } else {
                Err(Unfetched::Failed(file.name))
            };
        }
        match stop.recv_timeout(SAYS_EVERY) {
            Err(RecvTimeoutError::Timeout) => {}
            Ok(()) | Err(RecvTimeoutError::Disconnected) => {
                return Err(Unfetched::Stopped);
            }
        }
    }
}

/// Disconnects when stdin closes.
fn stdin_closes() -> Receiver<()> {
    let (open, closes) = channel();
    thread::spawn(move || {
        let _open = open;
        io::stdin()
            .lock()
            .read_to_end(&mut Vec::new())
            .expect("stdin can be read to its end");
    });
    closes
}

/// Says how much of the model is here.
fn say(model: &Path) -> io::Result<()> {
    let progress = Progress {
        held: held(model, &FILES)?,
        bytes: FILES.iter().map(|file| file.bytes).sum(),
    };
    let mut stdout = io::stdout().lock();
    serde_json::to_writer(&mut stdout, &progress)?;
    stdout.write_all(b"\n")?;
    stdout.flush()
}

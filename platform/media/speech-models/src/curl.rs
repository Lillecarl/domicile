//! Fetches one of the model's files with `curl`.

use std::io;
use std::path::Path;
use std::process::{Child, Command, ExitStatus, Stdio};

use domicile_transcribe::model_files::ModelFile;

/// Where the files are: the model as sherpa-onnx converted it, at one commit,
/// so what a version of Domicile downloads never changes.
const FROM: &str =
    "https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8/resolve/84b478d541cdbf0c296a7ab5f1e20a6f8f998114";

/// A running `curl`, which ends when this is dropped.
pub struct Curl(Child);

impl Curl {
    /// How it ended, once it has.
    pub fn ended(&mut self) -> io::Result<Option<ExitStatus>> {
        self.0.try_wait()
    }
}

impl Drop for Curl {
    fn drop(&mut self) {
        self.0
            .kill()
            .and_then(|()| self.0.wait())
            .expect("curl ends when it is killed");
    }
}

/// Starts adding the rest of `file` to `to`.
pub fn fetch(file: &ModelFile, to: &Path) -> io::Result<Curl> {
    Command::new("curl")
        // First, or it is not heeded: the user's `.curlrc` can turn off TLS
        // checks.
        .arg("--disable")
        .args(["--fail", "--silent", "--show-error"])
        // A server can't fill the disk.
        .args(["--max-filesize", &file.bytes.to_string()])
        // Hugging Face redirects to the server that holds the file.
        .args(["--location", "--proto", "=https"])
        .args(["--connect-timeout", "20"])
        // A download that stands still for half a minute has failed.
        .args(["--speed-limit", "1", "--speed-time", "30"])
        .args(["--continue-at", "-", "--output"])
        .arg(to)
        .arg(format!("{FROM}/{}", file.name))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .spawn()
        .map(Curl)
}

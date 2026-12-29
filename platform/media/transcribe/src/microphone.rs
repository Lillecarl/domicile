//! The microphone, through PulseAudio's `parec` (PipeWire answers it too), so
//! that turning it off is ending that program and the desktop's sound panel
//! names who is listening.

use std::io::{self, Read};
use std::process::{Child, ChildStdout, Command, Stdio};

use crate::level::RATE;

/// The bytes in a sample.
const BYTES: usize = size_of::<f32>();

/// What `parec` is asked for: this crate's samples, from the default
/// microphone, soon after they are heard.
fn arguments() -> [String; 7] {
    [
        "--raw".into(),
        "--format=float32le".into(),
        format!("--rate={RATE}"),
        "--channels=1".into(),
        "--latency-msec=20".into(),
        "--client-name=Dictation".into(),
        "--stream-name=Dictation".into(),
    ]
}

/// The microphone, on until it is turned off or dropped.
pub struct Microphone(Child);

impl Microphone {
    /// Turns the microphone on. The samples it hears come from [`Samples`].
    pub fn on() -> io::Result<(Self, Samples<ChildStdout>)> {
        let mut parec = Command::new("parec")
            .args(arguments())
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .spawn()?;
        let heard = parec.stdout.take().expect("its stdout is piped");
        Ok((Self(parec), Samples::new(heard)))
    }

    /// Turns the microphone off. What it had heard can still be read.
    pub fn off(&mut self) -> io::Result<()> {
        self.0.kill()?;
        self.0.wait().map(|_| ())
    }
}

impl Drop for Microphone {
    fn drop(&mut self) {
        self.off().expect("parec ends when it is killed");
    }
}

/// The samples in a stream of little-endian floats, as each read gives them.
pub struct Samples<R> {
    from: R,
    /// Bytes of a sample whose rest is still to come.
    part: Vec<u8>,
}

impl<R: Read> Samples<R> {
    pub fn new(from: R) -> Self {
        Self {
            from,
            part: Vec::new(),
        }
    }
}

impl<R: Read> Iterator for Samples<R> {
    type Item = io::Result<Vec<f32>>;

    fn next(&mut self) -> Option<Self::Item> {
        let mut read = [0; 4096];
        let count = match self.from.read(&mut read) {
            Ok(0) => return None,
            Ok(count) => count,
            Err(why) => return Some(Err(why)),
        };
        self.part.extend_from_slice(&read[..count]);
        let whole = self.part.len() / BYTES * BYTES;
        let bytes: Vec<u8> = self.part.drain(..whole).collect();
        let (samples, _) = bytes.as_chunks();
        let samples = samples.iter().copied().map(f32::from_le_bytes).collect();
        Some(Ok(samples))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Gives `chunks` one read each.
    struct Reads(Vec<Vec<u8>>);

    impl Read for Reads {
        fn read(&mut self, into: &mut [u8]) -> io::Result<usize> {
            if self.0.is_empty() {
                return Ok(0);
            }
            let chunk = self.0.remove(0);
            into[..chunk.len()].copy_from_slice(&chunk);
            Ok(chunk.len())
        }
    }

    #[test]
    fn a_sample_split_between_reads_is_whole() {
        let bytes: Vec<u8> = [0.25_f32, -0.5, 1.0]
            .iter()
            .flat_map(|sample| sample.to_le_bytes())
            .collect();
        let reads = Reads(vec![bytes[..6].to_vec(), bytes[6..].to_vec()]);
        let heard: Vec<f32> = Samples::new(reads)
            .flat_map(|read| read.expect("a read"))
            .collect();
        assert_eq!(heard, vec![0.25, -0.5, 1.0]);
    }
}

//! Speech to text on this computer. `domicile-transcribe` records the microphone
//! until it is told to stop, then says what it heard. It uses no network:
//! `domicile-speech-models` downloads the model it runs.
//!
//! Whoever starts it reads one [`message::Message`] a line on its stdout and
//! writes one [`message::Command`] a line to its stdin. See `docs/SPEECH.md`.

pub mod level;
pub mod listening;
pub mod message;
pub mod microphone;
pub mod model_files;
pub mod parakeet;
pub mod pieces;
pub mod spectrogram;
pub mod transducer;
pub mod vocabulary;

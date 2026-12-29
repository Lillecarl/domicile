//! Downloads the model `domicile-transcribe` runs. A program of its own, so the
//! one that hears the microphone never uses the network. See
//! `docs/SPEECH.md`.

pub mod curl;
pub mod install;

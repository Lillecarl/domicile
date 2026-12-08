//! Records a screen cast to a WebM file: the cast's video node and, when it
//! has one, its sound node, from PipeWire, with a microphone when asked.
//!
//! The compositor starts `domicile-recorder` for each screen recording and
//! controls it over stdin, one [`Command`] a line. A pause leaves what
//! is captured until the resume out of the file, with no gap
//! ([`timeline`]).
//! See `docs/PORTALS.md`.

pub mod args;
pub mod command;
pub mod pipeline;
pub mod recording;
pub mod stamps;
pub mod timeline;

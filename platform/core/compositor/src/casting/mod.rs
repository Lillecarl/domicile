//! Screen casting: PipeWire video streams of windows, monitors and regions.
//!
//! `domicile_casting::Casting` is the handle the portals call. It starts a
//! stream of a `Source`, reports the stream's PipeWire node, and reports when
//! it ends. This module answers its requests.
//!
//! Three threads take part:
//!
//! - The caller's, which may be any. `Casting` only queues requests.
//! - The Wayland thread, which owns the windows and the engine. It routes
//!   each request, checks the source exists, and fills stream buffers from
//!   the window's committed buffers or the engine's display captures (see
//!   [`streams`]).
//! - The PipeWire thread, which owns the streams, their buffers and the
//!   negotiation (see [`producer`]). It lends empty buffers to the Wayland
//!   thread and queues the ones it fills.
//!
//! Neither thread waits on the other: both directions are queues. See
//! `docs/PORTALS.md`.
//!
//! A monitor or region is filled from the engine's display captures; see
//! [`captures`] and [`region`]. `Casting::list` lists what can be cast as
//! `Candidate`s. A shot of the whole desk, for the Screenshot portal, draws
//! from the same captures; see [`shots`].

mod audio;
mod captured;
mod captures;
mod cursor;
mod gpu;
mod lifecycle;
pub(crate) mod memory;
mod negotiation;
mod pacing;
mod paint;
mod params;
mod producer;
mod region;
mod shm_copy;
mod shots;
mod streams;
mod test_pattern;

pub use audio::Heard;
pub use captures::Capturer;
pub use cursor::Sprite;
pub use negotiation::{Offered, Pixel, MAX_FRAMERATE};
pub use producer::{fourcc, BufferId, StreamFormat, Target, ToPipewire, ToWayland};
pub use region::Screen;
pub use shots::Shown;
pub use streams::{Committed, Gpu, Over, Remapped, Streams};
pub use test_pattern::TestPattern;

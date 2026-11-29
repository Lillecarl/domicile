//! How a desk's processes say a line. On a terminal or in a file a line is
//! written as it was said; when stderr is the journal it carries the
//! priority journald reads ([`journal`]). A line shows at the levels
//! `domicile set-log-level` sets: errors always, the rest when their
//! subsystem, or everything, is turned up. See `docs/LOGGING.md` and
//! `docs/guidelines/LOGGING.md`.
//!
//! [`desk`] says lines for a process the desktop starts but does not set the
//! levels of.

pub mod desk;
pub mod journal;

use domicile_protocol::{LogLevel, LogLevels, Subsystem};

use crate::journal::Priority;

/// `said` as written to stderr: with its priority on the journal.
pub fn line(level: LogLevel, said: &str, journal: bool) -> String {
    match journal {
        true => format!("<{}>domicile: {said}", Priority::of(level) as u8),
        false => format!("domicile: {said}"),
    }
}

/// Whether a line at `level` shows under `threshold`.
pub fn shown(level: LogLevel, threshold: LogLevel) -> bool {
    level <= threshold
}

/// The most verbose level `subsystem` shows under `levels`: its own, else
/// everything's, else errors.
pub fn threshold_of(subsystem: Subsystem, levels: &LogLevels) -> LogLevel {
    levels
        .subsystems
        .get(&subsystem)
        .copied()
        .or(levels.all)
        .unwrap_or(LogLevel::Error)
}

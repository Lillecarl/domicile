//! The launcher's own messages: leveled like every part's, quiet but for
//! errors unless `domicile set-log-level` turns the session up. On the
//! journal each line carries its priority as a `<N>` prefix, which journald
//! reads off the stream. See `docs/LOGGING.md`.

use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::OnceLock;

use domicile_protocol::{LogLevel, LogLevels, Subsystem};

use domicile_log::journal::{stderr_is_the_journal, Priority};
use domicile_log::{line, shown, threshold_of};

/// The most verbose level the launcher shows under `levels`: the session's,
/// else everything's, else errors.
pub fn threshold(levels: &LogLevels) -> LogLevel {
    threshold_of(Subsystem::Session, levels)
}

/// The running launcher's threshold, as [`LogLevel`]'s position.
static THRESHOLD: AtomicU8 = AtomicU8::new(0);

/// Shows the launcher's messages at `levels` from now on.
pub fn set(levels: &LogLevels) {
    THRESHOLD.store(threshold(levels) as u8, Ordering::Relaxed);
}

/// Writes `said` at `level` to stderr, if it shows.
pub fn say(level: LogLevel, said: &str) {
    let threshold = LEVELS[usize::from(THRESHOLD.load(Ordering::Relaxed))];
    if !shown(level, threshold) {
        return;
    }
    static JOURNAL: OnceLock<bool> = OnceLock::new();
    let journal = *JOURNAL.get_or_init(stderr_is_the_journal);
    // Nowhere is left to say a failed write.
    let _ = crate::component_log::write_whole(&mut std::io::stderr(), &line(level, said, journal));
    crate::recent_log::keep(crate::recent_log::Said {
        at: crate::recent_log::now(),
        identifier: "domicile".to_string(),
        priority: Priority::of(level),
        message: said.to_string(),
    });
}

/// Every level, in [`LogLevel`]'s order.
const LEVELS: [LogLevel; 5] = [
    LogLevel::Error,
    LogLevel::Warn,
    LogLevel::Info,
    LogLevel::Debug,
    LogLevel::Trace,
];

/// [`say`] at [`LogLevel::Error`].
pub fn error(said: &str) {
    say(LogLevel::Error, said);
}

/// [`say`] at [`LogLevel::Warn`].
pub fn warn(said: &str) {
    say(LogLevel::Warn, said);
}

/// [`say`] at [`LogLevel::Info`].
pub fn info(said: &str) {
    say(LogLevel::Info, said);
}

/// [`say`] at [`LogLevel::Debug`].
pub fn debug(said: &str) {
    say(LogLevel::Debug, said);
}

/// Whether a message at `level` would show now, so a costly one is built
/// only when it will be said.
pub fn showing(level: LogLevel) -> bool {
    shown(
        level,
        LEVELS[usize::from(THRESHOLD.load(Ordering::Relaxed))],
    )
}

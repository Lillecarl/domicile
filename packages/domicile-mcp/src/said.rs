//! Where the server's own messages go. The `domicile` binary sends them
//! through the desktop's log levels (`domicile_launch::desk_log`), which this
//! crate cannot reach; see [`say_through`].

use std::io::Write;
use std::sync::OnceLock;

use domicile_protocol::{LogLevel, Subsystem};

/// Says a line at a level for a subsystem.
pub type Say = fn(Subsystem, LogLevel, &str);

static SAY: OnceLock<Say> = OnceLock::new();

/// Sends the server's messages through `say` from now on. The first call
/// wins; a binary calls it once, before serving.
pub fn say_through(say: Say) {
    // A second call changes nothing: the binary set its logger already.
    let _ = SAY.set(say);
}

/// Says `said` through what [`say_through`] set, or straight to stderr when
/// nothing was set, as in tests.
pub(crate) fn say(subsystem: Subsystem, level: LogLevel, said: &str) {
    match SAY.get() {
        Some(say) => say(subsystem, level, said),
        // Nowhere is left to say a failed write.
        None => {
            let _ = writeln!(std::io::stderr(), "{said}");
        }
    }
}

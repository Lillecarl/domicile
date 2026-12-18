//! Detects that a new engine replaced the one this compositor joined.
//!
//! An engine says its browser went away with the C ABI's `disconnected`
//! callback (`domicile_engine.h`). An older engine has none and just goes
//! silent, so the compositor also compares the pid of the process that dials
//! each shell control channel. The browser process dials it (see
//! `platform/core/engine/src/components/domicile/browser/control_channel.h`),
//! and `SO_PEERCRED` gives a pid the page cannot fake.
//!
//! - `domicile load-shell` and extra pages (one per CRTC) come from the same
//!   browser, so they keep the same pid and do not trigger a rejoin.
//! - The engine dialed at startup is known by its pid from the start
//!   (`domicile_engine_browser_pid`, read off the broker socket), not from its
//!   first page. A browser can die before its broker answers and before its
//!   page says hello: it never says `disconnected` then, and the restarted
//!   engine's first hello is the only sign. With no pid to compare, that hello
//!   read as the dialed engine's and the desktop stayed black.
//! - Missing a new engine leaves every window blank for good, while a needless
//!   rejoin only re-brokers sinks and re-imports buffers (see
//!   `EngineSession::reconnect`). The pid errs toward rejoining.
//!
//! See "Crashes are recovered" in
//! `docs/architecture/THE-DOMICILE-BINARY.md`.

/// Whether the page saying hello comes from a different engine than the one
/// this compositor joined.
///
/// `joined` is the pid of the browser dialed, or that served the last hello;
/// `None` when neither gave one, as an older engine's dial does not. `saying_hello` is `None` when the kernel gave no credential; that
/// counts as the same engine, so a missing pid never takes windows down.
/// `disconnected`: the joined engine said its browser went away, which settles
/// it whatever the pids say.
pub fn another_engine(joined: Option<i32>, saying_hello: Option<i32>, disconnected: bool) -> bool {
    disconnected
        || match (joined, saying_hello) {
            (Some(joined), Some(saying_hello)) => joined != saying_hello,
            _ => false,
        }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_is_the_engine_dialed_when_an_older_engine_named_no_pid() {
        assert!(!another_engine(None, Some(4321), false));
    }

    #[test]
    fn a_page_the_same_browser_reloaded_is_the_same_engine() {
        // `domicile load-shell`: a new control channel from the same browser.
        assert!(!another_engine(Some(4321), Some(4321), false));
    }

    #[test]
    fn a_page_another_browser_is_serving_is_another_engine() {
        assert!(another_engine(Some(4321), Some(4322), false));
    }

    #[test]
    fn a_credential_the_kernel_would_not_give_is_not_an_engine_that_changed() {
        assert!(!another_engine(Some(4321), None, false));
    }

    #[test]
    fn a_page_after_the_engine_hung_up_is_another_engine_whatever_its_pid() {
        // A reused pid, or no credential at all.
        assert!(another_engine(Some(4321), Some(4321), true));
        assert!(another_engine(Some(4321), None, true));
    }
}

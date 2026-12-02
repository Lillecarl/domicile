//! Development switches: environment variables that start a cast without the
//! ScreenCast portal (`DOMICILE_CAST_*`) or probe what the engine draws
//! (`DOMICILE_SPIKE_*`), for the guards, the e2e tests and
//! docs/contributing/COMPOSITOR-DEBUGGING.md.
//!
//! A cast without the portal skips the user's choice of what to share, so a
//! release build, which is what ships, has none of them: [`dev_switch`] never
//! reads its variable there.

/// What `read` reads from a development switch, in a debug build. A release
/// build never calls it, so the switch is never read and its code is left out.
pub fn dev_switch<T>(read: impl FnOnce() -> Option<T>) -> Option<T> {
    if cfg!(debug_assertions) {
        read()
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::dev_switch;

    #[test]
    fn reads_a_switch_only_in_a_debug_build() {
        assert_eq!(dev_switch(|| Some(1)), cfg!(debug_assertions).then_some(1));
    }
}

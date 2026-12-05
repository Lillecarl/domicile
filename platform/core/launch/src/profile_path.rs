//! Locates the engine's persistent profile, in Domicile's state directory
//! ([`domicile_xdg::base_dirs::domicile_state`]).
//!
//! `$XDG_STATE_HOME/domicile/profile`, falling back to
//! `~/.local/state/domicile/profile`. Cookies and logins are state in the XDG
//! sense: worth keeping, but not configuration.
//!
//! The environment is passed in, as in [`crate::config_path`], so tests can
//! supply it.

use std::path::PathBuf;

use domicile_xdg::base_dirs::domicile_state;

/// The profile, passed to Chromium as `--user-data-dir`.
const PROFILE: &str = "profile";

/// Returns the user's engine profile directory.
///
/// `None` when neither `HOME` nor `XDG_STATE_HOME` is set. We don't invent a
/// place to store logins.
pub fn profile_directory(env: &dyn Fn(&str) -> Option<String>) -> Option<PathBuf> {
    domicile_state(env).map(|directory| directory.join(PROFILE))
}

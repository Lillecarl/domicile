//! The XDG data directories, where tray icons are installed.

use std::path::PathBuf;

use crate::base_dirs::{home, search_path, BaseDir};

/// The spec's default for an unset or empty `XDG_DATA_DIRS`.
const DEFAULT_DATA_DIRS: &str = "/usr/local/share:/usr/share";

/// The XDG data directories, highest priority first: the data home, then
/// `XDG_DATA_DIRS`, from the environment `env` gives. Without a data home,
/// it is left out.
pub fn data_dirs(env: &dyn Fn(&str) -> Option<String>) -> Vec<PathBuf> {
    home(BaseDir::Data, env)
        .into_iter()
        .chain(search_path("XDG_DATA_DIRS", DEFAULT_DATA_DIRS, env))
        .collect()
}

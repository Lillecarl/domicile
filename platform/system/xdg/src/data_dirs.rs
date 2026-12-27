//! The XDG data directories, where icons and cursor themes are installed.

use std::path::{Path, PathBuf};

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

/// Where cursor themes are looked up, highest priority first, as the engine
/// that draws the pointer does (`XCursorSearchPath` in `xcursor_theme.cc`):
/// `XCURSOR_PATH` alone when it is set, else `icons` under the data home,
/// `~/.icons`, then `icons` under each of `XDG_DATA_DIRS`.
pub fn cursor_dirs(env: &dyn Fn(&str) -> Option<String>) -> Vec<PathBuf> {
    let user_home = env("HOME")
        .map(PathBuf::from)
        .filter(|home| home.is_absolute());
    if let Some(path) = env("XCURSOR_PATH").filter(|path| !path.is_empty()) {
        return path
            .split(':')
            .map(str::trim_ascii)
            .filter(|dir| !dir.is_empty())
            .filter_map(|dir| under_home(dir, user_home.as_deref()))
            .collect();
    }
    let icons = |dir: PathBuf| dir.join("icons");
    home(BaseDir::Data, env)
        .map(icons)
        .into_iter()
        .chain(user_home.map(|home| home.join(".icons")))
        .chain(
            search_path("XDG_DATA_DIRS", DEFAULT_DATA_DIRS, env)
                .into_iter()
                .map(icons),
        )
        .collect()
}

/// `dir` with a leading `~` or `~/` as `home`, or `None` when it needs a home
/// and there is none.
fn under_home(dir: &str, home: Option<&Path>) -> Option<PathBuf> {
    if dir == "~" {
        return home.map(Path::to_path_buf);
    }
    match dir.strip_prefix("~/") {
        // A second `/` would make `join` drop the home.
        Some(rest) => home.map(|home| home.join(rest.trim_start_matches('/'))),
        None => Some(PathBuf::from(dir)),
    }
}

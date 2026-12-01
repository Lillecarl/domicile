//! Which application opens a MIME type or URL scheme, per the XDG MIME
//! Applications spec: `mimeapps.list` defaults first, then entries that
//! declare the type in `MimeType`.
//!
//! The email portal opens `mailto:` URLs with this, and a press on a
//! notification starts its application with it. Read on each call, so a
//! changed default takes effect without a watch.

use std::fs;
use std::path::PathBuf;

use crate::base_dirs::{home, search_path, BaseDir};
use crate::desktop_entry::{installed, DesktopEntry};

/// The spec's default for an unset or empty `XDG_CONFIG_DIRS`.
const DEFAULT_CONFIG_DIRS: &str = "/etc/xdg";

/// An application that opens a type.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Handler {
    /// Its desktop file id.
    pub id: String,
    entry: DesktopEntry,
    /// The desk's terminal, which a `Terminal=true` entry runs in.
    terminal: Option<Vec<String>>,
}

impl Handler {
    /// The argv that opens `url`, or `None` if its `Exec` is malformed. See
    /// [`DesktopEntry::url_command`].
    pub fn command(&self, url: &str) -> Option<Vec<String>> {
        self.entry.url_command(url, self.terminal.as_deref())
    }

    /// The argv that opens the local file `path`, or `None` if its `Exec` is
    /// malformed. See [`DesktopEntry::file_command`].
    pub fn file_command(&self, path: &str) -> Option<Vec<String>> {
        self.entry.file_command(path, self.terminal.as_deref())
    }

    /// Its entry.
    pub fn entry(&self) -> &DesktopEntry {
        &self.entry
    }
}

/// The `mimeapps.list` files, highest priority first: under the config
/// home, then `XDG_CONFIG_DIRS`, from the environment `env` gives, then
/// `application_dirs`, the `applications/` under each of
/// [`crate::data_dirs::data_dirs`]. Each directory offers
/// `<desktop>-mimeapps.list` before `mimeapps.list`.
pub fn lists(
    env: &dyn Fn(&str) -> Option<String>,
    application_dirs: &[PathBuf],
    desktop: &str,
) -> Vec<PathBuf> {
    let ours = format!("{desktop}-mimeapps.list");
    home(BaseDir::Config, env)
        .into_iter()
        .chain(search_path("XDG_CONFIG_DIRS", DEFAULT_CONFIG_DIRS, env))
        .chain(application_dirs.iter().cloned())
        .flat_map(|dir| [dir.join(&ours), dir.join("mimeapps.list")])
        .collect()
}

/// The application that opens a type, or `None` if none is installed.
///
/// `mimes` is the type, then its supertypes nearest first (see
/// [`crate::shared_mime_info::supertypes`]).
///
/// - Type by type, the first installed id under `[Default Applications]` in
///   `lists`. Unlike GIO, every type's defaults come before any type's
///   associations, so a user's `text/plain` default beats an app that only
///   declares `text/markdown`.
/// - Then type by type, as GIO does: each list's `[Added Associations]` ids,
///   highest priority first, then entries by id whose `MimeType` names it.
///   An id `[Removed Associations]` lists for the type, or for one before it,
///   is skipped, unless a list of higher priority added it.
///
/// Entries come from `application_dirs`. A `Terminal` entry runs in
/// `terminal`, the desk's (see [`crate::desk_terminal`]), and is skipped when
/// there is none to run it in. Unreadable lists are skipped, as the spec says.
pub fn default_handler(
    mimes: &[&str],
    lists: &[PathBuf],
    application_dirs: &[PathBuf],
    terminal: Option<&[String]>,
) -> Option<Handler> {
    let lists: Vec<String> = lists
        .iter()
        .filter_map(|list| fs::read_to_string(list).ok())
        .collect();
    let named = |group: &str, mime: &str| -> Vec<String> {
        lists
            .iter()
            .flat_map(|list| listed(list, group, mime))
            .collect()
    };
    let installed: Vec<DesktopEntry> = installed(application_dirs)
        .into_iter()
        .filter(|found| !found.terminal || terminal.is_some())
        .collect();
    let mut ids: Vec<String> = mimes
        .iter()
        .flat_map(|mime| named("[Default Applications]", mime))
        .collect();
    let mut removed = Vec::new();
    for mime in mimes {
        for list in &lists {
            let added = listed(list, "[Added Associations]", mime);
            ids.extend(added.into_iter().filter(|id| !removed.contains(id)));
            removed.extend(listed(list, "[Removed Associations]", mime));
        }
        ids.extend(
            installed
                .iter()
                .filter(|found| found.declares(mime) && !removed.contains(&found.id))
                .map(|found| found.id.clone()),
        );
    }
    ids.iter().find_map(|id| {
        installed
            .iter()
            .find(|found| found.id == *id)
            .map(|found| Handler {
                id: found.id.clone(),
                entry: found.clone(),
                terminal: terminal.map(<[String]>::to_vec),
            })
    })
}

/// The desktop file ids `lists` set as `mime`'s default under
/// `[Default Applications]`, most preferred first. Unreadable lists are
/// skipped, as the spec says.
pub fn defaults(mime: &str, lists: &[PathBuf]) -> Vec<String> {
    lists
        .iter()
        .filter_map(|list| fs::read_to_string(list).ok())
        .flat_map(|list| listed(&list, "[Default Applications]", mime))
        .collect()
}

/// The argv that starts the application whose desktop file id is `name` plus
/// `.desktop`, or `None` if none under `application_dirs` is usable.
///
/// A notification's `desktop-entry` hint names its application this way. Field
/// codes are dropped: it opens no file or URL. A `Terminal` entry runs in
/// `terminal`, if the desk has one.
pub fn launch_command(
    name: &str,
    application_dirs: &[PathBuf],
    terminal: Option<&[String]>,
) -> Option<Vec<String>> {
    let id = format!("{name}.desktop");
    installed(application_dirs)
        .into_iter()
        .find(|found| found.id == id)
        .and_then(|found| found.command(terminal))
}

/// The ids `list` gives `mime` under `group`, in order.
fn listed(list: &str, group: &str, mime: &str) -> Vec<String> {
    let mut current = "";
    list.lines()
        .map(str::trim)
        .filter_map(|line| {
            if line.starts_with('[') {
                current = line;
                None
            } else if current == group {
                line.split_once('=')
                    .filter(|(key, _)| key.trim() == mime)
                    .map(|(_, ids)| ids)
            } else {
                None
            }
        })
        .flat_map(|ids| ids.split(';'))
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .map(String::from)
        .collect()
}

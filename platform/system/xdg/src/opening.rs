//! What opens a file: the application `domicile open` runs, and the others
//! that could, for a launcher's "Open with".
//!
//! A file's type comes from [`crate::shared_mime_info`], its defaults from
//! [`crate::mime_apps`], and its applications from [`crate::desktop_entry`].

use std::io;
use std::path::{Path, PathBuf};

use crate::base_dirs::process_env;
use crate::data_dirs::data_dirs;
use crate::desk_terminal;
use crate::desktop_entry::{application_dirs, installed, DesktopEntry};
use crate::mime_apps::{default_handler, defaults, lists, Handler};
use crate::shared_mime_info::{aliases, content_type, reads_as_text, supertypes};

/// The type a file that reads as text opens as when nothing opens its own.
const TEXT: &str = "text/plain";

/// The desktop whose own `<desktop>-mimeapps.list` is read first. Matches the
/// compositor's `XDG_CURRENT_DESKTOP`.
pub const DESKTOP: &str = "domicile";

/// Where the desk's types and defaults are.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Places {
    /// The XDG data directories, highest priority first. Types come from
    /// their `mime/` and applications from their `applications/`.
    pub data_dirs: Vec<PathBuf>,
    /// The `mimeapps.list` files, highest priority first; see
    /// [`crate::mime_apps::lists`].
    pub lists: Vec<PathBuf>,
    /// The desk's terminal, which `Terminal=true` applications run in, or
    /// none to skip them. See [`crate::desk_terminal`].
    pub terminal: Option<Vec<String>>,
}

impl Places {
    /// The places the environment `env` gives, as a process the compositor
    /// started sees them: the XDG variables, and the desk's terminal in
    /// [`desk_terminal::VARIABLE`].
    pub fn from_env(env: &dyn Fn(&str) -> Option<String>) -> Places {
        let data_dirs = data_dirs(env);
        Places {
            lists: lists(env, &application_dirs(&data_dirs), DESKTOP),
            terminal: desk_terminal::from_variable(env(desk_terminal::VARIABLE).as_deref()),
            data_dirs,
        }
    }

    /// The places this process's own environment gives.
    pub fn of_this_process() -> Places {
        Places::from_env(&process_env)
    }

    /// The `applications/` under each data directory.
    pub fn application_dirs(&self) -> Vec<PathBuf> {
        application_dirs(&self.data_dirs)
    }
}

/// Why no application opens a file.
#[derive(Debug, thiserror::Error)]
pub enum NoOpener {
    #[error("{0}")]
    Unreadable(io::Error),
    /// Nothing installed opens its type, `mime`.
    #[error("no installed application opens {mime}")]
    NoApplication { mime: String },
}

/// The application that opens the file or folder at `path`.
///
/// Its type's own default, then its supertypes' (see
/// [`crate::shared_mime_info::supertypes`]), each with the other names
/// `mime/aliases` gives it, which `mimeapps.list` may use instead. See
/// [`default_handler`]. A file nothing opens by its type that reads as text,
/// such as a PEM key, opens as `text/plain`; only then, so an application
/// for the type wins over the `text/plain` default.
pub fn file_handler(path: &Path, places: &Places) -> Result<Handler, NoOpener> {
    let mime = content_type(path, &places.data_dirs).map_err(NoOpener::Unreadable)?;
    let mut mimes = Vec::new();
    for mime in std::iter::once(mime.clone())
        .chain(supertypes(&mime, &places.data_dirs).map_err(NoOpener::Unreadable)?)
    {
        let other_names = aliases(&mime, &places.data_dirs).map_err(NoOpener::Unreadable)?;
        mimes.push(mime);
        mimes.extend(other_names);
    }
    let mimes: Vec<&str> = mimes.iter().map(String::as_str).collect();
    match handler(&mimes, places) {
        Err(nothing) if !mimes.contains(&TEXT) && path.is_file() => {
            match reads_as_text(path).map_err(NoOpener::Unreadable)? {
                true => handler(&[TEXT], places).map_err(|_| nothing),
                false => Err(nothing),
            }
        }
        found => found,
    }
}

/// The application for `mimes`, the first of which is the type asked for.
pub fn handler(mimes: &[&str], places: &Places) -> Result<Handler, NoOpener> {
    default_handler(
        mimes,
        &places.lists,
        &places.application_dirs(),
        places.terminal.as_deref(),
    )
    .ok_or_else(|| NoOpener::NoApplication {
        mime: mimes[0].to_string(),
    })
}

/// Whether `argv` would hand what it opens back to an opener, as
/// `xdg-open` or `domicile open` do, and so open it again and again.
/// `domicile open --app` opens an app window, and `--electron` runs an
/// Electron app, so neither is one.
pub fn hands_back(argv: &[String]) -> bool {
    let program = argv
        .first()
        .and_then(|first| Path::new(first).file_name())
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    matches!(
        program.as_str(),
        "xdg-open" | "domicile-xdg-open" | "xdg-email" | "domicile-xdg-email"
    ) || (program == "domicile"
        && argv.get(1).is_some_and(|verb| verb == "open")
        && argv
            .get(2)
            .is_none_or(|flag| flag != "--app" && flag != "--electron"))
}

/// What can open a file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Openers {
    /// The file's content type.
    pub content_type: String,
    /// The applications that open it, the one to open it with first, or every
    /// listed application that takes a file when none does.
    pub apps: Vec<Opener>,
}

/// An application that opens a file, and the argv it opens it with.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Opener {
    pub entry: DesktopEntry,
    pub command: Vec<String>,
}

/// What can open the file or folder at `path`, which is absolute.
///
/// The application [`file_handler`] picks comes first, so this agrees with
/// what opening the file does, unless its argv [`hands_back`]. The rest are
/// the listed applications (not `NoDisplay`) for the type and its
/// supertypes, nearest first: every type's `[Default Applications]` in
/// order (see [`defaults`]), then, type by type, the rest whose `MimeType`
/// names it, by name. When none opens the type and the file reads as text,
/// those for `text/plain`. When none opens it either way, every listed
/// application that takes a file, by name, less those that [`hands_back`]. A `Terminal` entry
/// needs the desk's terminal.
pub fn openers(path: &Path, places: &Places) -> io::Result<Openers> {
    let mime = content_type(path, &places.data_dirs)?;
    let entries: Vec<DesktopEntry> = installed(&places.application_dirs());
    let terminal = places.terminal.as_deref();
    let opener = |entry: &DesktopEntry| {
        entry
            .file_command(&path.to_string_lossy(), terminal)
            .map(|command| Opener {
                entry: entry.clone(),
                command,
            })
    };
    let listed = |mime: &str| -> io::Result<Vec<Opener>> {
        let types: Vec<String> = std::iter::once(mime.to_string())
            .chain(supertypes(mime, &places.data_dirs)?)
            .collect();
        let shown: Vec<&DesktopEntry> = entries.iter().filter(|entry| !entry.no_display).collect();
        let by_default = types
            .iter()
            .flat_map(|mime| defaults(mime, &places.lists))
            .filter_map(|id| shown.iter().find(|entry| entry.id == id).copied());
        let by_type = types.iter().flat_map(|mime| {
            let mut declaring: Vec<&DesktopEntry> = shown
                .iter()
                .filter(|entry| entry.declares(mime))
                .copied()
                .collect();
            declaring.sort_by_key(|entry| entry.name.to_lowercase());
            declaring
        });
        let mut found: Vec<Opener> = Vec::new();
        for entry in by_default.chain(by_type) {
            if !found.iter().any(|seen| seen.entry.id == entry.id) {
                found.extend(opener(entry));
            }
        }
        Ok(found)
    };
    let mut apps = listed(&mime)?;
    if apps.is_empty() && !mime.starts_with("inode/") && path.is_file() && reads_as_text(path)? {
        apps = listed(TEXT)?;
    }
    let first = file_handler(path, places)
        .ok()
        .and_then(|handler| opener(handler.entry()))
        .filter(|first| !hands_back(&first.command));
    if let Some(first) = first {
        apps.retain(|app| app.entry.id != first.entry.id);
        apps.insert(0, first);
    }
    if apps.is_empty() {
        apps = entries
            .iter()
            .filter(|entry| !entry.no_display && entry.takes_file())
            .filter_map(opener)
            .filter(|app| !hands_back(&app.command))
            .collect();
        apps.sort_by_key(|app| app.entry.name.to_lowercase());
    }
    Ok(Openers {
        content_type: mime,
        apps,
    })
}

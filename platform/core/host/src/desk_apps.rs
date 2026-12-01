//! The applications installed on the desk, and which open a file, for a
//! shell's `SystemRequest::Apps`, `Openers` and `DefaultApps`.
//!
//! Read from the desktop entries, `mimeapps.list` and shared MIME info under
//! the XDG directories of the environment the desk's processes start in,
//! with `domicile_xdg`, the readers `domicile open` uses. Read on each call,
//! so an install or a changed default shows without a watch.

use std::io;
use std::path::Path;

use domicile_protocol::{InstalledApp, Opener, SystemReply};
use domicile_xdg::desktop_entry::{installed, DesktopEntry};
use domicile_xdg::mime_apps::defaults;
use domicile_xdg::opening::{openers, Places};

/// Every application on the desk at `places` that has a command to run.
pub fn apps(places: &Places) -> SystemReply {
    SystemReply::Apps {
        apps: installed(&places.application_dirs())
            .iter()
            .filter_map(|entry| installed_app(entry, places))
            .collect(),
    }
}

/// What opens the file or folder at the absolute `path`.
pub fn opening(path: &Path, places: &Places) -> io::Result<SystemReply> {
    let found = openers(path, places)?;
    Ok(SystemReply::Openers {
        content_type: found.content_type,
        openers: found
            .apps
            .into_iter()
            .filter_map(|opener| {
                Some(Opener {
                    app: installed_app(&opener.entry, places)?,
                    command: opener.command,
                })
            })
            .collect(),
    })
}

/// The ids `mimeapps.list` sets as `content_type`'s default.
pub fn default_apps(content_type: &str, places: &Places) -> SystemReply {
    SystemReply::DefaultApps {
        ids: defaults(content_type, &places.lists),
    }
}

/// `entry` as the wire says it, or `None` when it has no command to run:
/// an unreadable `Exec`, or a `Terminal` entry on a desk with no terminal.
fn installed_app(entry: &DesktopEntry, places: &Places) -> Option<InstalledApp> {
    Some(InstalledApp {
        command: entry.command(places.terminal.as_deref())?,
        id: entry.id.clone(),
        name: entry.name.clone(),
        generic_name: entry.generic_name.clone(),
        keywords: entry.keywords.clone(),
        comment: entry.comment.clone(),
        icon: entry.icon.clone(),
        preview: entry.preview.clone(),
        window_class: entry.window_class.clone(),
        mime_types: entry.mime_types.clone(),
        terminal: entry.terminal,
        no_display: entry.no_display,
    })
}

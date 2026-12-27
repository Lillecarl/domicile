//! The applications installed on the desk, which open a file, and how each is
//! named and drawn, for a shell's `SystemRequest::Apps`, `Openers`,
//! `DefaultApps`, `AppNames`, `Icons` and `DeskTerminal`.
//!
//! Read from the desktop entries, `mimeapps.list` and shared MIME info under
//! the XDG directories of the environment the desk's processes start in,
//! with `domicile_xdg`, the readers `domicile open` uses. Read on each call,
//! so an install or a changed default shows without a watch.

use std::io;
use std::path::Path;

use crate::app_origins::command_origin;

use domicile_protocol::{AppName, FoundIcon, InstalledApp, Opener, SystemReply};
use domicile_xdg::app_names;
use domicile_xdg::desktop_entry::{installed, DesktopEntry};
use domicile_xdg::mime_apps::defaults;
use domicile_xdg::opening::{openers, Places};

use crate::named_icons::IconSearch;

/// Every application on the desk at `places` that has a command to run.
/// Domicile's own apps keep their roots under `state`.
pub fn apps(places: &Places, state: Option<&Path>) -> SystemReply {
    SystemReply::Apps {
        apps: installed(&places.application_dirs())
            .iter()
            .filter_map(|entry| installed_app(entry, places, state))
            .collect(),
    }
}

/// What opens the file or folder at the absolute `path`.
pub fn opening(path: &Path, places: &Places, state: Option<&Path>) -> io::Result<SystemReply> {
    let found = openers(path, places)?;
    Ok(SystemReply::Openers {
        content_type: found.content_type,
        openers: found
            .apps
            .into_iter()
            .filter_map(|opener| {
                Some(Opener {
                    app: installed_app(&opener.entry, places, state)?,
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

/// Each of `ids` named and drawn by its desktop entry.
pub fn app_names(ids: &[String], places: &Places) -> SystemReply {
    SystemReply::AppNames {
        apps: ids
            .iter()
            .zip(app_names::apps(ids, &places.application_dirs()))
            .map(|(id, app)| AppName {
                id: id.clone(),
                name: app.name,
                icon: app.icon,
            })
            .collect(),
    }
}

/// Each of `names` found once, as [`IconSearch`] finds it, under the desk's
/// data directories.
pub fn icons(
    names: &[String],
    contexts: Vec<String>,
    size: u32,
    theme: Option<String>,
    places: &Places,
) -> SystemReply {
    let search = IconSearch {
        data_dirs: places.data_dirs.clone(),
        theme,
        contexts,
        size: size.into(),
        scale: 1,
    };
    let mut icons: Vec<FoundIcon> = Vec::new();
    for name in names {
        if !icons.iter().any(|found| found.name == *name) {
            icons.extend(search.find(name, None).map(|icon| FoundIcon {
                name: name.clone(),
                url: icon.url,
                symbolic: icon.symbolic,
            }));
        }
    }
    SystemReply::Icons { icons }
}

/// The terminal the desk's config names.
pub fn desk_terminal(places: &Places) -> SystemReply {
    SystemReply::DeskTerminal {
        argv: places.terminal.clone(),
    }
}

/// `entry` as the wire says it, or `None` when it has no command to run:
/// an unreadable `Exec`, or a `Terminal` entry on a desk with no terminal.
fn installed_app(
    entry: &DesktopEntry,
    places: &Places,
    state: Option<&Path>,
) -> Option<InstalledApp> {
    let command = entry.command(places.terminal.as_deref())?;
    Some(InstalledApp {
        origin: command_origin(&command, state),
        command,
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

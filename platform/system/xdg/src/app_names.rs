//! Applications named and drawn by their desktop entries.
//!
//! Every application name the compositor shows a person goes through here:
//! `Claude`, never `com.anthropic.Claude`. Shell pages name applications with
//! the component library's `useAppNames`, which follows the same rules.

use std::path::PathBuf;

pub use crate::desktop_entry::application_dirs;
use crate::desktop_entry::installed;

/// An application as a notification names and draws it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct App {
    pub name: String,
    /// An icon's name or a path, as `Notify`'s `app_icon` takes it.
    pub icon: String,
}

/// `app_id` named and drawn by its desktop entry under `application_dirs`.
///
/// The entry is the one whose desktop file id is `app_id`, else the first
/// whose id, `StartupWMClass` or `Name` is `app_id` or its last reverse-DNS
/// part, ignoring case: a portal can name an application by an id its entry
/// does not use, as `com.chromium.Chromium` for `chromium-browser.desktop`.
/// With none, the last part is the name, capitalized, `-` and `_` as spaces.
pub fn app(app_id: &str, application_dirs: &[PathBuf]) -> App {
    named(app_id, &entries(application_dirs))
}

/// Each of `app_ids`, in order, as [`app`] names it, reading the entries
/// once.
pub fn apps(app_ids: &[String], application_dirs: &[PathBuf]) -> Vec<App> {
    let entries = entries(application_dirs);
    app_ids.iter().map(|id| named(id, &entries)).collect()
}

/// `app_id` named and drawn by the first of `entries` that is its, as
/// [`app`] finds it.
fn named(app_id: &str, entries: &[Entry]) -> App {
    let last = app_id.rsplit_once('.').map_or(app_id, |(_, last)| last);
    let wanted = [app_id.to_lowercase(), last.to_lowercase()];
    let matches = |entry: &&Entry| {
        [
            Some(&entry.id),
            entry.window_class.as_ref(),
            Some(&entry.name),
        ]
        .into_iter()
        .flatten()
        .any(|name| wanted.contains(&name.to_lowercase()))
    };
    entries
        .iter()
        .find(|entry| entry.id == app_id)
        .or_else(|| entries.iter().find(matches))
        .map_or_else(
            || App {
                name: readable(last),
                icon: app_id.to_string(),
            },
            |entry| App {
                name: entry.name.clone(),
                icon: entry.icon.clone().unwrap_or_else(|| app_id.to_string()),
            },
        )
}

/// A desktop entry's keys that name and draw its application.
struct Entry {
    /// Its desktop file id without `.desktop`.
    id: String,
    name: String,
    window_class: Option<String>,
    icon: Option<String>,
}

/// Every application under `dirs`, sorted by id. An id in an earlier
/// directory hides the same id in later ones.
fn entries(dirs: &[PathBuf]) -> Vec<Entry> {
    installed(dirs)
        .into_iter()
        .map(|entry| Entry {
            id: entry
                .id
                .strip_suffix(".desktop")
                .unwrap_or(&entry.id)
                .to_string(),
            name: entry.name,
            window_class: entry.window_class,
            icon: entry.icon,
        })
        .collect()
}

/// `part` capitalized, with `-` and `_` as spaces.
fn readable(part: &str) -> String {
    let words = part.replace(['-', '_'], " ");
    let mut chars = words.chars();
    chars
        .next()
        .map(|first| first.to_uppercase().chain(chars).collect())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// An `applications/` directory holding `entries`, as file names and text.
    fn applications(entries: &[(&str, &str)]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().expect("a directory to write in");
        for (name, text) in entries {
            fs::write(dir.path().join(name), text).unwrap();
        }
        dir
    }

    fn entry(name: &str, extra: &str) -> String {
        format!("[Desktop Entry]\nType=Application\nName={name}\nExec=app\n{extra}")
    }

    fn named(app_id: &str, dir: &tempfile::TempDir) -> App {
        super::app(app_id, &[dir.path().to_path_buf()])
    }

    #[test]
    fn an_id_is_named_and_drawn_by_its_entry() {
        let dir = applications(&[(
            "org.gnome.Evince.desktop",
            &entry("Document\\sViewer", "Icon=evince\n"),
        )]);

        assert_eq!(
            named("org.gnome.Evince", &dir),
            App {
                name: "Document Viewer".into(),
                icon: "evince".into(),
            }
        );
    }

    #[test]
    fn an_id_finds_an_entry_named_differently() {
        let dir = applications(&[
            (
                "chromium-browser.desktop",
                &entry("Chromium", "Icon=chromium\n"),
            ),
            (
                "editor.desktop",
                &entry("Editor", "StartupWMClass=org.example.TextEditor\n"),
            ),
        ]);

        assert_eq!(named("com.chromium.Chromium", &dir).name, "Chromium");
        assert_eq!(named("com.chromium.Chromium", &dir).icon, "chromium");
        assert_eq!(named("org.example.TextEditor", &dir).name, "Editor");
    }

    #[test]
    fn entries_are_under_each_data_dirs_applications() {
        assert_eq!(
            application_dirs(&["/home/me/.local/share".into(), "/usr/share".into()]),
            [
                PathBuf::from("/home/me/.local/share/applications"),
                PathBuf::from("/usr/share/applications"),
            ]
        );
    }

    #[test]
    fn several_ids_are_each_named_as_one_is() {
        let dir = applications(&[(
            "org.gnome.Evince.desktop",
            &entry("Document\\sViewer", "Icon=evince\n"),
        )]);
        let ids = ["org.gnome.Evince".to_string(), "org.example.my-app".into()];

        assert_eq!(
            apps(&ids, &[dir.path().to_path_buf()]),
            [
                named("org.gnome.Evince", &dir),
                named("org.example.my-app", &dir)
            ]
        );
    }

    #[test]
    fn an_id_with_no_entry_is_made_readable() {
        let dir = applications(&[]);

        assert_eq!(
            named("org.example.my-app", &dir),
            App {
                name: "My app".into(),
                icon: "org.example.my-app".into(),
            }
        );
    }
}

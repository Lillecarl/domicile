//! Icons by name, as `data:` URLs: a desktop entry's `Icon`, a tray item's
//! `IconName`, a menu's `icon-name`, and the icons a shell asks for with
//! `SystemRequest::Icons`.
//!
//! Follows the icon theme spec: the theme, its `Inherits` and then `hicolor`
//! under each data directory's `icons` (see [`icon_theme`]), then `pixmaps`.
//! See <https://specifications.freedesktop.org/icon-theme-spec/latest/>.

use std::path::{Path, PathBuf};

use domicile_xdg::icon_theme;
use domicile_xdg::small_file::read_small;

use crate::data_url::data_url;

/// Extensions a page can draw, preferred first, and their MIME types.
const KINDS: &[(&str, &str)] = &[("png", "image/png"), ("svg", "image/svg+xml")];

/// Largest icon file sent. Every row of a list draws one.
const LARGEST: u64 = 128 * 1024;

/// The suffix of an icon drawn in one color, to be tinted.
const SYMBOLIC: &str = "-symbolic";

/// An icon found by name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NamedIcon {
    /// A `data:` URL.
    pub url: String,
    /// Drawn in one color, to be tinted to the text around it.
    pub symbolic: bool,
}

/// Where and at what size to look icons up.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IconSearch {
    /// The XDG data directories, highest priority first.
    pub data_dirs: Vec<PathBuf>,
    /// The icon theme searched before `hicolor`, or `None` for `hicolor`
    /// alone.
    pub theme: Option<String>,
    /// The contexts searched: `apps`, `status`, `actions` and so on.
    pub contexts: Vec<String>,
    /// The size drawn at, in pixels at `scale`.
    pub size: i64,
    pub scale: i64,
}

impl IconSearch {
    /// Icon `name`, else its `-symbolic` one. A name that is an absolute path
    /// is read as that file. `own`, an application's own icon directory, is
    /// searched first, both as a directory of icons and as a theme base.
    /// `None` for an empty name, or none that can be drawn: a missing or
    /// unsupported file, or one larger than a page is sent.
    pub fn find(&self, name: &str, own: Option<&Path>) -> Option<NamedIcon> {
        if name.is_empty() {
            None
        } else if Path::new(name).is_absolute() {
            read(Path::new(name))
        } else {
            self.named(name, own).or_else(|| {
                (!name.ends_with(SYMBOLIC))
                    .then(|| self.named(&format!("{name}{SYMBOLIC}"), own))
                    .flatten()
            })
        }
    }

    /// The first drawable file for `name`.
    fn named(&self, name: &str, own: Option<&Path>) -> Option<NamedIcon> {
        let own: Vec<PathBuf> = own.map(Path::to_path_buf).into_iter().collect();
        let bases: Vec<PathBuf> = own
            .iter()
            .cloned()
            .chain(self.data_dirs.iter().map(|dir| dir.join("icons")))
            .collect();
        let contexts: Vec<&str> = self.contexts.iter().map(String::as_str).collect();
        let themed = icon_theme::directories(
            &bases,
            self.theme.as_deref(),
            &contexts,
            (self.size, self.scale),
        );
        let pixmaps = self.data_dirs.iter().map(|dir| dir.join("pixmaps"));
        own.into_iter()
            .chain(themed)
            .chain(pixmaps)
            .flat_map(|dir| {
                KINDS
                    .iter()
                    .map(move |(ext, _)| dir.join(format!("{name}.{ext}")))
            })
            .find_map(|path| read(&path))
    }
}

/// The file at `path` as an icon, or `None` for a missing, oversized or
/// unsupported one.
fn read(path: &Path) -> Option<NamedIcon> {
    let ext = path.extension()?.to_str()?;
    let (_, mime) = KINDS.iter().find(|(kind, _)| *kind == ext)?;
    Some(NamedIcon {
        url: data_url(mime, &read_small(path, LARGEST)?),
        symbolic: path
            .file_stem()
            .is_some_and(|stem| stem.to_string_lossy().ends_with(SYMBOLIC)),
    })
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc::channel;
    use std::thread;
    use std::time::Duration;

    use super::*;
    use crate::test_pipe::pipe_in;

    /// The application names its own icon directory, so the pipes are its.
    #[test]
    fn an_applications_pipes_are_not_waited_for() {
        let own = tempfile::tempdir().unwrap();
        std::fs::create_dir(own.path().join("hicolor")).unwrap();
        pipe_in(own.path(), "hicolor/index.theme");
        pipe_in(own.path(), "sync.png");
        let search = IconSearch {
            data_dirs: Vec::new(),
            theme: None,
            contexts: vec!["status".into()],
            size: 22,
            scale: 1,
        };
        let (told, heard) = channel();

        thread::spawn(move || told.send(search.find("sync", Some(own.path()))));

        assert_eq!(heard.recv_timeout(Duration::from_secs(10)), Ok(None));
    }
}

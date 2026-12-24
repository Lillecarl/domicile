//! Desktop entries: the applications installed under each data directory's
//! `applications/`, and the argv each runs. See
//! <https://specifications.freedesktop.org/desktop-entry-spec/latest/>.
//!
//! Every reader of desktop entries goes through here: the names the
//! compositor gives applications ([`crate::app_names`]), which application
//! opens a type ([`crate::mime_apps`]), and the applications a shell lists
//! (`SystemRequest::Apps`).

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use crate::desk_terminal::wrapped;
use crate::opening::DESKTOP;

/// The group keys are read from.
const GROUP: &str = "[Desktop Entry]";

/// The program that starts another in a folder, and its option for that.
const ENV: &str = "env";
const CHDIR: &str = "--chdir=";

/// The field codes a URL takes the place of.
pub(crate) const URL_CODES: &[char] = &['u', 'U'];

/// The field codes a local file takes the place of. A local path is a URL to
/// `%u` as well.
pub(crate) const FILE_CODES: &[char] = &['f', 'F', 'u', 'U'];

/// An installed application, from the unlocalized keys of its entry's
/// `[Desktop Entry]` group.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DesktopEntry {
    /// The desktop file id: its path under `applications/`, `/` read as `-`,
    /// `.desktop` included.
    pub id: String,
    pub name: String,
    pub generic_name: Option<String>,
    /// `Keywords`, in order.
    pub keywords: Vec<String>,
    pub comment: Option<String>,
    /// `Exec` as written. See [`DesktopEntry::command`].
    pub exec: String,
    /// `Icon`: a theme's icon name or an absolute path.
    pub icon: Option<String>,
    /// `X-Domicile-Preview`, in the same form as `icon`.
    pub preview: Option<String>,
    /// `StartupWMClass`: the app id of the window it opens, if not its own.
    pub window_class: Option<String>,
    /// `MimeType`: the content types it opens.
    pub mime_types: Vec<String>,
    /// `Terminal`: it runs in the desk's terminal, as htop and vim do.
    pub terminal: bool,
    /// `Path`: the folder it starts in. An application started anywhere else
    /// may not find its files, as many games and Wine programs don't.
    pub folder: Option<String>,
    /// Not to be listed, though it still opens files: `NoDisplay`, or an
    /// `OnlyShowIn` or `NotShowIn` that leaves this desktop out.
    pub no_display: bool,
}

impl DesktopEntry {
    /// `text` read as the entry whose desktop file id is `id`, or `None` for
    /// no application: one whose `Type` is not `Application`, a `Hidden`
    /// one, or one without a `Name` or an `Exec`.
    pub fn parse(id: &str, text: &str) -> Option<DesktopEntry> {
        let keys = keys(text);
        let flag = |key: &str| keys.get(key) == Some(&"true");
        let text = |key: &str| keys.get(key).map(|value| unescaped(value));
        let list = |key: &str| -> Vec<String> {
            keys.get(key)
                .map(|value| {
                    value
                        .split(';')
                        .filter(|each| !each.is_empty())
                        .map(unescaped)
                        .collect()
                })
                .unwrap_or_default()
        };
        let left_out = (keys.contains_key("OnlyShowIn")
            && !list("OnlyShowIn").iter().any(|desktop| desktop == DESKTOP))
            || list("NotShowIn").iter().any(|desktop| desktop == DESKTOP);
        if keys.get("Type") != Some(&"Application") || flag("Hidden") {
            return None;
        }
        Some(DesktopEntry {
            id: id.to_string(),
            name: text("Name")?,
            generic_name: text("GenericName"),
            keywords: list("Keywords"),
            comment: text("Comment"),
            exec: keys.get("Exec")?.to_string(),
            icon: text("Icon"),
            preview: text("X-Domicile-Preview"),
            window_class: text("StartupWMClass"),
            mime_types: list("MimeType"),
            terminal: flag("Terminal"),
            folder: text("Path"),
            no_display: flag("NoDisplay") || left_out,
        })
    }

    /// The argv that starts it, opening nothing, or `None` if its `Exec` is
    /// malformed or it runs in a terminal and `terminal`, the desk's (see
    /// [`crate::desk_terminal`]), is `None`. Field codes are dropped. It
    /// starts in its `folder`, if that is there; see [`without_folder`].
    pub fn command(&self, terminal: Option<&[String]>) -> Option<Vec<String>> {
        self.started(
            terminal,
            expanded(&self.exec, "", &[]).map(|(words, _)| words),
        )
    }

    /// The argv that opens `url`, as [`DesktopEntry::command`]: `url` takes
    /// the place of the first `%u` or `%U`. Without either, `url` goes last,
    /// as GIO does.
    pub fn url_command(&self, url: &str, terminal: Option<&[String]>) -> Option<Vec<String>> {
        self.started(terminal, placed(&self.exec, url, URL_CODES))
    }

    /// The argv that opens the local file `path`, as
    /// [`DesktopEntry::url_command`], but `%f` and `%F` take it too.
    pub fn file_command(&self, path: &str, terminal: Option<&[String]>) -> Option<Vec<String>> {
        self.started(terminal, placed(&self.exec, path, FILE_CODES))
    }

    /// Whether its `Exec` has a place for a file, as an application that
    /// opens files does and a web app or `domicile reboot` doesn't.
    pub fn takes_file(&self) -> bool {
        expanded(&self.exec, "", FILE_CODES).is_some_and(|(_, placed)| placed)
    }

    /// Whether `MimeType` names `mime`.
    pub fn declares(&self, mime: &str) -> bool {
        self.mime_types.iter().any(|declared| declared == mime)
    }

    /// `argv` in the entry's folder, and in `terminal` for a `Terminal` entry,
    /// which has none to run in without one.
    fn started(
        &self,
        terminal: Option<&[String]>,
        argv: Option<Vec<String>>,
    ) -> Option<Vec<String>> {
        let argv = argv.map(|argv| self.in_folder(argv));
        match (self.terminal, terminal) {
            (false, _) => argv,
            (true, Some(terminal)) => argv.map(|argv| wrapped(terminal, argv)),
            (true, None) => None,
        }
    }

    /// `argv` started in the entry's folder, by `env`, so that whatever runs
    /// it need not know of the folder. One that isn't there is left out, since
    /// the application may do without it.
    fn in_folder(&self, argv: Vec<String>) -> Vec<String> {
        match &self.folder {
            Some(folder) if Path::new(folder).is_dir() => {
                [ENV.to_string(), format!("{CHDIR}{folder}")]
                    .into_iter()
                    .chain(argv)
                    .collect()
            }
            _ => argv,
        }
    }
}

/// The application's own argv in `argv`, one [`DesktopEntry::command`] gave,
/// without the `env` that starts it in its folder.
pub fn without_folder(argv: &[String]) -> &[String] {
    match argv {
        [env, chdir, own @ ..] if env == ENV && chdir.starts_with(CHDIR) => own,
        _ => argv,
    }
}

/// The `applications/` directory under each of `data_dirs`, where desktop
/// entries are installed.
pub fn application_dirs(data_dirs: &[PathBuf]) -> Vec<PathBuf> {
    data_dirs
        .iter()
        .map(|dir| dir.join("applications"))
        .collect()
}

/// Every application under `application_dirs`, highest priority first,
/// sorted by id.
///
/// An id in an earlier directory hides the same id in later ones, even when
/// the earlier entry is `Hidden`: that is how a user removes a system entry.
/// `NoDisplay` and `Terminal` entries are kept; missing directories and
/// unreadable files are skipped, as the spec says.
pub fn installed(application_dirs: &[PathBuf]) -> Vec<DesktopEntry> {
    let mut found: Vec<(String, PathBuf)> = Vec::new();
    for (id, path) in application_dirs
        .iter()
        .flat_map(|dir| entry_files(dir, dir))
    {
        if !found.iter().any(|(seen, _)| *seen == id) {
            found.push((id, path));
        }
    }
    found.sort();
    found
        .into_iter()
        .filter_map(|(id, path)| DesktopEntry::parse(&id, &fs::read_to_string(path).ok()?))
        .collect()
}

/// The unlocalized keys in `text`'s `[Desktop Entry]` group. The first of a
/// repeated key wins.
pub(crate) fn keys(text: &str) -> HashMap<&str, &str> {
    let mut group = "";
    let mut keys = HashMap::new();
    for line in text.lines().map(str::trim) {
        if line.starts_with('[') {
            group = line;
        } else if group == GROUP && !line.starts_with('#') {
            if let Some((key, value)) = line.split_once('=') {
                keys.entry(key.trim()).or_insert(value.trim());
            }
        }
    }
    keys
}

/// Every `.desktop` file under `dir`, with its id relative to `root`.
fn entry_files(root: &Path, dir: &Path) -> Vec<(String, PathBuf)> {
    let Ok(listed) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut listed: Vec<PathBuf> = listed.flatten().map(|found| found.path()).collect();
    // So the first of two ids that collide, as `a-b.desktop` and
    // `a/b.desktop` do, does not depend on the listing's order.
    listed.sort();
    listed
        .into_iter()
        .flat_map(|path| {
            if path.is_dir() {
                entry_files(root, &path)
            } else if path.extension().is_some_and(|ext| ext == "desktop") {
                let id = path
                    .strip_prefix(root)
                    .expect("a file under the directory it was listed in")
                    .to_string_lossy()
                    .replace('/', "-");
                vec![(id, path)]
            } else {
                Vec::new()
            }
        })
        .collect()
}

/// Argv for `exec` with `arg` in place of the first of `codes`, or after the
/// last word when there is none, as GIO does. Other field codes are dropped.
fn placed(exec: &str, arg: &str, codes: &[char]) -> Option<Vec<String>> {
    expanded(exec, arg, codes).map(|(mut words, placed)| {
        if !placed {
            words.push(arg.to_string());
        }
        words
    })
}

/// Argv for `exec` with `arg` in place of the first of `codes`, and whether it
/// was placed. `None` if `exec` is malformed or empty.
///
/// Unescapes strings, then quoting, in the spec's order.
fn expanded(exec: &str, arg: &str, codes: &[char]) -> Option<(Vec<String>, bool)> {
    let exec = unescaped(exec);
    let mut words = Vec::new();
    let mut word = String::new();
    let mut quoted = false;
    let mut placed = false;
    let mut chars = exec.chars();
    while let Some(c) = chars.next() {
        match (c, quoted) {
            ('"', _) => quoted = !quoted,
            ('\\', true) => word.push(chars.next()?),
            ('%', _) => match chars.next()? {
                '%' => word.push('%'),
                code if codes.contains(&code) && !placed => {
                    word.push_str(arg);
                    placed = true;
                }
                _ => {}
            },
            (' ', false) => finish(&mut words, &mut word),
            _ => word.push(c),
        }
    }
    if quoted {
        return None;
    }
    finish(&mut words, &mut word);
    (!words.is_empty()).then_some((words, placed))
}

/// Ends the current word, dropping it if empty (a lone field code or repeated
/// spaces).
fn finish(words: &mut Vec<String>, word: &mut String) {
    if !word.is_empty() {
        words.push(std::mem::take(word));
    }
}

/// Resolves the desktop entry spec's string escapes.
pub(crate) fn unescaped(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut chars = value.chars();
    while let Some(c) = chars.next() {
        match c {
            '\\' => match chars.next() {
                Some('s') => out.push(' '),
                Some('n') => out.push('\n'),
                Some('t') => out.push('\t'),
                Some('r') => out.push('\r'),
                Some('\\') => out.push('\\'),
                Some(other) => {
                    out.push('\\');
                    out.push(other);
                }
                None => out.push('\\'),
            },
            _ => out.push(c),
        }
    }
    out
}

//! Icon themes: which directories to search for an icon, in order.
//!
//! Follows the icon theme spec: the theme, its `Inherits` and then `hicolor`.
//! A theme's `index.theme` says which directory suits a size. `hicolor`
//! without one is read as `<size>/<context>`, the layout applications install
//! into. `domicile_host::named_icons` finds icons in them, for the tray,
//! notifications and shells.
//! See https://specifications.freedesktop.org/icon-theme-spec/latest/.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use crate::small_file::read_small;

/// The theme every theme inherits from last.
const HICOLOR: &str = "hicolor";

/// The most bytes read of an `index.theme`. hicolor's own takes 55 KB.
const LARGEST_INDEX: u64 = 256 * 1024;

/// The most themes one lookup searches, installed or not. Real ones inherit a
/// few.
const MOST_THEMES: usize = 64;

/// The most of a theme's directories searched. hicolor's own lists 649.
const MOST_DIRECTORIES: usize = 2_000;

/// An installed theme.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Named {
    /// Its directory's name, which the config sets it by.
    pub name: String,
    /// What it calls itself, or its directory's name.
    pub title: String,
}

/// The themes installed under some directories.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Installed {
    pub icons: Vec<Named>,
    pub cursors: Vec<Named>,
}

/// The icon and cursor themes under `bases`, each by title and once.
///
/// Leaves out `hicolor`, which every theme falls back to, `default`, which
/// names another theme, and icon themes that ask to be hidden.
pub fn installed(bases: &[PathBuf]) -> Installed {
    let mut names: Vec<String> = bases.iter().flat_map(|base| listed(base)).collect();
    names.sort();
    names.dedup();
    let mut found = Installed::default();
    for name in names {
        if name == HICOLOR || name == "default" {
            continue;
        }
        let text = bases
            .iter()
            .find_map(|base| index_text(base, &name))
            .unwrap_or_default();
        let groups = groups(&text);
        let theme = Named {
            title: value(&groups, "Icon Theme", "Name")
                .unwrap_or(&name)
                .to_string(),
            name: name.clone(),
        };
        let hidden = value(&groups, "Icon Theme", "Hidden") == Some("true");
        if !hidden && !list(value(&groups, "Icon Theme", "Directories")).is_empty() {
            found.icons.push(theme.clone());
        }
        if bases
            .iter()
            .any(|base| base.join(&name).join("cursors").is_dir())
        {
            found.cursors.push(theme);
        }
    }
    for themes in [&mut found.icons, &mut found.cursors] {
        themes.sort_by_key(|theme| theme.title.to_lowercase());
    }
    found
}

/// How a directory's icons scale.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DirectoryType {
    Fixed,
    Scalable,
    Threshold,
}

/// A theme directory and the icon sizes it suits.
#[derive(Debug, Clone, PartialEq, Eq)]
struct ThemeDirectory {
    /// Relative to the theme, such as `16x16/status`.
    path: String,
    /// As directories name it: `apps`, `status` and so on.
    context: Option<String>,
    kind: DirectoryType,
    size: i64,
    scale: i64,
    min_size: i64,
    max_size: i64,
    threshold: i64,
}

/// A theme's `index.theme`.
#[derive(Debug, Clone, PartialEq, Eq)]
struct IndexTheme {
    /// `Inherits`, in order.
    inherits: Vec<String>,
    /// `Directories`, in order.
    directories: Vec<ThemeDirectory>,
}

/// The directories to look for an icon in, best first, for drawing at `size`
/// pixels at `scale`.
///
/// Searches the theme `theme` (or `hicolor` alone), its parents and `hicolor`
/// under each of `bases`, highest priority first, in directories of
/// `contexts`. Within a theme, the directory that suits the size best comes
/// first, then the earlier listed, then the earlier base.
pub fn directories(
    bases: &[PathBuf],
    theme: Option<&str>,
    contexts: &[&str],
    (size, scale): (i64, i64),
) -> Vec<PathBuf> {
    chain(bases, theme.unwrap_or(HICOLOR))
        .into_iter()
        .flat_map(|(theme, directories)| {
            let mut suited: Vec<&ThemeDirectory> = directories
                .iter()
                .filter(|directory| {
                    directory
                        .context
                        .as_deref()
                        .is_none_or(|context| contexts.contains(&context))
                })
                .collect();
            suited.sort_by_key(|directory| directory.distance(size, scale));
            let theme = theme.as_str();
            suited
                .into_iter()
                .flat_map(|directory| {
                    bases
                        .iter()
                        .map(move |base| base.join(theme).join(&directory.path))
                })
                .filter(|dir| dir.is_dir())
                .collect::<Vec<_>>()
        })
        .collect()
}

/// Theme `name` and the themes it inherits, depth first and each once, then
/// `hicolor`, each with its directories. A theme installed nowhere is skipped,
/// and so is any past [`MOST_THEMES`]: an application may name its own themes.
fn chain(bases: &[PathBuf], name: &str) -> Vec<(String, Vec<ThemeDirectory>)> {
    let mut seen = HashSet::new();
    let mut themes = Vec::new();
    // The next one last.
    let mut waiting = vec![HICOLOR.to_string(), name.to_string()];
    while let Some(name) = waiting.pop() {
        if seen.len() < MOST_THEMES && seen.insert(name.clone()) {
            if let Some(index) = index(bases, &name) {
                waiting.extend(index.inherits.into_iter().take(MOST_THEMES).rev());
                themes.push((name, index.directories));
            }
        }
    }
    themes
}

/// Theme `name`'s `index.theme` under `base`, if it has a readable one.
fn index_text(base: &Path, name: &str) -> Option<String> {
    let bytes = read_small(&base.join(name).join("index.theme"), LARGEST_INDEX)?;
    String::from_utf8(bytes).ok()
}

/// Theme `name`'s first `index.theme` under `bases`, or for `hicolor` without
/// one, its layout. `None` if the theme is not installed.
fn index(bases: &[PathBuf], name: &str) -> Option<IndexTheme> {
    let read = bases
        .iter()
        .find_map(|base| index_text(base, name))
        .map(|text| parse(&text));
    match read {
        None if name == HICOLOR => Some(IndexTheme {
            inherits: Vec::new(),
            directories: laid_out(bases),
        }),
        read => read,
    }
}

/// `hicolor`'s `<size>/<context>` directories under `bases`, in base order and
/// then by name. Reads at most [`MOST_DIRECTORIES`] entries of each base's
/// sizes, and as many of its contexts.
fn laid_out(bases: &[PathBuf]) -> Vec<ThemeDirectory> {
    let mut seen = HashSet::new();
    bases
        .iter()
        .flat_map(|base| {
            let mut found: Vec<String> = entries(&base.join(HICOLOR))
                .take(MOST_DIRECTORIES)
                .flat_map(|size| {
                    let sized = size.file_name();
                    entries(&size.path()).map(move |context| (sized.clone(), context))
                })
                .take(MOST_DIRECTORIES)
                .filter_map(|(size, context)| {
                    let context = directory_name(&context)?;
                    Some(format!("{}/{context}", size.to_str()?))
                })
                .collect();
            found.sort();
            found
        })
        .filter(|path| seen.insert(path.clone()))
        .filter_map(|path| sized(&path))
        .collect()
}

/// The names of the directories in `dir`. Empty for a missing directory.
fn listed(dir: &Path) -> Vec<String> {
    entries(dir)
        .filter_map(|entry| directory_name(&entry))
        .collect()
}

/// What `dir` holds. Nothing for a missing directory.
fn entries(dir: &Path) -> impl Iterator<Item = fs::DirEntry> {
    fs::read_dir(dir).into_iter().flatten().flatten()
}

/// `entry`'s name if it is a directory, or a link to one.
fn directory_name(entry: &fs::DirEntry) -> Option<String> {
    entry
        .path()
        .is_dir()
        .then(|| entry.file_name().into_string().ok())
        .flatten()
}

/// A `hicolor` directory such as `48x48/apps` or `scalable/apps`.
fn sized(path: &str) -> Option<ThemeDirectory> {
    let (size, context) = path.split_once('/')?;
    let (kind, size, min_size, max_size) = if size == "scalable" {
        (DirectoryType::Scalable, 128, 1, 512)
    } else {
        let (width, height) = size.split_once('x')?;
        // Within an `i32`, so distances fit an `i64`.
        let pixels = i64::from((width == height).then(|| width.parse::<i32>().ok())??);
        (DirectoryType::Threshold, pixels, pixels, pixels)
    };
    Some(ThemeDirectory {
        path: path.to_string(),
        context: Some(context.to_string()),
        kind,
        size,
        scale: 1,
        min_size,
        max_size,
        threshold: 2,
    })
}

/// `text` read as an `index.theme`. A directory with no `Size` is skipped.
fn parse(text: &str) -> IndexTheme {
    let groups = groups(text);
    let key = |group: &str, key: &str| value(&groups, group, key);
    // Within an `i32`, so distances fit an `i64`.
    let number = |group: &str, name: &str| {
        key(group, name)
            .and_then(|value| value.parse::<i32>().ok())
            .map(i64::from)
    };
    IndexTheme {
        inherits: list(key("Icon Theme", "Inherits")),
        directories: list(key("Icon Theme", "Directories"))
            .into_iter()
            .take(MOST_DIRECTORIES)
            .filter_map(|path| {
                let size = number(&path, "Size")?;
                Some(ThemeDirectory {
                    context: key(&path, "Context").map(context),
                    kind: match key(&path, "Type") {
                        Some("Fixed") => DirectoryType::Fixed,
                        Some("Scalable") => DirectoryType::Scalable,
                        _ => DirectoryType::Threshold,
                    },
                    size,
                    scale: number(&path, "Scale").unwrap_or(1),
                    min_size: number(&path, "MinSize").unwrap_or(size),
                    max_size: number(&path, "MaxSize").unwrap_or(size),
                    threshold: number(&path, "Threshold").unwrap_or(2),
                    path,
                })
            })
            .collect(),
    }
}

/// The value of `key` in `group`.
fn value<'a>(groups: &'a Groups, group: &str, key: &str) -> Option<&'a str> {
    groups.get(group)?.get(key).map(String::as_str)
}

/// Each group's keys and their values, by its name.
type Groups = HashMap<String, HashMap<String, String>>;

/// Each group's keys. The first of a repeated group or key wins.
fn groups(text: &str) -> Groups {
    let mut groups: Vec<(String, HashMap<String, String>)> = Vec::new();
    for line in text.lines().map(str::trim) {
        if let Some(name) = line
            .strip_prefix('[')
            .and_then(|line| line.strip_suffix(']'))
        {
            groups.push((name.to_string(), HashMap::new()));
        } else if let (Some((key, value)), Some((_, keys))) =
            (line.split_once('='), groups.last_mut())
        {
            keys.entry(key.trim().to_string())
                .or_insert_with(|| value.trim().to_string());
        }
    }
    // The last of a repeated name is the one a map keeps.
    groups.into_iter().rev().collect()
}

/// A comma-separated list, without empty entries.
fn list(value: Option<&str>) -> Vec<String> {
    value
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter(|each| !each.is_empty())
        .map(str::to_string)
        .collect()
}

/// The directory name themes install a `Context` under.
fn context(name: &str) -> String {
    match name {
        "Applications" => "apps".to_string(),
        "International" => "intl".to_string(),
        "MimeTypes" => "mimetypes".to_string(),
        other => other.to_lowercase(),
    }
}

impl ThemeDirectory {
    /// How far this directory's icons are from `size` pixels at `scale`: 0
    /// where they suit it. The spec's `DirectorySizeDistance`.
    fn distance(&self, size: i64, scale: i64) -> i64 {
        let wanted = size * scale;
        let (low, high) = match self.kind {
            DirectoryType::Fixed => (self.size, self.size),
            DirectoryType::Scalable => (self.min_size, self.max_size),
            DirectoryType::Threshold => (self.size - self.threshold, self.size + self.threshold),
        };
        let (min, max) = match self.kind {
            DirectoryType::Fixed => (self.size, self.size),
            _ => (self.min_size, self.max_size),
        };
        if wanted < low * self.scale {
            min * self.scale - wanted
        } else if wanted > high * self.scale {
            wanted - max * self.scale
        } else {
            0
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tree(files: &[(&str, &str)]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for (path, text) in files {
            let path = dir.path().join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }
        dir
    }

    fn directory(kind: DirectoryType, size: i64) -> ThemeDirectory {
        ThemeDirectory {
            path: "dir".into(),
            context: None,
            kind,
            size,
            scale: 1,
            min_size: size,
            max_size: size,
            threshold: 2,
        }
    }

    mod installed {
        use super::*;

        fn named(name: &str, title: &str) -> Named {
            Named {
                name: name.into(),
                title: title.into(),
            }
        }

        #[test]
        fn icon_themes_and_cursor_themes_are_told_apart() {
            let mine = tree(&[
                (
                    "Papirus-Dark/index.theme",
                    "[Icon Theme]\nName=Papirus Dark\nDirectories=16x16/apps\n",
                ),
                ("Bibata/index.theme", "[Icon Theme]\nName=Bibata Ice\n"),
                ("Bibata/cursors/left_ptr", ""),
                ("plain/cursors/left_ptr", ""),
                ("not-a-theme/readme", ""),
            ]);
            let system = tree(&[
                (
                    "Papirus-Dark/index.theme",
                    "[Icon Theme]\nName=Older\nDirectories=16x16/apps\n",
                ),
                (
                    "Adwaita/index.theme",
                    "[Icon Theme]\nName=Adwaita\nDirectories=16x16/apps\n",
                ),
                ("Adwaita/cursors/left_ptr", ""),
            ]);
            assert_eq!(
                installed(&[mine.path().into(), system.path().into()]),
                Installed {
                    icons: vec![
                        named("Adwaita", "Adwaita"),
                        named("Papirus-Dark", "Papirus Dark")
                    ],
                    cursors: vec![
                        named("Adwaita", "Adwaita"),
                        named("Bibata", "Bibata Ice"),
                        named("plain", "plain"),
                    ],
                }
            );
        }

        #[test]
        fn hidden_themes_and_the_fallbacks_are_left_out() {
            let dir = tree(&[
                (
                    "hicolor/index.theme",
                    "[Icon Theme]\nName=Hicolor\nDirectories=16x16/apps\n",
                ),
                ("default/index.theme", "[Icon Theme]\nInherits=Adwaita\n"),
                ("default/cursors/left_ptr", ""),
                (
                    "Secret/index.theme",
                    "[Icon Theme]\nName=Secret\nHidden=true\nDirectories=16x16/apps\n",
                ),
            ]);
            assert_eq!(installed(&[dir.path().into()]), Installed::default());
        }
    }

    mod parse {
        use super::*;

        #[test]
        fn parents_and_directories_are_read_in_order() {
            let read = parse(
                "[Icon Theme]\n\
                 Name=Papirus\n\
                 Inherits=breeze, hicolor\n\
                 Directories=16x16/status,16@2x/status,scalable/apps,nosize\n\
                 \n\
                 [16x16/status]\n\
                 Size=16\n\
                 Context=Status\n\
                 Type=Fixed\n\
                 \n\
                 [16@2x/status]\n\
                 Size=16\n\
                 Scale=2\n\
                 Context=Status\n\
                 \n\
                 [scalable/apps]\n\
                 Size=48\n\
                 MinSize=8\n\
                 MaxSize=512\n\
                 Context=Applications\n\
                 Type=Scalable\n\
                 \n\
                 [nosize]\n\
                 Context=Status\n",
            );
            assert_eq!(read.inherits, ["breeze", "hicolor"]);
            assert_eq!(
                read.directories,
                [
                    ThemeDirectory {
                        path: "16x16/status".into(),
                        context: Some("status".into()),
                        kind: DirectoryType::Fixed,
                        size: 16,
                        scale: 1,
                        min_size: 16,
                        max_size: 16,
                        threshold: 2,
                    },
                    ThemeDirectory {
                        path: "16@2x/status".into(),
                        context: Some("status".into()),
                        kind: DirectoryType::Threshold,
                        size: 16,
                        scale: 2,
                        min_size: 16,
                        max_size: 16,
                        threshold: 2,
                    },
                    ThemeDirectory {
                        path: "scalable/apps".into(),
                        context: Some("apps".into()),
                        kind: DirectoryType::Scalable,
                        size: 48,
                        scale: 1,
                        min_size: 8,
                        max_size: 512,
                        threshold: 2,
                    },
                ]
            );
        }

        #[test]
        fn a_number_past_any_icons_size_reads_as_none() {
            let read = parse(
                "[Icon Theme]\nDirectories=a,b\n\
                 [a]\nSize=9223372036854775807\n\
                 [b]\nSize=2147483647\nScale=2147483647\nThreshold=9223372036854775807\n",
            );
            assert_eq!(read.directories.len(), 1);
            assert_eq!(read.directories[0].threshold, 2);
            assert!(read.directories[0].distance(16, 1) > 0);
        }

        #[test]
        fn directories_past_the_most_searched_are_left_out() {
            let text = format!(
                "[Icon Theme]\nDirectories={}\n[a]\nSize=16\n",
                "a,".repeat(MOST_DIRECTORIES + 1)
            );
            assert_eq!(parse(&text).directories.len(), MOST_DIRECTORIES);
        }

        #[test]
        fn the_first_of_a_repeated_key_wins() {
            let read = parse("[Icon Theme]\nInherits=breeze\nInherits=adwaita\n");
            assert_eq!(read.inherits, ["breeze"]);
        }
    }

    mod distance {
        use super::*;

        #[test]
        fn a_fixed_directory_is_as_far_as_its_size() {
            let fixed = directory(DirectoryType::Fixed, 24);
            assert_eq!(fixed.distance(22, 1), 2);
            assert_eq!(fixed.distance(24, 1), 0);
        }

        #[test]
        fn a_scalable_directory_suits_its_range() {
            let scalable = ThemeDirectory {
                min_size: 8,
                max_size: 64,
                ..directory(DirectoryType::Scalable, 48)
            };
            assert_eq!(scalable.distance(4, 1), 4);
            assert_eq!(scalable.distance(32, 1), 0);
            assert_eq!(scalable.distance(80, 1), 16);
        }

        #[test]
        fn a_threshold_directory_suits_sizes_within_its_threshold() {
            let threshold = directory(DirectoryType::Threshold, 24);
            assert_eq!(threshold.distance(21, 1), 3);
            assert_eq!(threshold.distance(22, 1), 0);
            assert_eq!(threshold.distance(27, 1), 3);
        }

        #[test]
        fn sizes_are_compared_in_pixels() {
            let doubled = ThemeDirectory {
                scale: 2,
                ..directory(DirectoryType::Fixed, 16)
            };
            assert_eq!(doubled.distance(16, 2), 0);
            assert_eq!(doubled.distance(32, 1), 0);
            assert_eq!(doubled.distance(16, 1), 16);
        }
    }

    mod directories {
        use super::*;

        const PAPIRUS: &str = "[Icon Theme]\n\
                               Inherits=breeze\n\
                               Directories=24x24/status,32x32/status,32x32/actions\n\
                               [24x24/status]\nSize=24\nContext=Status\nType=Fixed\n\
                               [32x32/status]\nSize=32\nContext=Status\nType=Fixed\n\
                               [32x32/actions]\nSize=32\nContext=Actions\nType=Fixed\n";

        const BREEZE: &str = "[Icon Theme]\n\
                              Inherits=papirus\n\
                              Directories=22x22/status\n\
                              [22x22/status]\nSize=22\nContext=Status\nType=Fixed\n";

        fn found(bases: &[PathBuf], theme: Option<&str>) -> Vec<String> {
            directories(bases, theme, &["status"], (16, 2))
                .iter()
                .map(|path| path.strip_prefix(&bases[0]).unwrap().display().to_string())
                .collect()
        }

        #[test]
        fn a_theme_comes_before_its_parents_and_hicolor_and_suiting_the_size_first() {
            let icons = tree(&[
                ("papirus/index.theme", PAPIRUS),
                ("papirus/24x24/status/.keep", ""),
                ("papirus/32x32/status/.keep", ""),
                ("papirus/32x32/actions/.keep", ""),
                ("breeze/index.theme", BREEZE),
                ("breeze/22x22/status/.keep", ""),
                ("hicolor/16x16/status/.keep", ""),
            ]);
            assert_eq!(
                found(&[icons.path().to_path_buf()], Some("papirus")),
                [
                    "papirus/32x32/status",
                    "papirus/24x24/status",
                    "breeze/22x22/status",
                    "hicolor/16x16/status",
                ]
            );
        }

        #[test]
        fn a_theme_installed_nowhere_leaves_hicolor() {
            let icons = tree(&[("hicolor/22x22/status/.keep", "")]);
            assert_eq!(
                found(&[icons.path().to_path_buf()], Some("absent")),
                ["hicolor/22x22/status"]
            );
        }

        #[test]
        fn hicolors_index_is_followed_where_it_has_one() {
            let icons = tree(&[
                (
                    "hicolor/index.theme",
                    "[Icon Theme]\nDirectories=48x48/status\n[48x48/status]\nSize=48\nContext=Status\n",
                ),
                ("hicolor/48x48/status/.keep", ""),
                ("hicolor/22x22/status/.keep", ""),
            ]);
            assert_eq!(
                found(&[icons.path().to_path_buf()], None),
                ["hicolor/48x48/status"]
            );
        }

        #[test]
        fn an_index_that_is_no_regular_file_or_too_large_is_passed_over() {
            let icons = tree(&[
                ("linked/hicolor/22x22/status/.keep", ""),
                ("large/hicolor/22x22/status/.keep", ""),
                (
                    "large/hicolor/index.theme",
                    &"#".repeat(LARGEST_INDEX as usize + 1),
                ),
            ]);
            std::os::unix::fs::symlink(
                "/dev/null",
                icons.path().join("linked/hicolor/index.theme"),
            )
            .unwrap();
            for base in ["linked", "large"] {
                assert_eq!(
                    found(&[icons.path().join(base)], None),
                    ["hicolor/22x22/status"],
                    "{base}"
                );
            }
        }

        #[test]
        fn a_long_chain_of_parents_is_followed_only_so_far() {
            let icons = tempfile::tempdir().unwrap();
            for theme in 0..=MOST_THEMES {
                let dir = icons.path().join(format!("t{theme}"));
                fs::create_dir(&dir).unwrap();
                fs::write(
                    dir.join("index.theme"),
                    format!("[Icon Theme]\nInherits=t{}\n", theme + 1),
                )
                .unwrap();
            }

            let themes = chain(&[icons.path().to_path_buf()], "t0");

            assert_eq!(themes.len(), MOST_THEMES);
        }

        #[test]
        fn parents_installed_nowhere_count_as_searched() {
            let absent: String = (0..MOST_THEMES).map(|each| format!("t{each},")).collect();
            let icons = tree(&[
                (
                    "breeze/index.theme",
                    &format!("[Icon Theme]\nInherits={absent}papirus\n"),
                ),
                ("papirus/index.theme", PAPIRUS),
            ]);

            let themes = chain(&[icons.path().to_path_buf()], "breeze");

            assert_eq!(themes, [("breeze".to_string(), Vec::new())]);
        }

        #[test]
        fn hicolors_layout_is_read_only_so_far() {
            let icons = tempfile::tempdir().unwrap();
            for context in 0..=MOST_DIRECTORIES {
                fs::create_dir_all(icons.path().join(format!("hicolor/22x22/{context}"))).unwrap();
            }

            assert_eq!(
                laid_out(&[icons.path().to_path_buf()]).len(),
                MOST_DIRECTORIES
            );
        }

        #[test]
        fn a_size_past_any_icons_is_no_directory() {
            assert_eq!(
                sized("9223372036854775807x9223372036854775807/status"),
                None
            );
        }

        #[test]
        fn among_equally_suited_directories_the_earlier_base_comes_first() {
            let own = tree(&[("hicolor/22x22/status/.keep", "")]);
            let system = own.path().join("system");
            fs::create_dir_all(system.join("hicolor/22x22/status")).unwrap();
            fs::create_dir_all(system.join("hicolor/scalable/status")).unwrap();
            assert_eq!(
                found(&[own.path().to_path_buf(), system], None),
                [
                    "system/hicolor/scalable/status",
                    "hicolor/22x22/status",
                    "system/hicolor/22x22/status",
                ]
            );
        }
    }
}

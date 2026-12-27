//! Which directory serves an app module, and the `domicile://` origin the
//! engine names after it. `domicile open --app` and the shell's app list both
//! read it here, so the two cannot disagree. See
//! `docs/architecture/APP-MODULES.md`.

use std::fmt::Write as _;
use std::os::unix::ffi::OsStrExt as _;
use std::path::{Path, PathBuf};

use sha2::{Digest as _, Sha256};

/// Domicile's own apps that have an address, `domicile://<name>/`, by their
/// directory under `app-modules`.
pub const OWN_APPS: [&str; 3] = ["history", "scanner", "settings"];

/// One of Domicile's own apps, named by its address.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OwnApp {
    /// Its directory under `app-modules`: `history`, `scanner` or `settings`.
    pub name: &'static str,
    /// The page the address names, `privacy` in `domicile://settings/privacy`,
    /// which the app opens on as its `#<page>`.
    pub page: Option<String>,
}

/// The own app `target` is the address of, `domicile://<name>/<page>`, or
/// `None` for any other target. The page is not checked.
///
/// The scheme and name are not case-sensitive, and a query and fragment are
/// dropped. Only the names in [`OWN_APPS`] have an address, so no address runs
/// a directory Domicile did not install.
pub fn own_app_at(target: &str) -> Option<OwnApp> {
    const SCHEME: &str = "domicile://";
    let rest = target
        .get(..SCHEME.len())
        .filter(|scheme| scheme.eq_ignore_ascii_case(SCHEME))
        .map(|_| &target[SCHEME.len()..])?;
    let rest = rest.find(['?', '#']).map_or(rest, |at| &rest[..at]);
    let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
    let page = path.trim_end_matches('/');
    OWN_APPS
        .into_iter()
        .find(|name| host.eq_ignore_ascii_case(name))
        .map(|name| OwnApp {
            name,
            page: (!page.is_empty()).then(|| page.to_string()),
        })
}

/// An app module, resolved.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppEntry {
    /// The directory served at the app's address. Canonical, because the
    /// engine names the app's origin after it: one directory is one app.
    /// Domicile's own apps have a [`kept_root`] instead, and a named module a
    /// [`named_root`].
    pub root: PathBuf,
    /// The module's file name under `root`.
    pub module: PathBuf,
}

/// Resolves `entry` against `cwd`, following links. The desktop does not share
/// this working directory.
pub fn app_entry(entry: &Path, cwd: &Path) -> Result<AppEntry, String> {
    let file = cwd
        .join(entry)
        .canonicalize()
        .map_err(|why| format!("cannot find the app module {}: {why}", entry.display()))?;
    if !file.is_file() {
        return Err(format!(
            "{} is not a file. An app is the JavaScript module whose main export \
             Domicile calls.",
            entry.display()
        ));
    }
    match (file.parent(), file.file_name()) {
        (Some(root), Some(module)) => Ok(AppEntry {
            root: root.to_path_buf(),
            module: PathBuf::from(module),
        }),
        _ => unreachable!("a canonical file has a directory and a name"),
    }
}

/// The root of Domicile's own app `name`: a link in `state`, Domicile's state
/// directory, that stays where it is when an update installs the app
/// elsewhere, as every one does with Nix.
pub fn kept_root(state: &Path, name: &str) -> PathBuf {
    state.join("app-modules").join(name)
}

/// The origin of the app served from `root`, as the engine's `AppHostFor`
/// (`components/domicile/browser/app_roots.cc`) names it: `app-` and the
/// first 16 bytes of SHA-256 of the path, in lowercase hex.
pub fn origin(root: &Path) -> String {
    let hash = Sha256::digest(root.as_os_str().as_bytes());
    hash.iter()
        .take(16)
        .fold(String::from("domicile://app-"), |mut origin, byte| {
            let _ = write!(origin, "{byte:02x}");
            origin
        })
}

/// Why `name` cannot keep an app module's root.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error(
    "{name:?} cannot name an app: a name is 1 to 64 of a-z, 0-9, '.', '_' and \
     '-', and starts with a letter or digit"
)]
pub struct BadName {
    pub name: String,
}

/// The root of the app module named `name`, `domicile open --app --name`: a
/// link in `state` that stays where it is when an update installs the module
/// elsewhere, so the app keeps its origin, grants and storage.
///
/// One spelling per name, in ASCII, so no two names reach one directory and no
/// name leaves `app-roots`.
pub fn named_root(state: &Path, name: &str) -> Result<PathBuf, BadName> {
    let named = (1..=64).contains(&name.len())
        && name
            .bytes()
            .next()
            .is_some_and(|first| first.is_ascii_alphanumeric())
        && name.bytes().all(|byte| {
            byte.is_ascii_lowercase() || byte.is_ascii_digit() || b"._-".contains(&byte)
        });
    named
        .then(|| state.join("app-roots").join(name))
        .ok_or_else(|| BadName {
            name: name.to_string(),
        })
}

/// `open --app`'s flags, each a flag and its value, in any order before the
/// target. The values are as given: the caller checks them.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AppFlags {
    pub id: Option<String>,
    pub reuse: Option<String>,
    pub profile: Option<String>,
    pub name: Option<String>,
}

/// A flag of `open --app` given last, with no value after it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FlagWithoutValue {
    pub flag: String,
}

/// Takes `open --app`'s flags off the front of `args`, which then starts with
/// the target. A flag given twice keeps its last value.
pub fn app_flags(
    args: &mut std::iter::Peekable<impl Iterator<Item = String>>,
) -> Result<AppFlags, FlagWithoutValue> {
    let mut flags = AppFlags::default();
    while let Some(flag) =
        args.next_if(|word| ["--id", "--reuse", "--profile", "--name"].contains(&word.as_str()))
    {
        let value = Some(
            args.next()
                .ok_or_else(|| FlagWithoutValue { flag: flag.clone() })?,
        );
        match flag.as_str() {
            "--id" => flags.id = value,
            "--reuse" => flags.reuse = value,
            "--profile" => flags.profile = value,
            _ => flags.name = value,
        }
    }
    Ok(flags)
}

/// The origin of the app module `argv` runs, or `None` when it runs none, or
/// none that `domicile open --app` would run.
///
/// An app module runs as `domicile open --app [--name NAME] <module>[#page]`,
/// with an absolute module, or `domicile open --app domicile://<name>/`, one
/// of Domicile's own apps. A named module and an own app have their root
/// under `state`. The module must exist, as it must for the launcher.
pub fn command_origin(argv: &[String], state: Option<&Path>) -> Option<String> {
    let mut words = argv.iter().cloned().peekable();
    let binary = words.next()?;
    if Path::new(&binary).file_name()? != "domicile"
        || words.next()? != "open"
        || words.next()? != "--app"
    {
        return None;
    }
    let flags = app_flags(&mut words).ok()?;
    let target = words.next()?;
    if words.next().is_some() || flags.id.is_some() || flags.profile.is_some() {
        return None;
    }
    if let Some(own) = own_app_at(&target) {
        return flags
            .name
            .is_none()
            .then(|| state.map(|state| origin(&kept_root(state, own.name))))
            .flatten();
    }
    let module = Path::new(&target);
    if !module.is_absolute() {
        return None;
    }
    let entry = app_entry(module, Path::new("/")).or_else(|_| {
        let (entry, _) = target.split_once('#').ok_or(())?;
        app_entry(Path::new(entry), Path::new("/")).map_err(|_| ())
    });
    let entry = entry.ok()?;
    match flags.name {
        Some(name) => named_root(state?, &name).ok().map(|root| origin(&root)),
        None => Some(origin(&entry.root)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The engine's own case, `AnAppsHostIsTheHashOfItsRoot` in
    /// `app_roots_unittest.cc`: this copy of the rule must agree with it.
    #[test]
    fn an_origin_is_the_engines_hash_of_the_root() {
        assert_eq!(
            origin(Path::new("/opt/notes")),
            "domicile://app-3f34b27d8967e876d882c16c62df92be"
        );
    }

    fn argv(words: &[&str]) -> Vec<String> {
        words.iter().map(ToString::to_string).collect()
    }

    #[test]
    fn a_module_path_is_named_after_its_canonical_directory() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("notes")).unwrap();
        std::fs::write(dir.path().join("notes/notes.js"), "").unwrap();
        std::os::unix::fs::symlink(dir.path().join("notes"), dir.path().join("linked")).unwrap();
        let module = dir.path().join("linked/notes.js");

        assert_eq!(
            command_origin(
                &argv(&["/bin/domicile", "open", "--app", module.to_str().unwrap()]),
                None,
            ),
            Some(origin(&dir.path().canonicalize().unwrap().join("notes"))),
        );
    }

    #[test]
    fn an_own_app_is_named_after_its_kept_root() {
        let state = Path::new("/home/me/.local/state/domicile");

        assert_eq!(
            command_origin(
                &argv(&["/bin/domicile", "open", "--app", "domicile://Scanner/"]),
                Some(state),
            ),
            Some(origin(&state.join("app-modules/scanner"))),
        );
        assert_eq!(
            command_origin(
                &argv(&["/bin/domicile", "open", "--app", "domicile://scanner/"]),
                None,
            ),
            None,
        );
    }

    #[test]
    fn a_named_module_is_named_after_its_kept_root_whatever_the_flag_order() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("camera.js"), "").unwrap();
        let module = dir.path().join("camera.js");
        let module = module.to_str().unwrap();
        let state = Path::new("/state");
        let kept = Some(origin(&state.join("app-roots/camera")));

        for words in [
            &["/bin/domicile", "open", "--app", "--name", "camera", module][..],
            &[
                "/bin/domicile",
                "open",
                "--app",
                "--reuse",
                "new",
                "--name",
                "camera",
                module,
            ],
            &[
                "/bin/domicile",
                "open",
                "--app",
                "--name",
                "camera",
                &format!("{module}#roll"),
            ],
        ] {
            assert_eq!(command_origin(&argv(words), Some(state)), kept, "{words:?}");
        }
        assert_eq!(
            command_origin(
                &argv(&["/bin/domicile", "open", "--app", "--name", "camera", module]),
                None
            ),
            None,
        );
    }

    #[test]
    fn a_name_is_one_ascii_spelling_inside_app_roots() {
        let state = Path::new("/state");
        assert_eq!(
            named_root(state, "camera-2.x_y"),
            Ok(state.join("app-roots/camera-2.x_y"))
        );
        for name in [
            "",
            "..",
            ".hidden",
            "-x",
            "a/b",
            "../app-modules/settings",
            "Camera",
            "c\u{e4}mera",
            &"a".repeat(65),
        ] {
            assert!(named_root(state, name).is_err(), "{name:?}");
        }
    }

    #[test]
    fn other_commands_run_no_app_module() {
        let state = Some(Path::new("/state"));
        for words in [
            &["/bin/firefox", "open", "--app", "domicile://scanner/"][..],
            &["/bin/domicile", "open", "/etc/hosts"],
            &["/bin/domicile", "open", "--app", "notes/notes.js"],
            &["/bin/domicile", "open", "--app", "/no/such/module.js"],
            &["/bin/domicile", "open", "--app", "domicile://nothing/"],
            &[
                "/bin/domicile",
                "open",
                "--app",
                "domicile://scanner/",
                "--id",
                "1",
            ],
            &["/bin/domicile-settings"],
            &[
                "/bin/domicile",
                "open",
                "--app",
                "--name",
                "scanner",
                "domicile://scanner/",
            ],
            &["/bin/domicile", "open", "--app", "--id", "x", "/etc/hosts"],
            &[
                "/bin/domicile",
                "open",
                "--app",
                "--name",
                "../x",
                "/etc/hosts",
            ],
            &["/bin/domicile", "open", "--app", "--name"],
        ] {
            assert_eq!(command_origin(&argv(words), state), None, "{words:?}");
        }
    }
}

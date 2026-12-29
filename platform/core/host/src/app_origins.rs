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
    /// Domicile's own apps have a [`kept_root`] instead.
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

/// The origin of the app module `argv` runs, or `None` when it runs none.
///
/// An app module runs as `domicile open --app <module>`, with an absolute
/// module, or `domicile open --app domicile://<name>/`, one of Domicile's own
/// apps, whose root is under `state`. The module must exist: the origin is
/// named after the directory it is in.
pub fn command_origin(argv: &[String], state: Option<&Path>) -> Option<String> {
    let [binary, open, app, target] = argv else {
        return None;
    };
    if Path::new(binary).file_name()? != "domicile" || open != "open" || app != "--app" {
        return None;
    }
    match own_app_at(target) {
        Some(own) => Some(origin(&kept_root(state?, own.name))),
        None => {
            let module = Path::new(target);
            module
                .is_absolute()
                .then(|| app_entry(module, Path::new("/")).ok())
                .flatten()
                .map(|entry| origin(&entry.root))
        }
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
        ] {
            assert_eq!(command_origin(&argv(words), state), None, "{words:?}");
        }
    }
}

//! The desktop entries that start the desk config's `electron.apps` on the
//! engine. See "Running an app" in `docs/architecture/ELECTRON-APPS.md`.
//!
//! Each is a copy of the app's own entry whose `Exec` lines run
//! `domicile open --electron <id> -- <the original Exec>`. They go in a
//! directory first on the desk's `XDG_DATA_DIRS`, so whatever starts the
//! entry by its id (a shell's launcher, a link through `domicile open` or GIO,
//! a press on a notification) starts it on the engine, with no shell
//! knowing. The original `Exec` stays as the fallback.
//!
//! Beside them, in `bin/`, a script named after each app's program runs it
//! the same way. That directory is on the desk's `PATH`, so a program started
//! by name (`domicile exec slack`, `slack` in a terminal) runs on the engine
//! too, not on the app's own Electron next to the engine's instance.

use std::fs;
use std::io;
use std::os::unix::fs::PermissionsExt as _;
use std::path::{Path, PathBuf};

use domicile_xdg::desktop_entry::DesktopEntry;

/// The line marking an entry as one of these, so a later write removes only
/// its own.
const MARK: &str = "X-Domicile-Electron=true";

/// Keys dropped from the copy. `DBusActivatable` would have GIO start the
/// app through its D-Bus service instead of `Exec`, and `TryExec` names the
/// app's program, which `domicile` replaces.
const DROPPED: [&str; 2] = ["DBusActivatable", "TryExec"];

/// The entry `entry`, desktop file id `id`, with each `Exec` line in any
/// group running it through `domicile open --electron`, marked as written
/// here.
pub fn on_the_engine(entry: &str, id: &str) -> String {
    let mut out = String::with_capacity(entry.len() + 64);
    for line in entry.lines() {
        let trimmed = line.trim_start();
        let key = trimmed.split('=').next().unwrap_or_default().trim_end();
        if DROPPED.contains(&key) {
            continue;
        }
        match (key, trimmed.split_once('=')) {
            ("Exec", Some((_, exec))) => {
                out.push_str(&format!(
                    "Exec=domicile open --electron {id} -- {}\n",
                    exec.trim_start()
                ));
            }
            _ => {
                out.push_str(line);
                out.push('\n');
            }
        }
        if trimmed == "[Desktop Entry]" {
            out.push_str(MARK);
            out.push('\n');
        }
    }
    out
}

/// The marked line of a script [`shim`] writes.
const SHIM_MARK: &str = "# X-Domicile-Electron=true";

/// `word` quoted for `sh`.
fn quoted(word: &str) -> String {
    format!("'{}'", word.replace('\'', r"'\''"))
}

/// The script that runs `program`, the program of entry `id`, through
/// `domicile open --electron` with the arguments it is given.
fn shim(id: &str, program: &Path) -> String {
    format!(
        "#!/bin/sh\n{SHIM_MARK}\nexec domicile open --electron {} -- {} \"$@\"\n",
        quoted(id),
        quoted(&program.to_string_lossy())
    )
}

/// `program` as a path: itself if it names one, else the first file of that
/// name in `path`.
fn located(program: &str, path: &[PathBuf]) -> Option<PathBuf> {
    match program.contains('/') {
        true => Some(PathBuf::from(program)),
        false => path
            .iter()
            .map(|dir| dir.join(program))
            .find(|candidate| candidate.is_file()),
    }
}

/// Removes the files in `dir` marked with `mark` whose name is not in
/// `kept`.
fn remove_unkept(dir: &Path, mark: &str, kept: &[String]) -> io::Result<()> {
    for listed in fs::read_dir(dir)? {
        let path = listed?.path();
        let ours = fs::read_to_string(&path)
            .map(|text| text.lines().any(|line| line == mark))
            .unwrap_or(false);
        let is_kept = path
            .file_name()
            .is_some_and(|name| kept.iter().any(|each| name == each.as_str()));
        if ours && !is_kept {
            fs::remove_file(&path)?;
        }
    }
    Ok(())
}

/// What [`write_electron_entries`] did.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Written {
    /// The ids written.
    pub written: Vec<String>,
    /// The ids no directory has an entry for.
    pub missing: Vec<String>,
    /// The ids whose own entry is in the data home, which comes before every
    /// `XDG_DATA_DIRS` directory, so the copy is never read. Each with the
    /// entry that wins.
    pub shadowed: Vec<(String, PathBuf)>,
    /// The apps written that got no script on `PATH`, so starting their
    /// program by name runs its own Electron.
    pub unshimmed: Vec<Unshimmed>,
}

/// An app [`write_electron_entries`] wrote no script for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Unshimmed {
    pub id: String,
    /// The program its `Exec` runs, empty for [`Why::NoProgram`].
    pub program: String,
    pub why: Why,
}

/// Why an app got no script.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Why {
    /// Its entry has no program to run outside a terminal.
    NoProgram,
    /// Its program is named without a path and is on no directory of `PATH`.
    NotOnThePath,
    /// Its program is not an Electron app's, as an `Exec` of `env` or `sh`
    /// is not, and a script would take that name for every app.
    NotElectron,
    /// The app `by` has a program of the same name.
    Taken { by: String },
}

/// Writes [`on_the_engine`] copies of `apps`, desktop file ids, into
/// `out/applications`, and removes the copies it wrote before for any other
/// id.
///
/// Each app's entry is the first `<dir>/<id>` of `application_dirs`, highest
/// priority first, which must not include `out`'s. `data_home` is the data
/// home's `applications` directory, whose entries the copies can't override.
/// An id without `.desktop` has it added.
///
/// Writes the [`shim`] of each app's program into `out/bin`, finding a
/// program named without a path on `path_dirs`, which must not include
/// `out/bin`, and removes the shims it wrote before for any other program.
/// Only a program `is_electron` takes gets one.
pub fn write_electron_entries(
    apps: &[String],
    application_dirs: &[PathBuf],
    data_home: Option<&Path>,
    path_dirs: &[PathBuf],
    is_electron: &dyn Fn(&Path) -> bool,
    out: &Path,
) -> io::Result<Written> {
    let applications = out.join("applications");
    fs::create_dir_all(&applications)?;
    let ids: Vec<String> = apps
        .iter()
        .map(|app| match app.ends_with(".desktop") {
            true => app.clone(),
            false => format!("{app}.desktop"),
        })
        .collect();
    remove_unkept(&applications, MARK, &ids)?;
    let bin = out.join("bin");
    fs::create_dir_all(&bin)?;
    let mut programs = Vec::new();
    let mut written = Written::default();
    for id in ids {
        let found = application_dirs
            .iter()
            .map(|dir| dir.join(&id))
            .find(|path| path.is_file());
        match found {
            None => written.missing.push(id),
            Some(path) => {
                if data_home.is_some_and(|home| path.parent() == Some(home)) {
                    written.shadowed.push((id.clone(), path.clone()));
                }
                let entry = fs::read_to_string(&path)?;
                fs::write(applications.join(&id), on_the_engine(&entry, &id))?;
                let program = DesktopEntry::parse(&id, &entry)
                    .and_then(|parsed| parsed.command(None))
                    .and_then(|argv| argv.into_iter().next());
                match script_for(&id, program, path_dirs, is_electron, &programs) {
                    Ok((name, at)) => {
                        let partial = bin.join(format!(".{name}.partial"));
                        fs::write(&partial, shim(&id, &at))?;
                        fs::set_permissions(&partial, fs::Permissions::from_mode(0o755))?;
                        fs::rename(&partial, bin.join(&name))?;
                        programs.push((name, id.clone()));
                    }
                    Err(unshimmed) => written.unshimmed.push(unshimmed),
                }
                written.written.push(id);
            }
        }
    }
    let names: Vec<String> = programs.into_iter().map(|(name, _)| name).collect();
    remove_unkept(&bin, SHIM_MARK, &names)?;
    Ok(written)
}

/// The script name and program path for app `id`, whose `Exec` runs
/// `program`, given the `(name, id)` of the scripts already taken.
fn script_for(
    id: &str,
    program: Option<String>,
    path_dirs: &[PathBuf],
    is_electron: &dyn Fn(&Path) -> bool,
    taken: &[(String, String)],
) -> Result<(String, PathBuf), Unshimmed> {
    let unshimmed = |program: &str, why| Unshimmed {
        id: id.to_string(),
        program: program.to_string(),
        why,
    };
    let program = program.ok_or_else(|| unshimmed("", Why::NoProgram))?;
    let at = located(&program, path_dirs).ok_or_else(|| unshimmed(&program, Why::NotOnThePath))?;
    if !is_electron(&at) {
        return Err(unshimmed(&program, Why::NotElectron));
    }
    let name = at
        .file_name()
        .expect("a program path names a file")
        .to_string_lossy()
        .into_owned();
    match taken.iter().find(|(each, _)| *each == name) {
        Some((_, by)) => Err(unshimmed(&program, Why::Taken { by: by.clone() })),
        None => Ok((name, at)),
    }
}

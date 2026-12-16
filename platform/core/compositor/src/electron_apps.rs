//! Writes the desktop entries and `PATH` scripts that run the config's
//! `electron.apps` on the engine, at startup and on each reload that changes
//! the list. See `domicile_host::electron_entries`.

use std::path::{Path, PathBuf};

use tracing::{error, info};

use domicile_host::electron_entries::{write_electron_entries, Why};
use domicile_launch::electron_app::electron_app;
use domicile_xdg::base_dirs::{home, process_env, BaseDir};
use domicile_xdg::data_dirs::data_dirs;

use crate::spawning::the_path;

/// Writes the entries for `apps` into `out`, from the entries this
/// compositor's data directories hold, less `out`'s own, and the scripts for
/// their programs, found on this compositor's `PATH`, less `out/bin`.
///
/// An app without an entry, whose entry is in the data home where no copy
/// can override it, or that gets no script, is logged as an error: starting
/// it that way runs its own Electron. A program gets a script only if
/// `domicile open --electron` takes it, so a script never takes the name of
/// a launcher such as `env`.
pub fn write_the_electron_entries(out: &Path, apps: &[String]) {
    let dirs = data_dirs(&process_env);
    let data_home = home(BaseDir::Data, &process_env).map(|dir| dir.join("applications"));
    let applications: Vec<PathBuf> = dirs
        .iter()
        .filter(|dir| dir.as_path() != out)
        .map(|dir| dir.join("applications"))
        .collect();
    let scripts = out.join("bin");
    let path_dirs: Vec<PathBuf> = the_path()
        .iter()
        .flat_map(std::env::split_paths)
        .filter(|dir| *dir != scripts)
        .collect();
    let is_electron = |program: &Path| {
        electron_app(&program.to_string_lossy(), &[], Path::new("/"), &[], None).is_ok()
    };
    match write_electron_entries(
        apps,
        &applications,
        data_home.as_deref(),
        &path_dirs,
        &is_electron,
        out,
    ) {
        Ok(written) => {
            if !written.written.is_empty() {
                info!(apps = ?written.written, "these Electron apps start on the engine");
            }
            for id in written.missing {
                error!(
                    "electron.apps lists {id}, but no data directory has that desktop \
                     entry, so nothing runs it on the engine"
                );
            }
            for (id, entry) in written.shadowed {
                error!(
                    "electron.apps lists {id}, but {} comes before every other data \
                     directory, so starting {id} runs its own Electron. Remove it, or \
                     run `domicile open --electron {id}` from it",
                    entry.display()
                );
            }
            for unshimmed in written.unshimmed {
                let (id, program) = (unshimmed.id, unshimmed.program);
                let why = match unshimmed.why {
                    Why::NoProgram => "its entry runs no program outside a terminal".to_string(),
                    Why::NotOnThePath => format!("{program} is on no directory of PATH"),
                    Why::NotElectron => format!("{program} is not an Electron app"),
                    Why::Taken { by } => format!("{by}'s program has the same name"),
                };
                error!(
                    "electron.apps lists {id}, but {why}, so nothing on PATH runs it \
                     on the engine by name"
                );
            }
        }
        Err(why) => error!(
            "cannot write the entries that run electron.apps on the engine in {}: {why}",
            out.display()
        ),
    }
}

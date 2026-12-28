//! What a notification says about a config the desktop does not run.
//!
//! A toast shows about two lines, so each body leads with what is wrong.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use domicile_config::is_module;

use crate::notification::{close, notify};

/// What the launcher says before why the builder failed.
pub const DID_NOT_BUILD: &str = "the shell did not build: ";

/// A notification about the config.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConfigNotice {
    pub summary: String,
    pub body: String,
}

impl ConfigNotice {
    /// A login passed over `config`, as `why` says. `then` is what it runs on
    /// instead.
    pub fn mistake(config: &Path, why: &str, then: &str) -> Self {
        Self {
            summary: format!("{} has a mistake", name(config)),
            body: format!("{}\n{then}", reason(config, why)),
        }
    }

    /// The shell `config` names does not build or is missing, as `why` says, so
    /// a login started on Domicile's own. An edit to a module config rebuilds
    /// the shell; any other config is read at the next login.
    pub fn shell_did_not_start(config: &Path, why: &str) -> Self {
        let then = if is_module(config) {
            "The desktop started on Domicile's own, and loads yours once you fix it."
        } else {
            "The desktop started on Domicile's own. Fix yours, then log in again."
        };
        Self {
            summary: "Your shell did not start".into(),
            body: format!("{}\n{then}", reason(config, why)),
        }
    }

    /// An edit to `config` did not load, as `why` says.
    pub fn did_not_reload(config: &Path, why: &str) -> Self {
        Self {
            summary: format!("{} did not reload", name(config)),
            body: reason(config, why),
        }
    }

    /// A login found `configs`, which are all in one directory, and runs none
    /// of them.
    pub fn several(configs: &[PathBuf]) -> Self {
        let names: Vec<String> = configs.iter().map(|config| name(config)).collect();
        Self {
            summary: "You have more than one config".into(),
            body: format!(
                "Keep one of {} in {}, then log out and in. Until then the desktop is on the \
                 last settings that worked.",
                names.join(" and "),
                configs[0]
                    .parent()
                    .expect("a config is in the config directory")
                    .display()
            ),
        }
    }
}

/// The notification up about the config. There is one at most: a later one
/// takes its place, and it goes once the config is fixed.
#[derive(Debug, Default)]
pub struct ConfigNoticeUp(Mutex<Option<u32>>);

impl ConfigNoticeUp {
    /// Shows `notice` through the server on `bus`.
    pub fn say(&self, bus: &zbus::Connection, notice: &ConfigNotice) -> Result<(), zbus::Error> {
        self.fixed(|| Ok(bus.clone()))?;
        let id = notify(bus, "", &notice.summary, &notice.body)?;
        *self.0.lock().expect("nothing panics holding the id") = Some(id);
        Ok(())
    }

    /// Takes the notification down, if one is up, through the server on `bus`.
    pub fn fixed(
        &self,
        bus: impl FnOnce() -> Result<zbus::Connection, zbus::Error>,
    ) -> Result<(), zbus::Error> {
        let id = self.0.lock().expect("nothing panics holding the id").take();
        match id {
            Some(id) => close(&bus()?, id),
            None => Ok(()),
        }
    }

    /// The compositor that showed it ended, and the next one counts its
    /// notifications from the start.
    pub fn forget(&self) {
        *self.0.lock().expect("nothing panics holding the id") = None;
    }
}

/// `why` without what the title says, the builder's stack and what follows it,
/// or the folder `config` is in.
fn reason(config: &Path, why: &str) -> String {
    let why = why
        .strip_prefix(DID_NOT_BUILD)
        .unwrap_or(why)
        .lines()
        .skip_while(|line| line.is_empty() || line.starts_with("Build failed with "))
        .take_while(|line| !is_a_stack_frame(line))
        .collect::<Vec<_>>()
        .join("\n");
    let why = why.trim_end();
    match config.parent() {
        Some(folder) => why.replace(&format!("{}/", folder.display()), ""),
        None => why.to_string(),
    }
}

fn is_a_stack_frame(line: &str) -> bool {
    line.starts_with(' ') && line.trim_start().starts_with("at ")
}

fn name(config: &Path) -> String {
    config
        .file_name()
        .unwrap_or(config.as_os_str())
        .to_string_lossy()
        .into_owned()
}

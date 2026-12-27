//! The XDG base directories: the homes where a user's config, data, state
//! and cache go, and the search paths beneath them.
//!
//! Per the spec, a relative or empty variable is ignored, since it would
//! resolve against whatever directory a process started in. So is a
//! relative `HOME`, and a relative entry of a search path.
//!
//! Each takes the environment as a function, [`process_env`] for the
//! process's own, so a test can give its own.

use std::path::PathBuf;

/// One of the base directories a user writes to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BaseDir {
    /// `XDG_CONFIG_HOME`, else `~/.config`.
    Config,
    /// `XDG_DATA_HOME`, else `~/.local/share`.
    Data,
    /// `XDG_STATE_HOME`, else `~/.local/state`.
    State,
    /// `XDG_CACHE_HOME`, else `~/.cache`.
    Cache,
}

impl BaseDir {
    /// The variable that sets it.
    pub fn variable(self) -> &'static str {
        match self {
            BaseDir::Config => "XDG_CONFIG_HOME",
            BaseDir::Data => "XDG_DATA_HOME",
            BaseDir::State => "XDG_STATE_HOME",
            BaseDir::Cache => "XDG_CACHE_HOME",
        }
    }

    /// Where it is under `HOME` when its variable is unset.
    pub fn under_home(self) -> &'static str {
        match self {
            BaseDir::Config => ".config",
            BaseDir::Data => ".local/share",
            BaseDir::State => ".local/state",
            BaseDir::Cache => ".cache",
        }
    }
}

/// The process's own environment, as this crate's readers ask it: a
/// variable's value, `None` when it is unset or not UTF-8.
///
/// Only the variables named here can be read through it, each by name, so
/// the security gate sees every variable it hands out
/// (docs/PACKAGE-POLICY.md). A reader that asks for another is a bug, and
/// panics.
pub fn process_env(name: &str) -> Option<String> {
    let value = match name {
        "HOME" => std::env::var("HOME"),
        "XCURSOR_PATH" => std::env::var("XCURSOR_PATH"),
        "XDG_CACHE_HOME" => std::env::var("XDG_CACHE_HOME"),
        "XDG_CONFIG_DIRS" => std::env::var("XDG_CONFIG_DIRS"),
        "XDG_CONFIG_HOME" => std::env::var("XDG_CONFIG_HOME"),
        "XDG_DATA_DIRS" => std::env::var("XDG_DATA_DIRS"),
        "XDG_DATA_HOME" => std::env::var("XDG_DATA_HOME"),
        "XDG_STATE_HOME" => std::env::var("XDG_STATE_HOME"),
        // desk_terminal::VARIABLE, which a test below holds to this name.
        "DOMICILE_TERMINAL" => std::env::var("DOMICILE_TERMINAL"),
        other => panic!("process_env doesn't read {other}: name it in process_env"),
    };
    value.ok()
}

/// The home of `dir`, from the environment `env` gives.
///
/// `None` when neither its variable nor `HOME` is an absolute path. Nothing
/// invents a place to keep a user's files.
pub fn home(dir: BaseDir, env: &dyn Fn(&str) -> Option<String>) -> Option<PathBuf> {
    let absolute = |value: String| {
        let path = PathBuf::from(value);
        path.is_absolute().then_some(path)
    };
    env(dir.variable()).and_then(absolute).or_else(|| {
        env("HOME")
            .and_then(absolute)
            .map(|home| home.join(dir.under_home()))
    })
}

/// The directories the search path `variable` lists, highest priority first,
/// or `default`'s when it is unset or empty, such as `XDG_DATA_DIRS`. A
/// relative entry is ignored.
pub fn search_path(
    variable: &str,
    default: &str,
    env: &dyn Fn(&str) -> Option<String>,
) -> Vec<PathBuf> {
    let listed = env(variable).filter(|set| !set.is_empty());
    std::env::split_paths(listed.as_deref().unwrap_or(default))
        .filter(|dir| dir.is_absolute())
        .collect()
}

/// Domicile's own directory under the state home: where it keeps what is
/// worth keeping but is not configuration, such as the engine's profile and
/// agents' sign-ins. It may not exist yet.
pub fn domicile_state(env: &dyn Fn(&str) -> Option<String>) -> Option<PathBuf> {
    home(BaseDir::State, env).map(|state| state.join("domicile"))
}

/// The file that says setup opens at the next login: made at the first, and
/// removed once the person finishes or skips it.
pub fn setup_pending(env: &dyn Fn(&str) -> Option<String>) -> Option<PathBuf> {
    domicile_state(env).map(|directory| directory.join("setup-pending"))
}

#[cfg(test)]
mod tests {
    #[test]
    fn process_env_reads_every_variable_this_crate_asks_for() {
        for dir in [
            BaseDir::Config,
            BaseDir::Data,
            BaseDir::State,
            BaseDir::Cache,
        ] {
            let _ = process_env(dir.variable());
        }
        for name in [
            "HOME",
            "XCURSOR_PATH",
            "XDG_CONFIG_DIRS",
            "XDG_DATA_DIRS",
            crate::desk_terminal::VARIABLE,
        ] {
            let _ = process_env(name);
        }
    }

    #[test]
    #[should_panic(expected = "process_env doesn't read PATH")]
    fn process_env_refuses_a_variable_it_does_not_name() {
        let _ = process_env("PATH");
    }

    use super::*;

    fn env<'a>(pairs: &'a [(&'a str, &'a str)]) -> impl Fn(&str) -> Option<String> + 'a {
        move |name| {
            pairs
                .iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| value.to_string())
        }
    }

    #[test]
    fn the_variable_wins_over_home() {
        let env = env(&[("XDG_STATE_HOME", "/state"), ("HOME", "/home/u")]);
        assert_eq!(home(BaseDir::State, &env), Some(PathBuf::from("/state")));
    }

    #[test]
    fn each_falls_back_under_home() {
        let env = env(&[("HOME", "/home/u")]);
        assert_eq!(
            home(BaseDir::Config, &env),
            Some(PathBuf::from("/home/u/.config"))
        );
        assert_eq!(
            home(BaseDir::Data, &env),
            Some(PathBuf::from("/home/u/.local/share"))
        );
        assert_eq!(
            home(BaseDir::State, &env),
            Some(PathBuf::from("/home/u/.local/state"))
        );
    }

    #[test]
    fn a_relative_or_empty_variable_is_ignored() {
        for set in ["state", ""] {
            let pairs = [("XDG_STATE_HOME", set), ("HOME", "/home/u")];
            let env = env(&pairs);
            assert_eq!(
                home(BaseDir::State, &env),
                Some(PathBuf::from("/home/u/.local/state"))
            );
        }
    }

    #[test]
    fn a_relative_home_is_no_home() {
        let env = env(&[("HOME", "home/u")]);
        assert_eq!(home(BaseDir::Config, &env), None);
    }

    #[test]
    fn the_cache_falls_back_under_home_too() {
        let env = env(&[("HOME", "/home/u")]);
        assert_eq!(
            home(BaseDir::Cache, &env),
            Some(PathBuf::from("/home/u/.cache"))
        );
    }

    #[test]
    fn a_search_path_lists_its_absolute_entries_else_its_default() {
        let set = env(&[("XDG_DATA_DIRS", "/a:relative:/b")]);
        assert_eq!(
            search_path("XDG_DATA_DIRS", "/usr/share", &set),
            [PathBuf::from("/a"), PathBuf::from("/b")]
        );
        for unset in [env(&[]), env(&[("XDG_DATA_DIRS", "")])] {
            assert_eq!(
                search_path("XDG_DATA_DIRS", "/usr/local/share:/usr/share", &unset),
                [
                    PathBuf::from("/usr/local/share"),
                    PathBuf::from("/usr/share")
                ]
            );
        }
    }

    #[test]
    fn domicile_keeps_its_state_in_its_own_directory() {
        let env = env(&[("HOME", "/home/u")]);
        assert_eq!(
            domicile_state(&env),
            Some(PathBuf::from("/home/u/.local/state/domicile"))
        );
    }
}

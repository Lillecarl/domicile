//! What a login starts on when the usual config has a mistake.

use std::io::{BufRead, BufReader, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::UnixListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::channel;
use std::time::{Duration, Instant};

use domicile_control::socket::{address, ask};
use domicile_control::{Request, Response, SettingsFiles};
use domicile_launch::last_config::passed_over;

const LIGHT: &str = r#"{"theme":{"mode":"light"}}"#;
const DARK: &str = r#"{"theme":{"mode":"dark"}}"#;
const A_MISTAKE: &str = r#"{"theme":{"mode":"#;

fn file(directory: &tempfile::TempDir, name: &str, text: &str) -> PathBuf {
    let path = directory.path().join(name);
    std::fs::write(&path, text).expect("it is written");
    path
}

#[test]
fn a_desktop_on_its_config_passed_nothing_over() {
    let directory = tempfile::tempdir().expect("a directory");
    // The compositor keeps the config's keys without its layout.
    let config = file(
        &directory,
        "domicile.json",
        "{ \"theme\": {\n\"mode\": \"dark\" } }",
    );
    let last = file(&directory, "last-config.json", DARK);

    assert_eq!(passed_over(&config, &last), None);
}

#[test]
fn a_config_passed_over_is_told_with_why() {
    let directory = tempfile::tempdir().expect("a directory");
    let config = file(&directory, "domicile.json", A_MISTAKE);
    let last = file(&directory, "last-config.json", LIGHT);

    let why = passed_over(&config, &last).expect("it was passed over");

    assert!(why.contains("line 1"), "{why}");
}

/// Only the compositor asks xkb, so the config loads here.
#[test]
fn a_config_with_an_unknown_layout_was_passed_over() {
    let directory = tempfile::tempdir().expect("a directory");
    let config = file(
        &directory,
        "domicile.json",
        r#"{"input":{"keyboard":{"xkb_layout":"nonsense"}}}"#,
    );
    let last = file(&directory, "last-config.json", LIGHT);

    let why = passed_over(&config, &last).expect("it was passed over");

    assert!(why.contains("keyboard layout"), "{why}");
}

const ENGINE: &str = r#"#!/bin/sh
printf '%s\n' "$@" > "$HOME/engine-said"
for given in "$@"; do
  case "$given" in --domicile-broker-socket=*) : > "${given#*=}" ;; esac
done
exec sleep 60
"#;

/// Says what it is run with.
const COMPOSITOR: &str = r#"#!/bin/sh
printf '%s\n' "$@" > "$HOME/said.new"
mv "$HOME/said.new" "$HOME/said"
exec sleep 60
"#;

/// A shell builder that fails, as on a typo in what it builds.
const BUILDS_NOTHING: &str = r#"#!/bin/sh
echo '{"step":"failed","why":"Unexpected end of file"}'
exit 1
"#;

/// One that evaluates a config module, and then does not build its shell.
const ONLY_EVALUATES: &str = r#"#!/bin/sh
case "$1" in
  --evaluate) echo '{}' > "$HOME/config.json"
    echo '{"step":"evaluated","cached":false,"config":"'"$HOME"'/config.json","shell":true}' ;;
  *) echo '{"step":"failed","why":"Unexpected end of file"}'; exit 1 ;;
esac
"#;

/// One whose config module exports no `Shell`.
const EVALUATES_SETTINGS: &str = r#"#!/bin/sh
case "$1" in
  --evaluate) echo '{}' > "$HOME/config.json"
    echo '{"step":"evaluated","cached":false,"config":"'"$HOME"'/config.json","shell":false}' ;;
  *) echo '{"step":"built","cached":false,"root":"'"$HOME"'/built","module":"shell.js","origins":[]}' ;;
esac
"#;

/// One that evaluates a config module once it has no mistake.
const EVALUATES_ONCE_FIXED: &str = r#"#!/bin/sh
if grep -q mistake "$HOME/config/domicile/domicile.ts"; then
  echo '{"step":"failed","why":"Unexpected end of file"}'
  exit 1
fi
echo '{}' > "$HOME/config.json"
echo '{"step":"evaluated","cached":false,"config":"'"$HOME"'/config.json","shell":false}'
"#;

/// One that takes longer than the desktop waits before it shows the splash.
const FAILS_SLOWLY: &str = r#"#!/bin/sh
sleep 1
echo '{"step":"failed","why":"Unexpected end of file"}'
exit 1
"#;

/// A `domicile` run with stand-ins for the engine and the compositor.
struct Login {
    home: tempfile::TempDir,
    desktop: Child,
}

impl Login {
    /// With `config` as `domicile.json`.
    fn with(config: &str, last: Option<&str>, given: &[&str]) -> Login {
        Login::with_files(&[("domicile.json", config)], BUILDS_NOTHING, last, given)
    }

    /// With `config` files, and `builder` as the shell builder.
    fn with_files(
        config: &[(&str, &str)],
        builder: &str,
        last: Option<&str>,
        given: &[&str],
    ) -> Login {
        let home = tempfile::tempdir().expect("a directory");
        let at = |name: &str| home.path().join(name);
        for made in [
            "config/domicile",
            "engine",
            "run",
            "shells/manganese",
            "shells/splash",
            "state/domicile",
        ] {
            std::fs::create_dir_all(at(made)).expect("a directory");
        }
        program(&at("engine/chrome"), ENGINE);
        program(&at("compositor"), COMPOSITOR);
        std::fs::write(at("shells/manganese/shell.js"), "export {};\n").expect("a shell");
        std::fs::write(at("shells/splash/shell.js"), "export {};\n").expect("a splash");
        program(&at("builder"), builder);
        for (name, text) in config {
            std::fs::write(at("config/domicile").join(name), text).expect("a config");
        }
        std::fs::write(at("broken.json"), A_MISTAKE).expect("a config");
        if let Some(last) = last {
            std::fs::write(at("state/domicile/last-config.json"), last).expect("a last config");
        }
        let desktop = Command::new(env!("CARGO_BIN_EXE_domicile"))
            .args(given)
            .current_dir(home.path())
            .env_clear()
            .env("PATH", std::env::var_os("PATH").expect("there is a PATH"))
            .env("DOMICILE_BUILDER", at("builder"))
            .env("DOMICILE_COMPOSITOR", at("compositor"))
            .env("DOMICILE_ENGINE", at("engine"))
            .env("DOMICILE_SHELLS", at("shells"))
            .env("HOME", home.path())
            .env("OZONE", "headless")
            .env("XDG_CONFIG_HOME", at("config"))
            .env("XDG_RUNTIME_DIR", at("run"))
            .env("XDG_STATE_HOME", at("state"))
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(std::fs::File::create(at("stderr")).expect("a file"))
            .spawn()
            .expect("domicile starts");
        Login { home, desktop }
    }

    /// What the compositor is run with, or why the run ended without one.
    fn compositor_said(&mut self) -> Result<Vec<String>, String> {
        let asked = Instant::now();
        while asked.elapsed() < Duration::from_secs(60) {
            if let Ok(said) = std::fs::read_to_string(self.at("said")) {
                return Ok(said.lines().map(str::to_string).collect());
            }
            if self.desktop.try_wait().expect("it is ours").is_some() {
                return Err(std::fs::read_to_string(self.at("stderr")).expect("it is there"));
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        panic!("the compositor did not start");
    }

    /// The files the desktop has Settings show.
    fn settings_files(&self) -> SettingsFiles {
        let runtime = self.at("run");
        let socket = address(runtime.to_str(), self.desktop.id());
        let answer = ask(
            &socket,
            &Request::SettingsFiles,
            Some(Duration::from_secs(20)),
        );
        match answer {
            Ok(Response::SettingsFiles { files }) => files,
            other => panic!("the desktop names its files: {other:?}"),
        }
    }

    fn at(&self, name: &str) -> PathBuf {
        self.home.path().join(name)
    }
}

impl Drop for Login {
    fn drop(&mut self) {
        // SAFETY: a signal to our own unreaped child.
        unsafe { libc::kill(self.desktop.id() as libc::pid_t, libc::SIGTERM) };
        let _ = self.desktop.wait();
    }
}

fn program(path: &Path, text: &str) {
    std::fs::write(path, text).expect("it is written");
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).expect("it runs");
}

/// What `flag` is given in `said`.
fn given<'a>(said: &'a [String], flag: &str) -> Option<&'a str> {
    let at = said.iter().position(|argument| argument == flag)?;
    said.get(at + 1).map(String::as_str)
}

#[test]
fn a_login_with_a_mistake_starts_on_the_last_config() {
    let last = r#"{"shell":"@domicile-desktop/manganese"}"#;
    for last in [Some(last), None] {
        let mut login = Login::with(A_MISTAKE, last, &[]);

        let said = login.compositor_said().expect("the compositor starts");

        // It is given the config too, which it watches for the fix.
        let config = login.at("config/domicile/domicile.json");
        assert_eq!(given(&said, "--config"), config.to_str());
        let kept = login.at("state/domicile/last-config.json");
        assert_eq!(given(&said, "--kept-config"), kept.to_str());
        assert_eq!(given(&said, "--config-may-not-load"), Some("yes"));
    }
}

#[test]
fn a_login_with_two_configs_starts_on_the_last_config() {
    let files = [("domicile.tsx", "export {}"), ("domicile.json", DARK)];
    for last in [Some(LIGHT), None] {
        let mut login = Login::with_files(&files, BUILDS_NOTHING, last, &[]);

        let said = login.compositor_said().expect("the compositor starts");

        // Not the last config itself, which the compositor writes and would
        // take for an edit.
        let config = given(&said, "--config").expect("it is given a config");
        assert_eq!(std::fs::read_to_string(config).ok().as_deref(), last);
        let kept = login.at("state/domicile/last-config.json");
        assert_eq!(given(&said, "--kept-config"), kept.to_str());
        assert_eq!(given(&said, "--config-may-not-load"), Some("yes"));
    }
}

#[test]
fn a_mistake_in_a_config_named_at_a_terminal_is_refused() {
    let mut login = Login::with("{}", Some(LIGHT), &["--config", "broken.json"]);

    let why = login.compositor_said().expect_err("it is refused");

    assert!(why.contains("broken.json does not parse"), "{why}");
}

#[test]
fn a_config_module_or_shell_that_does_not_build_starts_domiciles_own() {
    for (name, config, builder) in [
        ("domicile.tsx", "export const Shell = (", BUILDS_NOTHING),
        ("domicile.tsx", "export const Shell = 1", ONLY_EVALUATES),
        ("domicile.json", r#"{"shell":"./mine.tsx"}"#, BUILDS_NOTHING),
        (
            "domicile.json",
            r#"{"shell":"./missing.tsx"}"#,
            BUILDS_NOTHING,
        ),
    ] {
        let files = [(name, config), ("mine.tsx", "export const Shell = (")];
        let mut login = Login::with_files(&files, builder, Some(LIGHT), &[]);

        let said = login.compositor_said().expect("the compositor starts");

        assert_eq!(given(&said, "--config-may-not-load"), Some("yes"));
    }
}

/// The last config stands in for it, and Settings would show that one as the
/// module's own, saying nothing of the mistake.
#[test]
fn settings_has_no_settings_of_a_config_module_until_it_evaluates() {
    let files = [("domicile.ts", "a mistake")];
    let mut login = Login::with_files(&files, EVALUATES_ONCE_FIXED, Some(LIGHT), &[]);
    login.compositor_said().expect("the compositor starts");
    let module = login.at("config/domicile/domicile.ts");
    let files = login.settings_files();
    assert_eq!(files.config, Some(module.clone()));
    assert_eq!(files.evaluated, None);

    std::fs::write(&module, "export const theme = {};").expect("it is fixed");

    let fixed = Instant::now();
    let evaluated = loop {
        match login.settings_files().evaluated {
            Some(evaluated) => break evaluated,
            None => assert!(
                fixed.elapsed() < Duration::from_secs(20),
                "it never evaluated"
            ),
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    assert_eq!(evaluated.file_name(), Some("config.json".as_ref()));
}

#[test]
fn a_shell_named_at_a_terminal_that_does_not_build_is_refused() {
    let files = [("mine.tsx", "export const Shell = (")];
    let given = ["config/domicile/mine.tsx"];
    let mut login = Login::with_files(&files, BUILDS_NOTHING, Some(LIGHT), &given);

    let why = login.compositor_said().expect_err("it is refused");

    assert!(why.contains("Unexpected end of file"), "{why}");
}

#[test]
fn a_config_module_with_no_shell_starts_domiciles_own() {
    let files = [("domicile.ts", "export const theme = {};")];
    let mut login = Login::with_files(&files, EVALUATES_SETTINGS, None, &[]);

    login.compositor_said().expect("the compositor starts");

    let engine = std::fs::read_to_string(login.at("engine-said")).expect("the engine's arguments");
    let own = login.at("shells/manganese").display().to_string();
    assert!(
        engine.contains(&format!("--domicile-shell-root={own}\n")),
        "{engine}"
    );
}

/// The engine's stand-in has no command socket, so this answers on it.
#[test]
fn a_shell_that_fails_to_build_behind_the_splash_gives_way_to_domiciles_own() {
    let files = [
        ("domicile.json", r#"{"shell":"./mine.tsx"}"#),
        ("mine.tsx", "export const Shell = ("),
    ];
    let mut login = Login::with_files(&files, FAILS_SLOWLY, Some(LIGHT), &[]);
    login.compositor_said().expect("the compositor starts");
    let engine = std::fs::read_to_string(login.at("engine-said")).expect("the engine's arguments");
    let flag = |name: &str| {
        let given = engine.lines().find_map(|line| line.strip_prefix(name));
        PathBuf::from(given.expect("the engine is given it"))
    };
    std::fs::write(flag("--domicile-shell-root=").join("ended"), "").expect("the splash ends");
    let commands = UnixListener::bind(flag("--domicile-command-socket=")).expect("a socket");

    let asked = first_line(commands, Duration::from_secs(20)).expect("a shell is loaded");

    let own = login.at("shells/manganese").display().to_string();
    assert!(asked.contains(&own), "{asked}");
}

/// The first line a client of `listener` sends, answered as the engine answers
/// a shell it loaded.
fn first_line(listener: UnixListener, within: Duration) -> Option<String> {
    let (said, heard) = channel();
    std::thread::spawn(move || {
        let (stream, _) = listener.accept().expect("a client");
        let mut line = String::new();
        BufReader::new(&stream)
            .read_line(&mut line)
            .expect("a line");
        (&stream)
            .write_all(b"{\"type\":\"loaded\"}\n")
            .expect("it is answered");
        said.send(line).expect("the test waits");
    });
    heard.recv_timeout(within).ok()
}

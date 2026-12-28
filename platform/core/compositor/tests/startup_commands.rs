//! Tests that the config's startup commands run once at login: a compositor
//! that replaces a crashed one starts again only those the crash took.

mod running;

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use crate::running::Compositor;

const PATIENCE: Duration = Duration::from_secs(20);

#[test]
fn a_crash_brings_back_only_the_startup_commands_it_took() {
    let directory = tempfile::tempdir().expect("a directory");
    let record = directory.path().join("launches.json");
    let [taken, kept, done] =
        ["taken", "kept", "done"].map(|name| Running(directory.path().join(name)));
    let config = serde_json::json!({ "startup": { "commands": [
        ["sh", "-c", taken.command(&taken.until_told())],
        ["sh", "-c", kept.command(&kept.until_told())],
        ["sh", "-c", done.command("exit")],
    ] } })
    .to_string();
    let first = Compositor::started_recording_its_launches(&config, &record);
    until("the startup commands ran, and the last ended", || {
        let record = std::fs::read_to_string(&record).unwrap_or_default();
        record.contains(r#""startup_ran":true"#)
            && !record.contains("/done")
            && [&taken, &kept, &done]
                .iter()
                .all(|ran| ran.pids().len() == 1)
    });
    first.crash();
    // As a program that loses its display does.
    taken.end();

    let _next = Compositor::started_recording_its_launches(&config, &record);

    until("the one the crash took is back", || taken.pids().len() == 2);
    assert_eq!(kept.pids().len(), 1, "it ran on through the crash");
    assert_eq!(done.pids().len(), 1, "it was done before the crash");
}

/// Waits until `held` does, so `what` is so.
fn until(what: &str, held: impl Fn() -> bool) {
    let by = Instant::now() + PATIENCE;
    while !held() {
        assert!(Instant::now() < by, "not in {PATIENCE:?}: {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// A command that adds its pid to a file each time it runs. Those still
/// running are ended on drop.
struct Running(PathBuf);

impl Running {
    fn command(&self, then: &str) -> String {
        format!("echo $$ >> {}; {then}", self.0.display())
    }

    /// What runs until [`Running::end`].
    fn until_told(&self) -> String {
        format!(
            "until [ -e {} ]; do sleep 0.05; done",
            self.told().display()
        )
    }

    fn told(&self) -> PathBuf {
        self.0.with_extension("told")
    }

    fn pids(&self) -> Vec<u32> {
        std::fs::read_to_string(&self.0)
            .unwrap_or_default()
            .lines()
            .map(|pid| pid.parse().expect("a pid"))
            .collect()
    }

    fn end(&self) {
        std::fs::write(self.told(), "").expect("it is told");
        until("those told have ended", || {
            self.pids()
                .iter()
                .all(|pid| !Path::new(&format!("/proc/{pid}/cwd")).exists())
        });
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        self.end();
    }
}

//! The programs of this installation that apps run by name: links in a
//! directory first on every app's `PATH`
//! ([`Runtime::shims`](crate::spawn::Runtime::shims)), so they are found
//! wherever `domicile` is, as with `nix run`.

use std::path::{Path, PathBuf};

const PROGRAMS: [(&str, &str); 7] = [
    ("xdg-open", "domicile-xdg-open"),
    // Chromium runs `xdg-email` for a page's `mailto:` link.
    ("xdg-email", "domicile-xdg-email"),
    // This desktop's own `domicile`, whatever is installed: the launcher asks
    // it what `open` would run.
    ("domicile", "domicile"),
    // What Domicile's apps and manganese's dictation spawn.
    ("domicile-app-host", "domicile-app-host"),
    ("domicile-scanner", "domicile-scanner"),
    ("domicile-transcribe", "domicile-transcribe"),
    ("domicile-speech-models", "domicile-speech-models"),
];

/// Each link's name, and the program beside `domicile` it runs.
pub fn programs(domicile: &Path) -> impl Iterator<Item = (&'static str, PathBuf)> + '_ {
    PROGRAMS
        .into_iter()
        .map(|(name, program)| (name, domicile.with_file_name(program)))
}

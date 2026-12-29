//! Tests for the programs apps find first on their `PATH`.

use std::path::{Path, PathBuf};

use domicile_launch::shims::programs;

#[test]
fn apps_find_the_installation_s_own_programs() {
    let links: Vec<_> = programs(Path::new("/opt/domicile/bin/domicile")).collect();

    let expected = [
        ("xdg-open", "/opt/domicile/bin/domicile-xdg-open"),
        ("xdg-email", "/opt/domicile/bin/domicile-xdg-email"),
        ("domicile", "/opt/domicile/bin/domicile"),
        ("domicile-app-host", "/opt/domicile/bin/domicile-app-host"),
        ("domicile-scanner", "/opt/domicile/bin/domicile-scanner"),
        (
            "domicile-transcribe",
            "/opt/domicile/bin/domicile-transcribe",
        ),
        (
            "domicile-speech-models",
            "/opt/domicile/bin/domicile-speech-models",
        ),
    ]
    .map(|(name, program)| (name, PathBuf::from(program)));
    assert_eq!(links, expected);
}

//! The desktop entries that start `electron.apps` on the engine.

use std::fs;
use std::os::unix::fs::PermissionsExt as _;
use std::path::Path;

use domicile_host::electron_entries::{
    on_the_engine, write_electron_entries, Unshimmed, Why, Written,
};

const SLACK: &str = "[Desktop Entry]\n\
Type=Application\n\
Name=Slack\n\
TryExec=/opt/slack/slack\n\
Exec=/opt/slack/slack -s %U\n\
DBusActivatable=true\n\
MimeType=x-scheme-handler/slack;\n\
\n\
[Desktop Action quit]\n\
Name=Quit\n\
Exec=/opt/slack/slack --quit\n";

fn write(dir: &Path, id: &str, text: &str) {
    fs::create_dir_all(dir).unwrap();
    fs::write(dir.join(id), text).unwrap();
}

#[test]
fn every_exec_runs_through_domicile_open_electron() {
    assert_eq!(
        on_the_engine(SLACK, "slack.desktop"),
        "[Desktop Entry]\n\
         X-Domicile-Electron=true\n\
         Type=Application\n\
         Name=Slack\n\
         Exec=domicile open --electron slack.desktop -- /opt/slack/slack -s %U\n\
         MimeType=x-scheme-handler/slack;\n\
         \n\
         [Desktop Action quit]\n\
         Name=Quit\n\
         Exec=domicile open --electron slack.desktop -- /opt/slack/slack --quit\n"
    );
}

#[test]
fn listed_apps_are_copied_from_the_first_directory_that_has_them() {
    let root = tempfile::tempdir().unwrap();
    let first = root.path().join("first/applications");
    let second = root.path().join("second/applications");
    write(&second, "slack.desktop", "[Desktop Entry]\nExec=old\n");
    write(&first, "slack.desktop", SLACK);
    let out = root.path().join("out");

    let written = write_electron_entries(
        &["slack".to_string(), "element.desktop".to_string()],
        &[first, second],
        None,
        &[],
        &|_| true,
        &out,
    )
    .unwrap();

    assert_eq!(
        written,
        Written {
            written: vec!["slack.desktop".into()],
            missing: vec!["element.desktop".into()],
            shadowed: vec![],
            unshimmed: vec![],
        }
    );
    assert_eq!(
        fs::read_to_string(out.join("applications/slack.desktop")).unwrap(),
        on_the_engine(SLACK, "slack.desktop")
    );
}

#[test]
fn copies_of_apps_no_longer_listed_are_removed_and_nothing_else() {
    let root = tempfile::tempdir().unwrap();
    let apps = root.path().join("share/applications");
    write(&apps, "slack.desktop", SLACK);
    let out = root.path().join("out");
    write_electron_entries(
        &["slack.desktop".to_string()],
        std::slice::from_ref(&apps),
        None,
        &[],
        &|_| true,
        &out,
    )
    .unwrap();
    write(
        &out.join("applications"),
        "other.desktop",
        "[Desktop Entry]\n",
    );

    write_electron_entries(&[], &[apps], None, &[], &|_| true, &out).unwrap();

    assert!(!out.join("applications/slack.desktop").exists());
    assert!(out.join("applications/other.desktop").exists());
}

#[test]
fn an_app_whose_entry_is_in_the_data_home_is_shadowed() {
    let root = tempfile::tempdir().unwrap();
    let home = root.path().join("home/applications");
    write(&home, "slack.desktop", SLACK);
    let out = root.path().join("out");

    let written = write_electron_entries(
        &["slack.desktop".to_string()],
        std::slice::from_ref(&home),
        Some(&home),
        &[],
        &|_| true,
        &out,
    )
    .unwrap();

    assert_eq!(
        written.shadowed,
        vec![("slack.desktop".to_string(), home.join("slack.desktop"))]
    );
}

#[test]
fn a_listed_app_s_program_on_the_path_runs_on_the_engine() {
    let root = tempfile::tempdir().unwrap();
    let apps = root.path().join("share/applications");
    write(&apps, "slack.desktop", SLACK);
    let out = root.path().join("out");

    write_electron_entries(
        &["slack.desktop".to_string()],
        &[apps],
        None,
        &[],
        &|_| true,
        &out,
    )
    .unwrap();

    let shim = out.join("bin/slack");
    assert_eq!(
        fs::read_to_string(&shim).unwrap(),
        "#!/bin/sh\n\
         # X-Domicile-Electron=true\n\
         exec domicile open --electron 'slack.desktop' -- '/opt/slack/slack' \"$@\"\n"
    );
    assert_eq!(
        fs::metadata(&shim).unwrap().permissions().mode() & 0o777,
        0o755
    );
}

#[test]
fn a_program_named_without_a_path_is_found_on_the_path() {
    let root = tempfile::tempdir().unwrap();
    let apps = root.path().join("share/applications");
    write(
        &apps,
        "element.desktop",
        "[Desktop Entry]\nType=Application\nName=Element\nExec=element-desktop %u\n",
    );
    let empty = root.path().join("empty");
    let bin = root.path().join("bin");
    write(&bin, "element-desktop", "#!/bin/sh\n");
    let out = root.path().join("out");

    write_electron_entries(
        &["element.desktop".to_string()],
        &[apps],
        None,
        &[empty, bin.clone()],
        &|_| true,
        &out,
    )
    .unwrap();

    assert!(fs::read_to_string(out.join("bin/element-desktop"))
        .unwrap()
        .contains(&format!("-- '{}' ", bin.join("element-desktop").display())));
}

#[test]
fn a_program_not_on_the_path_is_unfound() {
    let root = tempfile::tempdir().unwrap();
    let apps = root.path().join("share/applications");
    write(
        &apps,
        "element.desktop",
        "[Desktop Entry]\nType=Application\nName=Element\nExec=element-desktop %u\n",
    );
    let out = root.path().join("out");

    let written = write_electron_entries(
        &["element.desktop".to_string()],
        &[apps],
        None,
        &[],
        &|_| true,
        &out,
    )
    .unwrap();

    assert_eq!(
        written.unshimmed,
        vec![Unshimmed {
            id: "element.desktop".into(),
            program: "element-desktop".into(),
            why: Why::NotOnThePath,
        }]
    );
    assert!(!out.join("bin/element-desktop").exists());
}

#[test]
fn shims_of_apps_no_longer_listed_are_removed_and_nothing_else() {
    let root = tempfile::tempdir().unwrap();
    let apps = root.path().join("share/applications");
    write(&apps, "slack.desktop", SLACK);
    let out = root.path().join("out");
    write_electron_entries(
        &["slack.desktop".to_string()],
        std::slice::from_ref(&apps),
        None,
        &[],
        &|_| true,
        &out,
    )
    .unwrap();
    write(&out.join("bin"), "other", "#!/bin/sh\n");

    write_electron_entries(&[], &[apps], None, &[], &|_| true, &out).unwrap();

    assert!(!out.join("bin/slack").exists());
    assert!(out.join("bin/other").exists());
}

#[test]
fn a_program_that_is_not_electron_gets_no_script() {
    // An `Exec` such as `env FOO=1 slack` names `env`, which a script on
    // every app's `PATH` would take over.
    let root = tempfile::tempdir().unwrap();
    let apps = root.path().join("share/applications");
    write(
        &apps,
        "slack.desktop",
        "[Desktop Entry]\nType=Application\nName=Slack\nExec=/usr/bin/env FOO=1 slack\n",
    );
    let out = root.path().join("out");

    let written = write_electron_entries(
        &["slack.desktop".to_string()],
        &[apps],
        None,
        &[],
        &|program| program != Path::new("/usr/bin/env"),
        &out,
    )
    .unwrap();

    assert_eq!(
        written.unshimmed,
        vec![Unshimmed {
            id: "slack.desktop".into(),
            program: "/usr/bin/env".into(),
            why: Why::NotElectron,
        }]
    );
    assert!(!out.join("bin/env").exists());
}

#[test]
fn an_entry_with_no_program_gets_no_script() {
    let root = tempfile::tempdir().unwrap();
    let apps = root.path().join("share/applications");
    write(
        &apps,
        "top.desktop",
        "[Desktop Entry]\nType=Application\nName=Top\nTerminal=true\nExec=/usr/bin/top\n",
    );
    let out = root.path().join("out");

    let written = write_electron_entries(
        &["top.desktop".to_string()],
        &[apps],
        None,
        &[],
        &|_| true,
        &out,
    )
    .unwrap();

    assert_eq!(
        written.unshimmed,
        vec![Unshimmed {
            id: "top.desktop".into(),
            program: String::new(),
            why: Why::NoProgram,
        }]
    );
}

#[test]
fn a_second_app_whose_program_has_the_same_name_gets_no_script() {
    let root = tempfile::tempdir().unwrap();
    let apps = root.path().join("share/applications");
    write(&apps, "slack.desktop", SLACK);
    write(
        &apps,
        "other.desktop",
        "[Desktop Entry]\nType=Application\nName=Other\nExec=/opt/other/slack\n",
    );
    let out = root.path().join("out");

    let written = write_electron_entries(
        &["slack.desktop".to_string(), "other.desktop".to_string()],
        &[apps],
        None,
        &[],
        &|_| true,
        &out,
    )
    .unwrap();

    assert_eq!(
        written.unshimmed,
        vec![Unshimmed {
            id: "other.desktop".into(),
            program: "/opt/other/slack".into(),
            why: Why::Taken {
                by: "slack.desktop".into()
            },
        }]
    );
    assert!(fs::read_to_string(out.join("bin/slack"))
        .unwrap()
        .contains("'/opt/slack/slack'"));
}

#[test]
fn a_quote_in_the_program_s_path_is_kept() {
    let root = tempfile::tempdir().unwrap();
    let apps = root.path().join("share/applications");
    write(
        &apps,
        "slack.desktop",
        "[Desktop Entry]\nType=Application\nName=Slack\nExec=\"/opt/it's/slack\"\n",
    );
    let out = root.path().join("out");

    write_electron_entries(
        &["slack.desktop".to_string()],
        &[apps],
        None,
        &[],
        &|_| true,
        &out,
    )
    .unwrap();

    assert!(fs::read_to_string(out.join("bin/slack"))
        .unwrap()
        .contains(r"-- '/opt/it'\''s/slack' "));
}

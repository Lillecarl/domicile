//! Tests for resolving the module `domicile open --app` is given.

use std::path::{Path, PathBuf};

use domicile_launch::app_entry::{app_entry, at_a_kept_address, kept_at, AppEntry};

#[test]
fn an_entry_is_served_from_its_own_directory() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir(dir.path().join("notes")).unwrap();
    std::fs::write(dir.path().join("notes/notes.js"), "").unwrap();

    let entry = app_entry(Path::new("notes/notes.js"), dir.path()).unwrap();

    assert_eq!(
        entry,
        AppEntry {
            root: dir.path().canonicalize().unwrap().join("notes"),
            module: PathBuf::from("notes.js"),
        }
    );
}

/// One directory is one app, and so one origin, however it is spelled.
#[test]
fn a_link_is_followed_to_the_directory_it_names() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir(dir.path().join("notes")).unwrap();
    std::fs::write(dir.path().join("notes/notes.js"), "").unwrap();
    std::os::unix::fs::symlink(dir.path().join("notes"), dir.path().join("linked")).unwrap();

    let entry = app_entry(Path::new("linked/./notes.js"), dir.path()).unwrap();

    assert_eq!(entry.root, dir.path().canonicalize().unwrap().join("notes"));
}

#[test]
fn an_entry_that_is_not_a_file_is_refused() {
    let dir = tempfile::tempdir().unwrap();

    let missing = app_entry(Path::new("nowhere.js"), dir.path()).unwrap_err();
    assert!(missing.contains("nowhere.js"), "{missing}");
    let directory = app_entry(Path::new("."), dir.path()).unwrap_err();
    assert!(directory.contains("not a file"), "{directory}");
}

/// The engine names an app's origin after its root, and its storage goes with
/// the origin. Nix installs each version in a directory of its own.
#[test]
fn an_own_app_keeps_its_root_when_an_update_moves_it() {
    let dir = tempfile::tempdir().unwrap();
    let state = dir.path().join("state");
    let installed = |version: &str| {
        let root = dir.path().join(version).join("scanner");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("scanner.js"), version).unwrap();
        app_entry(&root.join("scanner.js"), dir.path()).unwrap()
    };

    let old = at_a_kept_address(installed("1.4.0"), "scanner", &state).unwrap();
    assert_eq!(
        std::fs::read_to_string(old.root.join(&old.module)).unwrap(),
        "1.4.0"
    );

    let new = at_a_kept_address(installed("1.4.1"), "scanner", &state).unwrap();
    assert_eq!(new, old);
    assert_eq!(
        std::fs::read_to_string(new.root.join(&new.module)).unwrap(),
        "1.4.1"
    );
}

/// A named module keeps one root across updates: the link moves, the root
/// the engine names its origin after does not.
#[test]
fn a_named_entry_keeps_its_root_when_the_module_moves() {
    let dir = tempfile::tempdir().unwrap();
    for version in ["v1", "v2"] {
        std::fs::create_dir(dir.path().join(version)).unwrap();
        std::fs::write(dir.path().join(version).join("camera.js"), "").unwrap();
    }
    let root = domicile_host::app_origins::named_root(dir.path(), "camera").unwrap();

    for version in ["v1", "v2"] {
        let entry = app_entry(&dir.path().join(version).join("camera.js"), dir.path()).unwrap();
        let kept = kept_at(entry, &root).unwrap();
        assert_eq!(kept.root, root);
        assert_eq!(
            std::fs::read_link(&root).unwrap(),
            dir.path().canonicalize().unwrap().join(version)
        );
    }
}

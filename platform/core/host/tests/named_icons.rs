//! Icons by name, as a desktop entry's `Icon`, a tray item's and a menu's
//! name them.

use std::fs;
use std::path::Path;

use domicile_host::data_url::data_url;
use domicile_host::named_icons::{IconSearch, NamedIcon};

/// A temporary data directory holding `files` as (relative path, bytes).
fn data_dir(files: &[(&str, &[u8])]) -> tempfile::TempDir {
    let dir = tempfile::tempdir().expect("a directory to write in");
    for (path, bytes) in files {
        let at = dir.path().join(path);
        fs::create_dir_all(at.parent().expect("a parent")).unwrap();
        fs::write(at, bytes).unwrap();
    }
    dir
}

fn search(dir: &Path, theme: Option<&str>, contexts: &[&str], size: i64) -> IconSearch {
    IconSearch {
        data_dirs: vec![dir.to_path_buf()],
        theme: theme.map(str::to_string),
        contexts: contexts.iter().map(|each| each.to_string()).collect(),
        size,
        scale: 1,
    }
}

fn png(text: &str) -> Option<NamedIcon> {
    Some(NamedIcon {
        url: data_url("image/png", text.as_bytes()),
        symbolic: false,
    })
}

const PAPIRUS: &[u8] = b"[Icon Theme]\nInherits=Adwaita\nDirectories=48x48/apps,16x16/apps\n\
[48x48/apps]\nSize=48\nContext=Applications\n[16x16/apps]\nSize=16\nContext=Applications\n";

#[test]
fn the_theme_comes_before_hicolor() {
    let dir = data_dir(&[
        ("icons/Papirus/index.theme", PAPIRUS),
        ("icons/Papirus/48x48/apps/editor.png", b"themed"),
        ("icons/hicolor/48x48/apps/editor.png", b"hicolor"),
    ]);

    assert_eq!(
        search(dir.path(), Some("Papirus"), &["apps"], 48).find("editor", None),
        png("themed")
    );
    assert_eq!(
        search(dir.path(), None, &["apps"], 48).find("editor", None),
        png("hicolor")
    );
}

#[test]
fn the_size_drawn_at_picks_the_directory() {
    let dir = data_dir(&[
        ("icons/Papirus/index.theme", PAPIRUS),
        ("icons/Papirus/48x48/apps/editor.png", b"large"),
        ("icons/Papirus/16x16/apps/editor.png", b"small"),
    ]);

    assert_eq!(
        search(dir.path(), Some("Papirus"), &["apps"], 16).find("editor", None),
        png("small")
    );
    assert_eq!(
        search(dir.path(), Some("Papirus"), &["apps"], 48).find("editor", None),
        png("large")
    );
}

#[test]
fn only_the_contexts_asked_for_are_searched() {
    let dir = data_dir(&[("icons/hicolor/22x22/status/sync.png", b"status")]);

    assert_eq!(
        search(dir.path(), None, &["apps"], 22).find("sync", None),
        None
    );
    assert_eq!(
        search(dir.path(), None, &["status"], 22).find("sync", None),
        png("status")
    );
}

#[test]
fn a_name_with_no_icon_falls_back_to_its_symbolic_one() {
    let dir = data_dir(&[(
        "icons/hicolor/scalable/actions/edit-copy-symbolic.svg",
        b"<svg/>",
    )]);

    assert_eq!(
        search(dir.path(), None, &["actions"], 16).find("edit-copy", None),
        Some(NamedIcon {
            url: "data:image/svg+xml;base64,PHN2Zy8+".into(),
            symbolic: true,
        })
    );
}

#[test]
fn pixmaps_come_last() {
    let dir = data_dir(&[
        ("pixmaps/editor.png", b"pixmap"),
        ("pixmaps/viewer.png", b"pixmap"),
        ("icons/hicolor/48x48/apps/viewer.png", b"hicolor"),
    ]);
    let search = search(dir.path(), None, &["apps"], 48);

    assert_eq!(search.find("editor", None), png("pixmap"));
    assert_eq!(search.find("viewer", None), png("hicolor"));
}

#[test]
fn an_own_directory_is_searched_first_as_files_and_as_a_theme() {
    let dir = data_dir(&[("icons/hicolor/22x22/status/sync.png", b"system")]);
    let flat = data_dir(&[("sync.png", b"flat")]);
    let themed = data_dir(&[("hicolor/22x22/status/sync.png", b"own")]);
    let search = search(dir.path(), None, &["status"], 22);

    assert_eq!(search.find("sync", Some(flat.path())), png("flat"));
    assert_eq!(search.find("sync", Some(themed.path())), png("own"));
}

#[test]
fn an_absolute_name_is_read_as_a_file() {
    let dir = data_dir(&[("opt/app/icon.png", b"own"), ("opt/app/icon.xpm", b"x")]);
    let search = search(dir.path(), None, &["apps"], 48);
    let at = |name: &str| dir.path().join(name).to_string_lossy().into_owned();

    assert_eq!(search.find(&at("opt/app/icon.png"), None), png("own"));
    assert_eq!(search.find(&at("opt/app/icon.xpm"), None), None);
    assert_eq!(search.find(&at("opt/app/missing.png"), None), None);
}

#[test]
fn a_file_too_large_to_send_is_passed_over() {
    let large = vec![b'x'; 128 * 1024 + 1];
    let dir = data_dir(&[
        ("icons/hicolor/48x48/apps/editor.png", &large),
        ("pixmaps/editor.png", b"small"),
    ]);

    assert_eq!(
        search(dir.path(), None, &["apps"], 48).find("editor", None),
        png("small")
    );
}

#[test]
fn an_empty_name_or_one_nothing_draws_is_none() {
    let dir = data_dir(&[("icons/hicolor/48x48/apps/editor.png", b"x")]);
    let search = search(dir.path(), None, &["apps"], 48);

    assert_eq!(search.find("", None), None);
    assert_eq!(search.find("missing", None), None);
}

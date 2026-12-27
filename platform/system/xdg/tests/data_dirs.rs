//! Where the XDG data directories are.

use std::path::PathBuf;

use domicile_xdg::data_dirs::{cursor_dirs, data_dirs};

fn env<'a>(pairs: &'a [(&'a str, &'a str)]) -> impl Fn(&str) -> Option<String> + 'a {
    move |name| {
        pairs
            .iter()
            .find(|(key, _)| *key == name)
            .map(|(_, value)| value.to_string())
    }
}

#[test]
fn the_data_home_comes_before_the_data_dirs() {
    let env = env(&[
        ("XDG_DATA_HOME", "/data/home"),
        ("XDG_DATA_DIRS", "/a/share:/b/share"),
        ("HOME", "/home/you"),
    ]);
    assert_eq!(
        data_dirs(&env),
        vec![
            PathBuf::from("/data/home"),
            PathBuf::from("/a/share"),
            PathBuf::from("/b/share"),
        ]
    );
}

#[test]
fn with_no_home_and_no_data_home_there_is_no_data_home() {
    let env = env(&[("XDG_DATA_DIRS", "/a/share")]);
    assert_eq!(data_dirs(&env), vec![PathBuf::from("/a/share")]);
}

#[test]
fn unset_empty_or_relative_variables_are_the_specs_defaults() {
    let expected = vec![
        PathBuf::from("/home/you/.local/share"),
        PathBuf::from("/usr/local/share"),
        PathBuf::from("/usr/share"),
    ];
    assert_eq!(data_dirs(&env(&[("HOME", "/home/you")])), expected);
    assert_eq!(
        data_dirs(&env(&[
            ("XDG_DATA_HOME", ""),
            ("XDG_DATA_DIRS", ""),
            ("HOME", "/home/you"),
        ])),
        expected
    );
    assert_eq!(
        data_dirs(&env(&[("XDG_DATA_HOME", "share"), ("HOME", "/home/you")])),
        expected
    );
}

#[test]
fn cursor_themes_are_under_the_home_too() {
    let env = env(&[("XDG_DATA_DIRS", "/a/share"), ("HOME", "/home/you")]);
    assert_eq!(
        cursor_dirs(&env),
        vec![
            PathBuf::from("/home/you/.local/share/icons"),
            PathBuf::from("/home/you/.icons"),
            PathBuf::from("/a/share/icons"),
        ]
    );
}

#[test]
fn xcursor_path_replaces_every_other_place_for_cursor_themes() {
    let set = |path| {
        cursor_dirs(&env(&[
            ("XCURSOR_PATH", path),
            ("XDG_DATA_DIRS", "/a/share"),
            ("HOME", "/home/you"),
        ]))
    };
    assert_eq!(
        set("~/cursors::~: /opt/icons :~other:~//mine"),
        vec![
            PathBuf::from("/home/you/cursors"),
            PathBuf::from("/home/you"),
            PathBuf::from("/opt/icons"),
            PathBuf::from("~other"),
            PathBuf::from("/home/you/mine"),
        ]
    );
    assert_eq!(set(":"), Vec::<PathBuf>::new());
    assert_eq!(
        set(""),
        vec![
            PathBuf::from("/home/you/.local/share/icons"),
            PathBuf::from("/home/you/.icons"),
            PathBuf::from("/a/share/icons"),
        ]
    );
}

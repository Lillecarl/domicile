//! Where the XDG data directories are.

use std::path::PathBuf;

use domicile_xdg::data_dirs::data_dirs;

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

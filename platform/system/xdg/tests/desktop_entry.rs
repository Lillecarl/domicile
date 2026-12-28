//! Desktop entries: what one says, the argv it runs, and which are installed.

use std::fs;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};

use domicile_xdg::desktop_entry::{application_dirs, installed, DesktopEntry};

/// A file under `tests/recorded/`, copied from a real install.
fn recorded(name: &str) -> String {
    fs::read_to_string(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/recorded")
            .join(name),
    )
    .expect("a recorded entry")
}

fn entry(name: &str, exec: &str) -> String {
    format!("[Desktop Entry]\nType=Application\nName={name}\nExec={exec}\n")
}

fn parsed(text: &str) -> DesktopEntry {
    DesktopEntry::parse("a.desktop", text).expect("an application")
}

fn words(argv: &[&str]) -> Option<Vec<String>> {
    Some(argv.iter().map(|word| word.to_string()).collect())
}

/// A directory holding `files`, as relative paths and text.
fn written(files: &[(&str, &str)]) -> tempfile::TempDir {
    let dir = tempfile::tempdir().expect("a directory to write in");
    for (path, text) in files {
        let at = dir.path().join(path);
        fs::create_dir_all(at.parent().expect("a parent")).unwrap();
        fs::write(at, text).unwrap();
    }
    dir
}

fn ids_and_names(entries: &[DesktopEntry]) -> Vec<(&str, &str)> {
    entries
        .iter()
        .map(|entry| (entry.id.as_str(), entry.name.as_str()))
        .collect()
}

#[test]
fn an_entry_says_what_its_application_is() {
    let text = [
        "# a comment",
        "[Desktop Entry]",
        "Type=Application",
        "Name=Firefox",
        "Name[de]=Feuerfuchs",
        "GenericName=Web Browser",
        "Keywords=internet;www;",
        "Comment = Browse the web",
        "Exec=firefox %u",
        "MimeType=text/html;x-scheme-handler/http;",
        "Icon=firefox",
        "X-Domicile-Preview=/usr/share/firefox/preview.svg",
        "StartupWMClass=Navigator",
        "[Desktop Action new-window]",
        "Name=New Window",
        "Exec=firefox --new-window",
    ]
    .join("\n");

    assert_eq!(
        DesktopEntry::parse("firefox.desktop", &text),
        Some(DesktopEntry {
            id: "firefox.desktop".into(),
            name: "Firefox".into(),
            generic_name: Some("Web Browser".into()),
            keywords: vec!["internet".into(), "www".into()],
            comment: Some("Browse the web".into()),
            exec: "firefox %u".into(),
            icon: Some("firefox".into()),
            preview: Some("/usr/share/firefox/preview.svg".into()),
            window_class: Some("Navigator".into()),
            mime_types: vec!["text/html".into(), "x-scheme-handler/http".into()],
            terminal: false,
            folder: None,
            no_display: false,
        })
    );
}

#[test]
fn a_recorded_entry_with_actions_and_translations_reads() {
    let office = DesktopEntry::parse(
        "libreoffice-startcenter.desktop",
        &recorded("libreoffice-startcenter.desktop"),
    )
    .expect("an application");

    assert_eq!(office.name, "LibreOffice");
    assert_eq!(office.generic_name.as_deref(), Some("Office"));
    assert_eq!(office.exec, "libreoffice %U");
    assert_eq!(office.command(None), words(&["libreoffice"]));
    assert_eq!(office.mime_types.len(), 10);
    assert_eq!(
        office.window_class.as_deref(),
        Some("libreoffice-startcenter")
    );
}

#[test]
fn a_recorded_terminal_entry_runs_in_the_desks_terminal() {
    let vim = DesktopEntry::parse("vim.desktop", &recorded("vim.desktop")).expect("vim");
    let kitty = ["kitty".to_string(), "--".to_string()];

    assert!(vim.terminal);
    assert_eq!(vim.command(Some(&kitty)), words(&["kitty", "--", "vim"]));
    assert_eq!(vim.command(None), None, "a desk with no terminal");
}

/// `argv` as `env` starts it in `folder`.
fn started_in(folder: &str, argv: &[&str]) -> Option<Vec<String>> {
    let chdir = format!("--chdir={folder}");
    words(&[&["env", chdir.as_str()], argv].concat())
}

#[test]
fn an_application_starts_in_the_folder_its_entry_names() {
    let place = tempfile::tempdir().unwrap();
    let folder = place.path().join("My Game").display().to_string();
    fs::create_dir(&folder).unwrap();
    let game = parsed(&format!(
        "{}Path={}\n",
        entry("Game", "./game %f"),
        folder.replace(' ', "\\s")
    ));

    assert_eq!(game.command(None), started_in(&folder, &["./game"]));
    assert_eq!(
        game.file_command("/a", None),
        started_in(&folder, &["./game", "/a"])
    );
    assert_eq!(
        game.url_command("a:b", None),
        started_in(&folder, &["./game", "a:b"])
    );
}

#[test]
fn a_terminal_starts_an_application_in_the_folder_its_entry_names() {
    let place = tempfile::tempdir().unwrap();
    let folder = place.path().display().to_string();
    let vim = parsed(&format!(
        "{}Terminal=true\nPath={folder}\n",
        entry("Vim", "vim")
    ));

    assert_eq!(
        vim.command(Some(&["kitty".to_string()])),
        words(&["kitty", "env", &format!("--chdir={folder}"), "vim"])
    );
}

#[test]
fn a_folder_that_is_not_there_is_left_out() {
    for path in ["", "/no/such/folder"] {
        let app = parsed(&format!("{}Path={path}\n", entry("A", "a")));

        assert_eq!(app.command(None), words(&["a"]), "Path={path}");
    }
}

#[test]
fn an_application_with_windows_of_its_own_runs_as_it_is() {
    let kitty = ["kitty".to_string()];

    assert_eq!(
        parsed(&entry("A", "a")).command(Some(&kitty)),
        words(&["a"])
    );
}

#[test]
fn a_no_display_entry_is_an_application_still() {
    let zenity = DesktopEntry::parse(
        "org.gnome.Zenity.desktop",
        &recorded("org.gnome.Zenity.desktop"),
    )
    .expect("zenity");

    assert!(zenity.no_display);
}

#[test]
fn only_an_application_with_a_name_and_a_command_is_one() {
    for text in [
        "[Desktop Entry]\nType=Link\nName=Docs\nURL=https://a\n".to_string(),
        format!("{}Hidden=true\n", entry("A", "a")),
        "[Desktop Entry]\nType=Application\nExec=a\n".to_string(),
        "[Desktop Entry]\nType=Application\nName=A\n".to_string(),
        "Type=Application\nName=A\nExec=a\n".to_string(),
    ] {
        assert_eq!(DesktopEntry::parse("a.desktop", &text), None, "{text}");
    }
}

#[test]
fn values_are_unescaped() {
    let entry = parsed(&format!("{}Comment=one\\ntwo\n", entry("A\\sB", "a")));

    assert_eq!(entry.name, "A B");
    assert_eq!(entry.comment.as_deref(), Some("one\ntwo"));
}

#[test]
fn a_command_drops_field_codes_and_keeps_an_escaped_percent() {
    assert_eq!(
        parsed(&entry("A", "app %F --ratio=50%% %i %c %k")).command(None),
        words(&["app", "--ratio=50%"])
    );
}

#[test]
fn a_quoted_argument_is_one_word() {
    assert_eq!(
        parsed(&entry(
            "A",
            r#""/opt/My App/run" --title "say \\"hi\\" for \\$5""#
        ))
        .command(None),
        words(&["/opt/My App/run", "--title", "say \"hi\" for $5"])
    );
}

#[test]
fn a_string_escape_is_read_before_the_quoting() {
    // `\s` escapes a space and `\\` a backslash; inside quotes the result
    // then escapes the next character.
    assert_eq!(
        parsed(&entry("A", r#"a\sb "c\\\\d""#)).command(None),
        words(&["a", "b", r"c\d"])
    );
}

#[test]
fn a_backslash_outside_quotes_takes_the_next_character_as_it_is() {
    // The entry Wine writes for a Start menu shortcut.
    assert_eq!(
        parsed(&entry(
            "A",
            r#"env WINEPREFIX="/home/me/.wine" wine C:\\\\Start\\ Menu\\\\My\\ Game.lnk"#
        ))
        .command(None),
        words(&[
            "env",
            "WINEPREFIX=/home/me/.wine",
            "wine",
            r"C:\Start Menu\My Game.lnk"
        ])
    );
}

#[test]
fn a_file_takes_the_place_of_the_first_file_or_url_code() {
    assert_eq!(
        parsed(&entry("A", "app %f --uri=%u")).file_command("/home/me/a b.txt", None),
        words(&["app", "/home/me/a b.txt", "--uri="])
    );
    assert_eq!(
        parsed(&entry("A", "app %f %u")).url_command("https://a", None),
        words(&["app", "https://a"])
    );
}

#[test]
fn a_file_goes_last_when_the_command_has_no_code_for_it() {
    assert_eq!(
        parsed(&entry("A", "app --new %i")).file_command("/home/me/a.txt", None),
        words(&["app", "--new", "/home/me/a.txt"])
    );
}

#[test]
fn a_command_that_cannot_be_read_is_none() {
    assert_eq!(
        parsed(&entry("A", "app \"unterminated")).command(None),
        None
    );
    assert_eq!(parsed(&entry("A", "%U")).command(None), None);
}

#[test]
fn an_entry_is_named_by_its_path_under_applications_with_dashes() {
    let share = written(&[(
        "applications/kde/konsole.desktop",
        &entry("Konsole", "konsole"),
    )]);

    assert_eq!(
        ids_and_names(&installed(&application_dirs(&[share.path().to_path_buf()]))),
        [("kde-konsole.desktop", "Konsole")]
    );
}

#[test]
fn an_earlier_directory_overrides_a_later_one_even_to_hide_it() {
    let system = written(&[
        ("applications/clock.desktop", &entry("Clock", "clock")),
        ("applications/editor.desktop", &entry("Editor", "editor")),
        ("applications/notes.txt", "not an entry"),
    ]);
    let user = written(&[
        (
            "applications/clock.desktop",
            &format!("{}Hidden=true\n", entry("Clock", "clock")),
        ),
        (
            "applications/editor.desktop",
            &entry("My Editor", "my-editor"),
        ),
    ]);
    let dirs: Vec<PathBuf> = vec![
        user.path().to_path_buf(),
        PathBuf::from("/does/not/exist"),
        system.path().to_path_buf(),
    ];

    assert_eq!(
        ids_and_names(&installed(&application_dirs(&dirs))),
        [("editor.desktop", "My Editor")]
    );
}

#[test]
fn symlinks_to_entries_and_to_directories_of_them_are_followed() {
    // As in a Nix profile, where both point into the store.
    let store = written(&[
        ("editor/editor.desktop", &entry("Editor", "editor")),
        ("kde/konsole.desktop", &entry("Konsole", "konsole")),
    ]);
    let profile = tempfile::tempdir().unwrap();
    let applications = profile.path().join("applications");
    fs::create_dir(&applications).unwrap();
    symlink(
        store.path().join("editor/editor.desktop"),
        applications.join("editor.desktop"),
    )
    .unwrap();
    symlink(store.path().join("kde"), applications.join("kde")).unwrap();

    assert_eq!(
        ids_and_names(&installed(&application_dirs(&[profile
            .path()
            .to_path_buf()]))),
        [
            ("editor.desktop", "Editor"),
            ("kde-konsole.desktop", "Konsole")
        ]
    );
}

#[test]
fn an_entry_for_another_desktop_is_not_displayed() {
    let displayed = |line: &str| !parsed(&format!("{}{line}\n", entry("A", "a"))).no_display;

    assert!(!displayed("OnlyShowIn=GNOME;KDE;"));
    assert!(displayed("OnlyShowIn=GNOME;domicile;"));
    assert!(!displayed("NotShowIn=domicile;"));
    assert!(displayed("NotShowIn=KDE;"));
}

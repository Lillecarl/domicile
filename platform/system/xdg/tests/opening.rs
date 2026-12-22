//! What opens a file: the application `domicile open` runs first, then the
//! others a launcher's "Open with" offers.

use std::fs;
use std::path::Path;

use domicile_xdg::opening::{hands_back, openers, Places};

const GLOBS: &str = "50:text/plain:*.txt\n50:image/png:*.png\n50:text/markdown:*.md\n\
50:application/x-thing:*.thing\n50:application/x-x509-ca-cert:*.pem\n";

fn app(name: &str, exec: &str, types: &str) -> String {
    format!("[Desktop Entry]\nType=Application\nName={name}\nExec={exec}\nMimeType={types}\n")
}

/// A desk holding `files` besides its editor, notes and image viewer, with
/// `mimeapps.list` `defaults`.
struct Desk {
    dir: tempfile::TempDir,
}

impl Desk {
    fn new(defaults: &str, files: &[(&str, &[u8])]) -> Desk {
        let dir = tempfile::tempdir().expect("a directory to write in");
        let editor = app("Editor", "editor %F", "text/plain;");
        let notes = app("Notes", "notes", "text/plain;");
        let viewer = app("Viewer", "viewer %u", "image/png;");
        let standard: [(&str, &[u8]); 6] = [
            ("share/applications/editor.desktop", editor.as_bytes()),
            ("share/applications/notes.desktop", notes.as_bytes()),
            ("share/applications/viewer.desktop", viewer.as_bytes()),
            ("share/mime/globs2", GLOBS.as_bytes()),
            ("config/mimeapps.list", defaults.as_bytes()),
            ("home/a b.txt", b""),
        ];
        for (path, bytes) in standard.iter().chain(files) {
            let at = dir.path().join(path);
            fs::create_dir_all(at.parent().expect("a parent")).unwrap();
            fs::write(at, bytes).unwrap();
        }
        Desk { dir }
    }

    fn places(&self) -> Places {
        Places {
            data_dirs: vec![self.dir.path().join("share")],
            lists: vec![self.dir.path().join("config/mimeapps.list")],
            terminal: None,
        }
    }

    fn path(&self, name: &str) -> std::path::PathBuf {
        self.dir.path().join("home").join(name)
    }

    fn ids(&self, name: &str) -> Vec<String> {
        openers(&self.path(name), &self.places())
            .expect("openers")
            .apps
            .into_iter()
            .map(|opener| opener.entry.id)
            .collect()
    }
}

fn defaults(lines: &str) -> String {
    format!("[Default Applications]\n{lines}")
}

#[test]
fn the_types_defaults_come_first_then_the_rest_by_name() {
    let desk = Desk::new(
        &defaults("text/plain=notes.desktop;missing.desktop;viewer.desktop\n"),
        &[(
            "share/applications/aa.desktop",
            app("Aa", "aa", "text/plain;").as_bytes(),
        )],
    );

    assert_eq!(
        desk.ids("a b.txt"),
        [
            "notes.desktop",
            "viewer.desktop",
            "aa.desktop",
            "editor.desktop"
        ]
    );
}

#[test]
fn a_types_defaults_come_before_its_supertypes_then_what_declares_each() {
    let desk = Desk::new(
        &defaults("text/plain=notes.desktop\ntext/markdown=viewer.desktop\n"),
        &[
            (
                "share/applications/marked.desktop",
                app("Marked", "marked", "text/markdown;").as_bytes(),
            ),
            ("home/notes.md", b""),
        ],
    );

    assert_eq!(
        desk.ids("notes.md"),
        [
            "viewer.desktop",
            "notes.desktop",
            "marked.desktop",
            "editor.desktop"
        ]
    );
}

#[test]
fn mime_subclasses_are_followed_up_to_text_plain() {
    let desk = Desk::new(
        &defaults("text/plain=notes.desktop\n"),
        &[
            (
                "share/mime/subclasses",
                b"application/x-thing application/x-base\napplication/x-base text/x-base\n",
            ),
            ("home/a.thing", b""),
        ],
    );

    assert_eq!(desk.ids("a.thing"), ["notes.desktop", "editor.desktop"]);
}

#[test]
fn what_domicile_open_runs_comes_first_no_display_or_not() {
    let hidden = format!("{}NoDisplay=true\n", app("Hidden", "hidden %f", ""));
    let desk = Desk::new(
        &defaults("text/plain=hidden.desktop;notes.desktop\n"),
        &[("share/applications/hidden.desktop", hidden.as_bytes())],
    );

    assert_eq!(
        desk.ids("a b.txt"),
        ["hidden.desktop", "notes.desktop", "editor.desktop"]
    );
}

#[test]
fn what_domicile_open_runs_comes_first_once() {
    let desk = Desk::new("", &[]);

    assert_eq!(desk.ids("a b.txt"), ["editor.desktop", "notes.desktop"]);
}

#[test]
fn a_handler_that_would_open_it_again_is_not_first() {
    let desk = Desk::new(
        &defaults("text/plain=loop.desktop\n"),
        &[(
            "share/applications/loop.desktop",
            format!("{}NoDisplay=true\n", app("Loop", "xdg-open %f", "")).as_bytes(),
        )],
    );

    assert_eq!(desk.ids("a b.txt"), ["editor.desktop", "notes.desktop"]);
}

#[test]
fn a_text_file_of_a_type_nothing_opens_offers_text_plains_apps() {
    let desk = Desk::new(
        "",
        &[("home/key.pem", b"-----BEGIN RSA PRIVATE KEY-----\nMIIE\n")],
    );

    assert_eq!(desk.ids("key.pem"), ["editor.desktop", "notes.desktop"]);
}

#[test]
fn a_file_of_a_type_nothing_opens_offers_every_listed_app_that_takes_one_by_name() {
    let hidden = format!("{}NoDisplay=true\n", app("Hidden", "hidden %f", ""));
    let in_terminal = format!("{}Terminal=true\n", app("Pager", "pager %f", ""));
    let desk = Desk::new(
        "",
        &[
            ("share/applications/hidden.desktop", hidden.as_bytes()),
            ("share/applications/pager.desktop", in_terminal.as_bytes()),
            (
                "share/applications/zz.desktop",
                app("archiver", "archiver %f", "").as_bytes(),
            ),
            (
                "share/applications/loop.desktop",
                app("Loop", "xdg-open %f", "").as_bytes(),
            ),
            (
                "share/applications/music.desktop",
                app(
                    "Music",
                    "domicile open --app \"https://m.example/?a=%%20\"",
                    "",
                )
                .as_bytes(),
            ),
            ("home/cert.pem", &[0x30, 0x82, 0x00]),
        ],
    );

    // Not Notes or the web app, whose commands have nowhere for a file.
    assert_eq!(
        desk.ids("cert.pem"),
        ["zz.desktop", "editor.desktop", "viewer.desktop"]
    );
}

#[test]
fn only_the_types_apps_are_offered_when_one_opens_it_though_it_reads_as_text() {
    let desk = Desk::new(
        "",
        &[
            (
                "share/applications/certs.desktop",
                app("Certs", "certs %f", "application/x-x509-ca-cert;").as_bytes(),
            ),
            ("home/key.pem", b"-----BEGIN CERTIFICATE-----\n"),
        ],
    );

    assert_eq!(desk.ids("key.pem"), ["certs.desktop"]);
}

#[test]
fn a_text_file_of_no_known_type_opens_as_text() {
    let desk = Desk::new("", &[("home/notes.org", b"* a heading\n")]);

    assert_eq!(desk.ids("notes.org"), ["editor.desktop", "notes.desktop"]);
}

#[test]
fn each_app_opens_the_file_by_its_absolute_path_with_its_own_command() {
    let desk = Desk::new("", &[]);
    let path = desk.path("a b.txt");
    let found = openers(&path, &desk.places()).expect("openers");
    let path = path.to_string_lossy().into_owned();

    assert_eq!(found.content_type, "text/plain");
    assert_eq!(
        found
            .apps
            .into_iter()
            .map(|opener| opener.command)
            .collect::<Vec<_>>(),
        [
            vec!["editor".to_string(), path.clone()],
            vec!["notes".to_string(), path]
        ]
    );
}

#[test]
fn a_missing_file_is_an_error() {
    let desk = Desk::new("", &[]);

    assert!(openers(Path::new("/does/not/exist"), &desk.places()).is_err());
}

#[test]
fn an_opener_hands_back_when_it_runs_xdg_open_or_domicile_open() {
    let argv = |words: &[&str]| {
        words
            .iter()
            .map(|word| word.to_string())
            .collect::<Vec<_>>()
    };

    assert!(hands_back(&argv(&["/usr/bin/xdg-open", "a"])));
    assert!(hands_back(&argv(&["domicile", "open", "a"])));
    assert!(!hands_back(&argv(&["domicile", "open", "--app", "a"])));
    assert!(!hands_back(&argv(&["domicile", "open", "--electron", "a"])));
    assert!(!hands_back(&argv(&["editor", "a"])));
}

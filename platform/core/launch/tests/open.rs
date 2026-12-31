//! What `domicile open` does with a file, folder or address.

use std::fs;
use std::path::Path;

use domicile_launch::open::{
    app_opening, check_own_app, claimable, opener, opening, own_app, AppOpening, OpenError,
    Opening, OwnApp, Places,
};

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

fn app(exec: &str, types: &str) -> String {
    format!("[Desktop Entry]\nType=Application\nName=App\nExec={exec}\nMimeType={types}\n")
}

/// A desk whose data directory is `data` and whose one `mimeapps.list` is
/// `defaults`.
fn places(data: &Path, defaults: &str) -> Places {
    let list = data.join("mimeapps.list");
    fs::write(&list, format!("[Default Applications]\n{defaults}")).unwrap();
    Places {
        data_dirs: vec![data.to_path_buf()],
        lists: vec![list],
        terminal: None,
    }
}

fn desk() -> tempfile::TempDir {
    written(&[
        ("mime/globs2", "50:text/markdown:*.md\n50:image/png:*.png\n"),
        ("applications/editor.desktop", &app("editor -c %F", "")),
        (
            "applications/viewer.desktop",
            &app("viewer %f", "image/png;"),
        ),
        (
            "applications/mail.desktop",
            &app("mail %u", "x-scheme-handler/mailto;"),
        ),
    ])
}

#[test]
fn a_web_address_opens_in_a_browser_window() {
    let desk = desk();
    let places = places(desk.path(), "");

    assert_eq!(
        opening("https://example.com/a", Path::new("/"), &places),
        Ok(Opening::Browse("https://example.com/a".into()))
    );
}

/// The browser is no program of its own, so the desktop opens the page and
/// knows whose it is.
#[test]
fn a_file_the_browser_opens_browses() {
    let desk = written(&[
        ("mime/globs2", "50:text/html:*.html\n"),
        (
            "applications/domicile-open-url.desktop",
            &app("/opt/domicile/bin/domicile-open-url %u", "text/html;"),
        ),
    ]);
    let home = written(&[("a page.html", "")]);
    let places = places(desk.path(), "");
    let page = format!("file://{}/a%20page.html", home.path().display());

    assert_eq!(
        opening("a page.html", home.path(), &places),
        Ok(Opening::Browse(page.clone()))
    );
    assert_eq!(
        opening(&page, Path::new("/"), &places),
        Ok(Opening::Browse(page))
    );
    assert_eq!(
        opener("a page.html", home.path(), &places),
        Ok(Some("domicile-open-url.desktop".into()))
    );
}

#[test]
fn a_file_opens_with_its_types_default_by_its_absolute_path() {
    let desk = desk();
    let home = written(&[("notes/a b.png", "")]);
    let places = places(desk.path(), "");

    assert_eq!(
        opening("notes/a b.png", home.path(), &places),
        Ok(Opening::Run(vec![
            "viewer".into(),
            home.path().join("notes/a b.png").display().to_string()
        ]))
    );
}

#[test]
fn text_and_folders_open_with_what_text_plain_and_folders_default_to() {
    let desk = desk();
    let home = written(&[("a.md", "# hi"), ("README", "hi"), ("dir/x", "")]);
    let places = places(
        desk.path(),
        "text/plain=editor.desktop\ninode/directory=editor.desktop\n",
    );
    let opened = |target: &str| match opening(target, home.path(), &places) {
        Ok(Opening::Run(argv)) => argv,
        other => panic!("{target} should run something: {other:?}"),
    };

    for target in ["a.md", "README", "dir"] {
        assert_eq!(
            opened(target),
            [
                "editor".to_string(),
                "-c".into(),
                home.path().join(target).display().to_string()
            ]
        );
    }
}

#[test]
fn a_file_url_opens_as_its_file() {
    let desk = desk();
    let home = written(&[("a b.png", "")]);
    let places = places(desk.path(), "");
    let url = format!("file://{}/a%20b.png", home.path().display());

    assert_eq!(
        opening(&url, Path::new("/"), &places),
        Ok(Opening::Run(vec![
            "viewer".into(),
            home.path().join("a b.png").display().to_string()
        ]))
    );
}

#[test]
fn another_scheme_opens_with_its_handler() {
    let desk = desk();
    let places = places(desk.path(), "");

    assert_eq!(
        opening("mailto:a@example.com", Path::new("/"), &places),
        Ok(Opening::Run(vec![
            "mail".into(),
            "mailto:a@example.com".into()
        ]))
    );
}

#[test]
fn nothing_to_open_it_with_names_its_type() {
    let desk = desk();
    let home = written(&[("a.md", "# hi")]);
    let places = places(desk.path(), "");

    assert_eq!(
        opening("a.md", home.path(), &places),
        Err(OpenError::NoApplication {
            target: "a.md".into(),
            mime: "text/markdown".into()
        })
    );
    assert_eq!(
        opening("slack://open", Path::new("/"), &places),
        Err(OpenError::NoApplication {
            target: "slack://open".into(),
            mime: "x-scheme-handler/slack".into()
        })
    );
}

#[test]
fn a_text_file_of_a_type_nothing_opens_opens_as_text() {
    let desk = written(&[
        ("mime/globs2", "50:application/x-x509-ca-cert:*.pem\n"),
        (
            "applications/editor.desktop",
            &app("editor %f", "text/plain;"),
        ),
    ]);
    let home = written(&[
        ("key.pem", "-----BEGIN RSA PRIVATE KEY-----\nMIIE\n"),
        ("cert.pem", "\u{0}\u{1}binary"),
    ]);
    let places = places(desk.path(), "");

    assert_eq!(
        opening("key.pem", home.path(), &places),
        Ok(Opening::Run(vec![
            "editor".into(),
            home.path().join("key.pem").display().to_string()
        ]))
    );
    assert_eq!(
        opening("cert.pem", home.path(), &places),
        Err(OpenError::NoApplication {
            target: "cert.pem".into(),
            mime: "application/x-x509-ca-cert".into()
        })
    );
}

#[test]
fn an_app_for_the_type_wins_over_the_text_default() {
    let desk = written(&[
        ("mime/globs2", "50:application/x-x509-ca-cert:*.pem\n"),
        (
            "applications/editor.desktop",
            &app("editor %f", "text/plain;"),
        ),
        (
            "applications/certs.desktop",
            &app("certs %f", "application/x-x509-ca-cert;"),
        ),
    ]);
    let home = written(&[("key.pem", "-----BEGIN CERTIFICATE-----\n")]);
    let places = places(desk.path(), "text/plain=editor.desktop\n");

    assert_eq!(
        opening("key.pem", home.path(), &places),
        Ok(Opening::Run(vec![
            "certs".into(),
            home.path().join("key.pem").display().to_string()
        ]))
    );
}

#[test]
fn a_missing_file_is_an_error() {
    let desk = desk();
    let home = written(&[]);
    let places = places(desk.path(), "");

    assert!(matches!(
        opening("gone.md", home.path(), &places),
        Err(OpenError::Unreadable { .. })
    ));
}

#[test]
fn a_file_url_drops_its_query_and_fragment_and_may_be_relative() {
    let desk = desk();
    let home = written(&[("a.png", "")]);
    let places = places(desk.path(), "");
    let viewed = Ok(Opening::Run(vec![
        "viewer".into(),
        home.path().join("a.png").display().to_string(),
    ]));

    assert_eq!(
        opening(
            &format!("file://{}/a.png?x=1#top", home.path().display()),
            Path::new("/"),
            &places
        ),
        viewed
    );
    assert_eq!(opening("file:a.png", home.path(), &places), viewed);
}

#[test]
fn a_default_listed_under_an_alias_opens_the_type() {
    let desk = desk();
    fs::write(
        desk.path().join("mime/aliases"),
        "text/x-markdown text/markdown\n",
    )
    .unwrap();
    let home = written(&[("a.md", "# hi")]);
    let places = places(desk.path(), "text/x-markdown=viewer.desktop\n");

    assert_eq!(
        opening("a.md", home.path(), &places),
        Ok(Opening::Run(vec![
            "viewer".into(),
            home.path().join("a.md").display().to_string()
        ]))
    );
}

#[test]
fn a_handler_that_would_open_it_again_is_an_error() {
    let desk = desk();
    fs::write(
        desk.path().join("applications/opener.desktop"),
        app("xdg-open %u", "x-scheme-handler/slack;"),
    )
    .unwrap();
    let places = places(desk.path(), "");

    assert!(matches!(
        opening("slack://open", Path::new("/"), &places),
        Err(OpenError::Loop { .. })
    ));
}

#[test]
fn a_mail_handler_that_runs_xdg_email_is_an_error() {
    // The desktop's `xdg-email` is `domicile open` too.
    let desk = desk();
    fs::write(
        desk.path().join("applications/mailer.desktop"),
        app("xdg-email %u", "x-scheme-handler/mailto;"),
    )
    .unwrap();
    let places = places(desk.path(), "x-scheme-handler/mailto=mailer.desktop\n");

    assert!(matches!(
        opening("mailto:a@example.com", Path::new("/"), &places),
        Err(OpenError::Loop { .. })
    ));
}

#[test]
fn a_handler_that_opens_an_app_window_is_no_loop() {
    let desk = desk();
    fs::write(
        desk.path().join("applications/web-mail.desktop"),
        app(
            "domicile open --app https://mail.example/?to=%u",
            "x-scheme-handler/slack;",
        ),
    )
    .unwrap();
    let places = places(desk.path(), "");

    assert!(matches!(
        opening("slack://open", Path::new("/"), &places),
        Ok(Opening::Run(_))
    ));
}

#[test]
fn a_handler_that_runs_an_electron_app_on_the_engine_is_no_loop() {
    // The entry `electron.apps` writes for Slack.
    let desk = desk();
    fs::write(
        desk.path().join("applications/slack.desktop"),
        app(
            "domicile open --electron slack.desktop -- /opt/slack/slack -s %U",
            "x-scheme-handler/slack;",
        ),
    )
    .unwrap();
    let places = places(desk.path(), "");

    assert_eq!(
        opening("slack://open", Path::new("/"), &places),
        Ok(Opening::Run(vec![
            "domicile".into(),
            "open".into(),
            "--electron".into(),
            "slack.desktop".into(),
            "--".into(),
            "/opt/slack/slack".into(),
            "-s".into(),
            "slack://open".into(),
        ]))
    );
}

#[test]
fn a_file_url_decodes_only_hex_escapes_and_no_path_is_the_root() {
    let desk = desk();
    let home = written(&[("a%+1b", "\0")]);
    let places = places(
        desk.path(),
        "application/octet-stream=viewer.desktop\ninode/directory=viewer.desktop\n",
    );

    assert_eq!(
        opening(
            &format!("file://{}/a%+1b", home.path().display()),
            Path::new("/"),
            &places
        ),
        Ok(Opening::Run(vec![
            "viewer".into(),
            home.path().join("a%+1b").display().to_string()
        ]))
    );
    assert_eq!(
        opening("file://localhost", home.path(), &places),
        Ok(Opening::Run(vec!["viewer".into(), "/".into()]))
    );
}

mod as_an_app {
    use super::*;

    #[test]
    fn an_address_opens_in_an_app_window() {
        assert_eq!(
            app_opening("https://example.com", Path::new("/")),
            Ok(AppOpening::Address("https://example.com".into()))
        );
    }

    #[test]
    fn a_module_runs_and_a_page_or_folder_opens_by_address() {
        let home = written(&[("app.js", ""), ("page.html", ""), ("site/index.html", "")]);
        let here = home.path();
        let address = |name: &str| format!("file://{}/{name}", here.display());

        assert_eq!(
            app_opening("app.js", here),
            Ok(AppOpening::Module {
                entry: "app.js".into(),
                fragment: None
            })
        );
        assert_eq!(
            app_opening("page.html", here),
            Ok(AppOpening::Address(address("page.html")))
        );
        assert_eq!(
            app_opening("site", here),
            Ok(AppOpening::Address(address("site")))
        );
    }

    #[test]
    fn a_module_opens_at_a_fragment_after_its_name() {
        let home = written(&[("app.js", ""), ("odd#name.js", ""), ("page.html", "")]);
        let here = home.path();

        assert_eq!(
            app_opening("app.js#privacy", here),
            Ok(AppOpening::Module {
                entry: "app.js".into(),
                fragment: Some("privacy".into())
            })
        );
        assert_eq!(
            app_opening("app.js#", here),
            Ok(AppOpening::Module {
                entry: "app.js".into(),
                fragment: Some(String::new())
            })
        );
        // A file whose whole name has a `#` is that file.
        assert_eq!(
            app_opening("odd#name.js", here),
            Ok(AppOpening::Module {
                entry: "odd#name.js".into(),
                fragment: None
            })
        );
        assert!(matches!(
            app_opening("page.html#top", here),
            Err(OpenError::NoModule { .. })
        ));
        assert!(matches!(
            app_opening("gone.js#privacy", here),
            Err(OpenError::NoModule { .. })
        ));
    }

    #[test]
    fn a_missing_module_is_an_error() {
        let home = written(&[]);

        assert!(matches!(
            app_opening("gone.js", home.path()),
            Err(OpenError::NoModule { .. })
        ));
    }
}

#[test]
fn the_opener_is_the_application_opening_runs() {
    let desk = desk();
    let home = written(&[("a.png", ""), ("a.md", "# hi")]);
    let places = places(desk.path(), "text/plain=editor.desktop\n");

    assert_eq!(
        opener("a.png", home.path(), &places),
        Ok(Some("viewer.desktop".into()))
    );
    assert_eq!(
        opener("a.md", home.path(), &places),
        Ok(Some("editor.desktop".into()))
    );
    assert_eq!(
        opener("https://example.com", home.path(), &places),
        Ok(None)
    );
}

#[test]
fn a_terminal_application_opens_in_the_desks_terminal() {
    let desk = written(&[
        ("mime/globs2", "50:text/markdown:*.md\n"),
        (
            "applications/vim.desktop",
            "[Desktop Entry]\nType=Application\nName=Vim\nExec=vim %F\nTerminal=true\nMimeType=text/markdown;\n",
        ),
    ]);
    let home = written(&[("a.md", "# hi")]);
    let mut places = places(desk.path(), "");
    places.terminal = Some(vec!["foot".into()]);

    assert_eq!(
        opening("a.md", home.path(), &places),
        Ok(Opening::Run(vec![
            "foot".into(),
            "vim".into(),
            home.path().join("a.md").display().to_string()
        ]))
    );
}

#[test]
fn without_a_terminal_a_terminal_application_opens_nothing() {
    let desk = written(&[
        ("mime/globs2", "50:text/markdown:*.md\n"),
        (
            "applications/vim.desktop",
            "[Desktop Entry]\nType=Application\nName=Vim\nExec=vim %F\nTerminal=true\nMimeType=text/markdown;\n",
        ),
    ]);
    let home = written(&[("a.md", "# hi")]);
    let places = places(desk.path(), "");

    assert!(matches!(
        opening("a.md", home.path(), &places),
        Err(OpenError::NoApplication { .. })
    ));
}

#[test]
fn a_shell_may_claim_a_link_but_not_a_web_address_a_file_or_domiciles_own() {
    assert!(claimable("mailto:a@example.com"));
    assert!(claimable("MAILTO:a@example.com"));
    assert!(claimable("zoommtg://zoom.us/join"));
    assert!(!claimable("https://example.com/"));
    assert!(!claimable("HTTP://example.com/"));
    assert!(!claimable("file:///etc/hosts"));
    assert!(!claimable("notes.md"));
    assert!(!claimable("domicile://settings/privacy"));
    assert!(!claimable("DOMICILE://shell/"));
}

mod own_apps {
    use super::*;

    #[test]
    fn domiciles_apps_have_addresses() {
        assert_eq!(
            own_app("domicile://settings/privacy"),
            Ok(Some(OwnApp {
                name: "settings",
                page: Some("privacy".into())
            }))
        );
        assert_eq!(
            own_app("domicile://settings"),
            Ok(Some(OwnApp {
                name: "settings",
                page: None
            }))
        );
        assert_eq!(
            own_app("domicile://settings/"),
            Ok(Some(OwnApp {
                name: "settings",
                page: None
            }))
        );
        assert_eq!(
            own_app("domicile://history/"),
            Ok(Some(OwnApp {
                name: "history",
                page: None
            }))
        );
        assert_eq!(
            own_app("domicile://scanner"),
            Ok(Some(OwnApp {
                name: "scanner",
                page: None
            }))
        );
        // An address's scheme and host are not case-sensitive.
        assert_eq!(
            own_app("DOMICILE://Settings/site-data/"),
            Ok(Some(OwnApp {
                name: "settings",
                page: Some("site-data".into())
            }))
        );
        // A query or fragment is no part of the page.
        assert_eq!(
            own_app("domicile://settings/privacy?x=1#y"),
            Ok(Some(OwnApp {
                name: "settings",
                page: Some("privacy".into())
            }))
        );
    }

    #[test]
    fn no_other_address_names_an_own_app() {
        assert_eq!(own_app("domicile://shell/"), Ok(None));
        assert_eq!(own_app("domicile://home/Notes/a.png"), Ok(None));
        assert_eq!(
            own_app("domicile://app-3f34b27d8967e876d882c16c62df92be/"),
            Ok(None)
        );
        assert_eq!(own_app("domicile:settings"), Ok(None));
        assert_eq!(own_app("domicile://settings:80/"), Ok(None));
        assert_eq!(own_app("https://settings/privacy"), Ok(None));
        assert_eq!(own_app("settings"), Ok(None));
    }

    #[test]
    fn a_page_no_app_has_is_an_error() {
        for target in [
            "domicile://settings/%",
            "domicile://settings/%70rivacy",
            "domicile://settings/privacy/more",
            "domicile://history/yesterday",
            "domicile://scanner/receipt",
        ] {
            assert_eq!(
                own_app(target),
                Err(OpenError::NoSuchPage {
                    target: target.into()
                })
            );
        }
    }

    #[test]
    fn opening_an_own_app_runs_it_and_names_no_opener() {
        let desk = desk();
        let places = places(desk.path(), "");
        let privacy = OwnApp {
            name: "settings",
            page: Some("privacy".into()),
        };

        assert_eq!(
            opening("domicile://settings/privacy", Path::new("/"), &places),
            Ok(Opening::OwnApp(privacy.clone()))
        );
        assert_eq!(
            opener("domicile://history", Path::new("/"), &places),
            Ok(None)
        );
        assert_eq!(
            app_opening("domicile://settings/privacy", Path::new("/")),
            Ok(AppOpening::OwnApp(privacy))
        );
    }

    #[test]
    fn an_own_app_takes_no_browser_profile_or_agent() {
        assert_eq!(check_own_app("domicile://settings", None, None), Ok(()));
        assert_eq!(
            check_own_app("domicile://settings", Some("work"), None),
            Err(OpenError::OwnAppTakesNoProfileOrAgent {
                target: "domicile://settings".into()
            })
        );
        assert_eq!(
            check_own_app("domicile://history", None, Some(3)),
            Err(OpenError::OwnAppTakesNoProfileOrAgent {
                target: "domicile://history".into()
            })
        );
    }
}

//! What a notification says about a config the desktop does not run.

use std::path::{Path, PathBuf};

use domicile_launch::config_notice::ConfigNotice;

const MODULE: &str = "/home/me/.config/domicile/domicile.tsx";

#[test]
fn a_mistake_is_told_reason_first() {
    let told = ConfigNotice::mistake(
        Path::new(MODULE),
        "the shell did not build: /home/me/.config/domicile/domicile.tsx:1: Unexpected end of file\n",
        "The desktop started without it.",
    );

    assert_eq!(
        told,
        ConfigNotice {
            summary: "domicile.tsx has a mistake".into(),
            body: "domicile.tsx:1: Unexpected end of file\nThe desktop started without it.".into(),
        }
    );
}

#[test]
fn a_shell_that_does_not_build_is_told_by_what_is_missing() {
    let told = ConfigNotice::shell_did_not_start(
        Path::new("/home/me/.config/domicile/domicile.json"),
        "the shell did not build: Build failed with 1 error:\n\n\
         Error: [vite]: Rolldown failed to resolve import \"@domicile-desktop/react/mount\" from \
         \"/home/me/shell.tsx\".\n\
         This is most likely unintended because it can break your application at runtime.\n    \
         at viteLog (/usr/libexec/domicile/workspace/vite/node.js:33180:20)\n    \
         at logger (/usr/libexec/domicile/workspace/rolldown/index.mjs:60:10)\n",
    );

    assert_eq!(
        told,
        ConfigNotice {
            summary: "Your shell did not start".into(),
            body: "Error: [vite]: Rolldown failed to resolve import \
                   \"@domicile-desktop/react/mount\" from \"/home/me/shell.tsx\".\n\
                   This is most likely unintended because it can break your application at \
                   runtime.\nThe desktop started on Domicile's own. Fix yours, then log in again."
                .into(),
        }
    );
}

#[test]
fn a_shell_in_the_config_module_loads_once_fixed() {
    let told = ConfigNotice::shell_did_not_start(
        Path::new(MODULE),
        "the shell did not build: Build failed with 2 errors:\n\ntokyo.css: not found",
    );

    assert_eq!(
        told.body,
        "tokyo.css: not found\n\
         The desktop started on Domicile's own, and loads yours once you fix it."
    );
}

#[test]
fn an_edit_that_does_not_load_is_told_reason_first() {
    let told = ConfigNotice::did_not_reload(
        Path::new(MODULE),
        "the shell did not build: theme.colors.backgroud: no such token\n",
    );

    assert_eq!(
        told,
        ConfigNotice {
            summary: "domicile.tsx did not reload".into(),
            body: "theme.colors.backgroud: no such token".into(),
        }
    );
}

#[test]
fn several_configs_are_named_to_choose_between() {
    let told = ConfigNotice::several(&[
        PathBuf::from(MODULE),
        PathBuf::from("/home/me/.config/domicile/domicile.json"),
    ]);

    assert_eq!(told.summary, "You have more than one config");
    assert!(
        told.body
            .starts_with("Keep one of domicile.tsx and domicile.json in /home/me/.config/domicile"),
        "{}",
        told.body
    );
}

//! The clipboard and the primary selection, and that they are separate.
//!
//! An explicit copy fills the clipboard (`wl_data_device`); selecting text
//! fills the primary selection (`zwp_primary_selection_device_v1`) for
//! middle-click paste. Each has its own contents.
//!
//! Clipboard managers use `ext-data-control-v1` or `zwlr_data_control_v1`,
//! which need no focused window. Those checks run `wl-copy` and `wl-paste`
//! from `wl-clipboard`.
//!
//! A paste is the source client writing into a pipe the pasting client reads,
//! so this needs real clients. The compositor's own state is unit-tested in
//! `domicile_host::clipboard` and `crate::clipboard`.

mod raw;
mod running;

use std::io::{Read, Write};
use std::process::{Child, Stdio};
use std::time::{Duration, Instant};

use domicile_protocol::{ChromeMessage, HostMessage};
use wayland_client::protocol::wl_data_source::WlDataSource;

use crate::raw::Raw;
use crate::running::Compositor;

const ONE_DISPLAY: &str = r#"
{ "output": { "displays": [{ "name": "left", "size": [1920, 1080] }] } }
"#;

/// The clipboard and the primary selection hold different bytes, and a client
/// gets the one it asks for.
///
/// One check, because a compositor serving the clipboard on the primary
/// selection would pass either half alone.
#[test]
fn the_middle_click_selection_and_the_clipboard_are_two_clipboards() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    // Connected before the clients, so it hears the announcements live rather
    // than as a replay.
    let mut chrome = compositor.chrome();

    let mut copier = compositor.client_with(
        "copier",
        &[
            "--copy",
            "an explicit copy",
            "--copy-primary",
            "brushed past",
        ],
    );
    let mut pasting = compositor.client_with("pasting", &["--paste"]);

    // The protocol denies `set_selection` from a client without the keyboard,
    // so focus the copying client first, then the pasting one. The focus
    // moves only once the compositor has handled both `set_selection`
    // requests; moving it earlier would get them denied.
    focus(&compositor, &mut chrome, "copier");
    assert!(
        copier.wait_for_trace("copy handled", 1),
        "the client holding the keyboard could not copy; it traced:\n{}",
        copier.trace()
    );

    focus(&compositor, &mut chrome, "pasting");
    assert!(
        pasting.wait_for_trace("clipboard: an explicit copy", 1),
        "the client holding the keyboard never read the clipboard; it traced:\n{}",
        pasting.trace()
    );
    assert!(
        pasting.wait_for_trace("primary: brushed past", 1),
        "the client holding the keyboard never read the middle-click selection; it traced:\n{}",
        pasting.trace()
    );
}

/// A clipboard manager's copy reaches the history, and a row the shell
/// restores reaches the clipboard manager, with no window focused.
///
/// `wl-copy` has exited before the paste, so the paste can only come from the
/// compositor's copy.
#[test]
fn a_clipboard_manager_copies_into_the_history_and_pastes_from_it() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();

    let copying = compositor
        .command("wl-copy")
        .args(["--foreground", "--", "kept after the copier left"])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("wl-copy starts; it is in `nix develop .#full`");
    let history = chrome
        .wait_for(|message| {
            matches!(message, HostMessage::Clipboard { entries }
                if entries.iter().any(|entry| entry.preview == "kept after the copier left"))
        })
        .expect("a copy with no window focused reaches the shell's history");

    let HostMessage::Clipboard { entries } = history else {
        unreachable!("the wait matched on this variant")
    };
    let row = entries
        .iter()
        .find(|entry| entry.preview == "kept after the copier left")
        .expect("the wait matched on this row");
    chrome
        .say(&ChromeMessage::CopyClipboardEntry { entry: row.id })
        .expect("the chrome socket takes a restore");
    // `wl-copy` exits when its selection is replaced, so its exit shows the
    // compositor has taken the restore.
    let copied = finished(copying, Duration::from_secs(10));
    assert!(copied.status.success(), "wl-copy failed: {}", copied.stderr);

    assert_eq!(
        paste(&compositor),
        "kept after the copier left",
        "wl-paste, with no window focused, reads the row the shell restored"
    );
}

/// A copy still pastes after the app it came from closes, without picking its
/// row again: the shell shows it as what is on the clipboard.
#[test]
fn a_copy_outlives_the_app_it_came_from() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();

    let mut copying = compositor
        .command("wl-copy")
        .args(["--foreground", "--", "kept after the app closed"])
        .spawn()
        .expect("wl-copy starts; it is in `nix develop .#full`");
    chrome
        .wait_for(|message| {
            matches!(message, HostMessage::Clipboard { entries }
            if entries.first().is_some_and(|entry| {
                entry.preview == "kept after the app closed" && entry.current
            }))
        })
        .expect("the copy tops the shell's history");
    copying.kill().expect("the app closes");
    copying.wait().expect("the app is reaped");

    assert_eq!(paste(&compositor), "kept after the app closed");
}

/// A copy marked as a password is no row, and goes with its app.
#[test]
fn a_password_is_no_row_and_does_not_outlive_its_app() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut client = Raw::connected(&compositor);
    client.copy(&["text/plain;charset=utf-8"]);
    client
        .paste()
        .write_all(b"a name")
        .expect("the copy is handed over");
    chrome
        .wait_for(|message| shows_row(message, "a name", true))
        .expect("the copy tops the shell's history");

    client.copy(&["text/plain;charset=utf-8", "x-kde-passwordManagerHint"]);
    client
        .paste()
        .write_all(b"a password")
        .expect("the copy is handed over");

    chrome
        .wait_for(|message| {
            assert!(
                !shows_row(message, "a password", true),
                "the shell is never told the password"
            );
            shows_row(message, "a name", false)
        })
        .expect("the row before it is not what the clipboard holds");
    drop(client);

    assert!(pastes_nothing(&compositor));
    // Browser windows paste what the compositor holds, and no engine runs here
    // to ask.
    compositor.wait_for_log("the client a password came from has gone -> dropping it");
}

/// An app that clears the clipboard before it closes, as a password manager
/// does, leaves nothing to paste.
#[test]
fn a_cleared_clipboard_stays_empty_once_its_app_closes() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut client = Raw::connected(&compositor);
    client.copy(&["text/plain;charset=utf-8"]);
    client
        .paste()
        .write_all(b"cleared again")
        .expect("the copy is handed over");
    chrome
        .wait_for(|message| {
            matches!(message, HostMessage::Clipboard { entries }
                if entries.first().is_some_and(|entry| entry.preview == "cleared again"))
        })
        .expect("the copy tops the shell's history");

    client.clear_the_clipboard();
    client.roundtrip();
    drop(client);

    assert!(pastes_nothing(&compositor));
}

/// Qt and GTK 3 clear by setting no copy, then destroy the one they had.
#[test]
fn an_app_without_the_keyboard_clears_its_copy_with_none() {
    an_app_without_the_keyboard_clears_its_copy(|client, copied| {
        client.data_device().set_selection(None, 0);
        copied.destroy();
    });
}

/// GTK 4 destroys the copy it had, then sets one of no type.
#[test]
fn an_app_without_the_keyboard_clears_its_copy_with_an_empty_one() {
    an_app_without_the_keyboard_clears_its_copy(|client, copied| {
        copied.destroy();
        client.copy_from_its_window(&[]);
    });
}

/// An app copies, loses the keyboard, and clears its copy with `clear`, as a
/// password manager does after a while. It stays cleared.
fn an_app_without_the_keyboard_clears_its_copy(clear: impl FnOnce(&Raw, WlDataSource)) {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let (mut client, copied) = copied_from_its_window(&compositor, &mut chrome, "a secret");
    let _other = compositor.client("other");
    focus(&compositor, &mut chrome, "other");

    clear(&client, copied);
    client.roundtrip();

    assert!(pastes_nothing(&compositor));
    // The compositor looks for a copy to keep when a client leaves, as the
    // first `wl-paste` did.
    assert!(pastes_nothing(&compositor));
}

/// An app without the keyboard that offers something new is refused, and the
/// copy the user made there stays: it pastes once the app is gone.
#[test]
fn an_app_without_the_keyboard_does_not_clear_its_copy_with_a_new_one() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let (mut client, copied) = copied_from_its_window(&compositor, &mut chrome, "kept");
    let _other = compositor.client("other");
    focus(&compositor, &mut chrome, "other");

    client.copy_from_its_window(&["text/plain;charset=utf-8"]);
    copied.destroy();
    client.roundtrip();
    drop(client);

    assert_eq!(paste(&compositor), "kept");
}

/// Without the keyboard, an app clears no copy but its own.
#[test]
fn an_app_without_the_keyboard_leaves_another_apps_copy() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let (client, _copied) = copied_from_its_window(&compositor, &mut chrome, "kept");
    let mut other = Raw::connected(&compositor);

    other.data_device().set_selection(None, 0);
    other.roundtrip();
    drop(client);

    assert_eq!(paste(&compositor), "kept");
}

/// kitty destroys its copy as it exits, then disconnects. That clears nothing,
/// so the copy still pastes.
#[test]
fn a_copy_destroyed_as_its_app_exits_outlives_it() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let (mut client, copied) = copied_from_its_window(&compositor, &mut chrome, "kept");

    copied.destroy();
    client.roundtrip();
    drop(client);

    assert_eq!(paste(&compositor), "kept");
}

/// Browser windows don't middle-click paste a selection its app cleared,
/// whether it set none, as Qt does, or an empty one, as GTK 4 does.
#[test]
fn a_cleared_middle_click_selection_leaves_browser_windows() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut client = with_the_keyboard(&compositor, &mut chrome);

    selected(&compositor, &mut client, &["text/plain;charset=utf-8"], 1);
    client.primary_device().set_selection(None, 0);
    client.roundtrip();
    compositor.wait_for_log_times(NO_MIDDLE_CLICK_PASTE, 1);

    selected(&compositor, &mut client, &["text/plain;charset=utf-8"], 2);
    client.select_in_its_window(&[]);
    client.roundtrip();
    compositor.wait_for_log_times(NO_MIDDLE_CLICK_PASTE, 2);
}

/// Nor does it need the keyboard to clear it.
#[test]
fn an_app_without_the_keyboard_clears_its_middle_click_selection() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut client = with_the_keyboard(&compositor, &mut chrome);
    selected(&compositor, &mut client, &["text/plain;charset=utf-8"], 1);
    let _other = compositor.client("other");
    focus(&compositor, &mut chrome, "other");

    client.primary_device().set_selection(None, 0);
    client.roundtrip();

    compositor.wait_for_log(NO_MIDDLE_CLICK_PASTE);
}

/// Something new it selects there is refused, and leaves the one before it.
#[test]
fn an_app_without_the_keyboard_does_not_clear_its_middle_click_selection_with_a_new_one() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut client = with_the_keyboard(&compositor, &mut chrome);
    let text = ["text/plain;charset=utf-8"];
    selected(&compositor, &mut client, &text, 1);
    let _other = compositor.client("other");
    focus(&compositor, &mut chrome, "other");

    client.select_in_its_window(&text);
    // A clipboard manager's copy, whose line comes after any the selection
    // caused.
    client.copy(&text);
    client
        .paste()
        .write_all(b"copied after")
        .expect("the copy is handed over");
    compositor.wait_for_log("browser windows paste the copy on Copy");

    assert!(!compositor.complaint().contains(NO_MIDDLE_CLICK_PASTE));
}

/// A password on the middle-click selection goes with its app, as one on the
/// clipboard does.
#[test]
fn a_password_on_the_middle_click_selection_does_not_outlive_its_app() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut client = with_the_keyboard(&compositor, &mut chrome);
    let password = ["text/plain;charset=utf-8", "x-kde-passwordManagerHint"];
    selected(&compositor, &mut client, &password, 1);

    drop(client);

    compositor.wait_for_log(NO_MIDDLE_CLICK_PASTE);
}

/// What the compositor logs once browser windows middle-click paste nothing.
/// They paste what it holds, and no engine runs here to ask.
const NO_MIDDLE_CLICK_PASTE: &str = "browser windows paste nothing from Primary";

/// `client` selects something offered as `mimes`, for the `nth` time, and
/// browser windows can paste it.
fn selected(compositor: &Compositor, client: &mut Raw, mimes: &[&str], nth: usize) {
    client.select_in_its_window(mimes);
    client
        .paste()
        .write_all(b"a secret")
        .expect("the selection is handed over");
    compositor.wait_for_log_times("browser windows paste the copy on Primary", nth);
}

/// An app with a window, which has the keyboard, and the copy of `text` it
/// made there.
fn copied_from_its_window(
    compositor: &Compositor,
    chrome: &mut test_chrome::Chrome,
    text: &str,
) -> (Raw, WlDataSource) {
    let mut client = with_the_keyboard(compositor, chrome);
    let copied = client.copy_from_its_window(&["text/plain;charset=utf-8"]);
    client
        .paste()
        .write_all(text.as_bytes())
        .expect("the copy is handed over");
    chrome
        .wait_for(|message| shows_row(message, text, true))
        .expect("the copy tops the shell's history");
    (client, copied)
}

/// An app with a window, which has the keyboard.
fn with_the_keyboard(compositor: &Compositor, chrome: &mut test_chrome::Chrome) -> Raw {
    let mut client = Raw::connected(compositor);
    client.drawn_window((100, 100));
    client.roundtrip();
    focus(compositor, chrome, "raw");
    client
}

/// An app that clears the clipboard, as a password manager does after a while,
/// leaves its row to be picked again.
#[test]
fn a_cleared_clipboard_has_no_current_row() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut client = Raw::connected(&compositor);
    client.copy(&["text/plain;charset=utf-8"]);
    client
        .paste()
        .write_all(b"cleared later")
        .expect("the copy is handed over");
    chrome
        .wait_for(|message| shows_row(message, "cleared later", true))
        .expect("the copy tops the shell's history");

    client.clear_the_clipboard();
    client.roundtrip();

    chrome
        .wait_for(|message| shows_row(message, "cleared later", false))
        .expect("the row stays, and is not what the clipboard holds");
}

/// A copy handed over only after its app cleared the clipboard is a row, but
/// not what the clipboard holds.
#[test]
fn a_copy_read_after_a_clear_is_not_current() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut client = Raw::connected(&compositor);
    client.copy(&["text/plain;charset=utf-8"]);
    let mut handing_over = client.paste();
    client.clear_the_clipboard();
    client.roundtrip();

    handing_over
        .write_all(b"handed over late")
        .expect("the copy is handed over");
    drop(handing_over);

    let rows = chrome
        .wait_for(
            |message| matches!(message, HostMessage::Clipboard { entries } if !entries.is_empty()),
        )
        .expect("the copy is a row");
    assert!(
        shows_row(&rows, "handed over late", false),
        "the clipboard was cleared, so no row is current: {rows:?}"
    );
}

/// Whether `message` says the first row is `preview`, and whether that is what
/// the clipboard holds.
fn shows_row(message: &HostMessage, preview: &str, current: bool) -> bool {
    matches!(message, HostMessage::Clipboard { entries }
        if entries
            .first()
            .is_some_and(|entry| entry.preview == preview && entry.current == current))
}

/// A restored row becomes the first row, so the shell marks it as what is on
/// the clipboard now.
#[test]
fn a_restored_row_tops_the_history() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    // Each copier holds its selection until the next replaces it.
    let mut copy = |text: &str| -> (Child, u32) {
        let copying = compositor
            .command("wl-copy")
            .args(["--foreground", "--", text])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("wl-copy starts; it is in `nix develop .#full`");
        let history = chrome
            .wait_for(|message| {
                matches!(message, HostMessage::Clipboard { entries }
                    if entries.first().is_some_and(|entry| entry.preview == text))
            })
            .expect("each copy tops the shell's history");
        let HostMessage::Clipboard { entries } = history else {
            unreachable!("the wait matched on this variant")
        };
        (copying, entries[0].id)
    };
    let (copying_earlier, earlier) = copy("earlier");
    let (copying_later, _) = copy("later");

    chrome
        .say(&ChromeMessage::CopyClipboardEntry { entry: earlier })
        .expect("the chrome socket takes a restore");

    chrome
        .wait_for(|message| {
            matches!(message, HostMessage::Clipboard { entries }
                if entries.first().is_some_and(|entry| entry.id == earlier))
        })
        .expect("the restored row is sent back as the first row");
    for copying in [copying_earlier, copying_later] {
        let copied = finished(copying, Duration::from_secs(10));
        assert!(copied.status.success(), "wl-copy failed: {}", copied.stderr);
    }
}

/// A copy whose client is slow to hand it over does not replace the row the
/// user picked meanwhile.
#[test]
fn a_copy_read_late_does_not_replace_a_newer_one() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut client = Raw::connected(&compositor);
    client.copy(&["text/plain;charset=utf-8"]);
    client
        .paste()
        .write_all(b"picked")
        .expect("the first copy is handed over");
    let history = chrome
        .wait_for(|message| {
            matches!(message, HostMessage::Clipboard { entries }
                if entries.first().is_some_and(|entry| entry.preview == "picked"))
        })
        .expect("the first copy reaches the shell's history");
    let HostMessage::Clipboard { entries } = history else {
        unreachable!("the wait matched on this variant")
    };

    client.copy(&["text/plain;charset=utf-8"]);
    let mut late = client.paste();
    let replaced = client.heard("copy replaced");
    chrome
        .say(&ChromeMessage::CopyClipboardEntry {
            entry: entries[0].id,
        })
        .expect("the chrome socket takes a restore");
    client.waits_for("copy replaced", replaced + 1);
    late.write_all(b"late").expect("the late copy is written");
    drop(late);

    compositor.wait_for_log("a copy was read after a newer one replaced it");
    assert_eq!(paste(&compositor), "picked");
}

/// Removing the copy on the clipboard drops its row and empties the
/// clipboard, so nothing pastes it again.
#[test]
fn removing_the_current_copy_empties_the_clipboard() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();

    let copying = compositor
        .command("wl-copy")
        .args(["--foreground", "--", "a password"])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("wl-copy starts; it is in `nix develop .#full`");
    let history = chrome
        .wait_for(|message| {
            matches!(message, HostMessage::Clipboard { entries }
                if entries.first().is_some_and(|entry| entry.preview == "a password" && entry.current))
        })
        .expect("the copy tops the shell's history as what is on the clipboard");
    let HostMessage::Clipboard { entries } = history else {
        unreachable!("the wait matched on this variant")
    };

    chrome
        .say(&ChromeMessage::RemoveClipboardEntry {
            entry: entries[0].id,
        })
        .expect("the chrome socket takes a removal");

    chrome
        .wait_for(
            |message| matches!(message, HostMessage::Clipboard { entries } if entries.is_empty()),
        )
        .expect("the removed row leaves the shell's history");
    // `wl-copy` exits when its selection is cleared.
    let copied = finished(copying, Duration::from_secs(10));
    assert!(copied.status.success(), "wl-copy failed: {}", copied.stderr);
    assert!(pastes_nothing(&compositor));
}

/// A copied image reaches the history as a row named for its size, and a
/// restored image row pastes back the same bytes after its copier has left.
#[test]
fn a_copied_image_is_a_row_and_pastes_back_whole() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let image = domicile_host::screenshot::encode(&domicile_host::screenshot::Shot {
        width: 3,
        height: 2,
        bgra: (0..24).collect(),
    });

    let mut copying = compositor
        .command("wl-copy")
        .args(["--foreground", "--type", "image/png"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("wl-copy starts; it is in `nix develop .#full`");
    std::io::Write::write_all(&mut copying.stdin.take().expect("stdin was piped"), &image)
        .expect("wl-copy takes the image");
    let history = chrome
        .wait_for(|message| {
            matches!(message, HostMessage::Clipboard { entries }
                if entries.iter().any(|entry| entry.preview == "Image, 3 × 2"))
        })
        .expect("a copied image reaches the shell's history");

    let HostMessage::Clipboard { entries } = history else {
        unreachable!("the wait matched on this variant")
    };
    let row = entries
        .iter()
        .find(|entry| entry.preview == "Image, 3 × 2")
        .expect("the wait matched on this row");
    chrome
        .say(&ChromeMessage::CopyClipboardEntry { entry: row.id })
        .expect("the chrome socket takes a restore");
    // `wl-copy` exits when its selection is replaced.
    let copied = finished(copying, Duration::from_secs(10));
    assert!(copied.status.success(), "wl-copy failed: {}", copied.stderr);

    let pasting = compositor
        .command("wl-paste")
        .args(["--type", "image/png"])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("wl-paste starts; it is in `nix develop .#full`");
    let pasted = pasting.wait_with_output().expect("wl-paste finishes");
    assert!(
        pasted.status.success(),
        "wl-paste failed: {}",
        String::from_utf8_lossy(&pasted.stderr)
    );
    assert_eq!(
        pasted.stdout, image,
        "the restored row pastes the copied image"
    );
}

/// Give the keyboard to the window with this title, and wait until it has it.
///
/// Selections are offered to the client with the keyboard, so the move must
/// be complete first. The chrome hears of a move before the keyboard makes it,
/// which the log tells.
fn focus(compositor: &Compositor, chrome: &mut test_chrome::Chrome, title: &str) {
    let named = chrome
        .wait_for(|message| {
            matches!(message, HostMessage::AppAppeared { title: Some(named), .. } if named == title)
        })
        .expect("a client that named its window is announced to the chrome");
    let HostMessage::AppAppeared { app_id, .. } = named else {
        unreachable!("the wait matched on this variant")
    };
    chrome
        .say(&ChromeMessage::FocusApp {
            app_id: app_id.clone(),
        })
        .expect("the chrome socket takes a focus");
    chrome
        .wait_for(|message| {
            matches!(message, HostMessage::FocusChanged { app_id: Some(moved) } if *moved == app_id)
        })
        .expect("the keyboard moves to the window the chrome named");
    compositor.wait_for_log(&format!("keyboard focus -> client app_id={app_id}"));
}

/// What `wl-paste` reads from the clipboard.
///
/// Fails rather than hangs: a `wl-paste` without data control waits for
/// focus that never comes.
fn paste(compositor: &Compositor) -> String {
    let pasting = compositor
        .command("wl-paste")
        .arg("--no-newline")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("wl-paste starts; it is in `nix develop .#full`");
    let said = finished(pasting, Duration::from_secs(10));
    assert!(
        said.status.success(),
        "wl-paste failed: {}\nthe compositor said:\n{}",
        said.stderr,
        compositor.complaint()
    );
    said.stdout
}

/// Whether `wl-paste` finds the clipboard empty.
fn pastes_nothing(compositor: &Compositor) -> bool {
    let pasting = compositor
        .command("wl-paste")
        .arg("--no-newline")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("wl-paste starts; it is in `nix develop .#full`");
    let pasted = finished(pasting, Duration::from_secs(10));
    !pasted.status.success() && pasted.stdout.is_empty()
}

/// A finished process's status and output.
struct Finished {
    status: std::process::ExitStatus,
    stdout: String,
    stderr: String,
}

/// Wait for `child` to exit, killing it and failing after `patience`.
fn finished(mut child: Child, patience: Duration) -> Finished {
    let until = Instant::now() + patience;
    let status = loop {
        if let Some(status) = child.try_wait().expect("the child can be waited on") {
            break status;
        }
        if Instant::now() >= until {
            child.kill().expect("the child stops");
            child.wait().expect("the child is reaped");
            panic!("the child did not finish in {patience:?}");
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    let mut stdout = String::new();
    let mut stderr = String::new();
    child
        .stdout
        .take()
        .expect("stdout was piped")
        .read_to_string(&mut stdout)
        .expect("stdout is text");
    child
        .stderr
        .take()
        .expect("stderr was piped")
        .read_to_string(&mut stderr)
        .expect("stderr is text");
    Finished {
        status,
        stdout,
        stderr,
    }
}

/// A copy with no text or image in it, such as a file, is not a row, and the
/// row before it is no longer what is on the clipboard.
#[test]
fn a_copy_that_is_no_row_leaves_none_current() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut client = Raw::connected(&compositor);
    client.copy(&["text/plain;charset=utf-8"]);
    client
        .paste()
        .write_all(b"earlier")
        .expect("the first copy is handed over");
    let mut current = |now: bool| {
        chrome.wait_for(|message| {
            matches!(message, HostMessage::Clipboard { entries }
                if entries.first().is_some_and(
                    |entry| entry.preview == "earlier" && entry.current == now))
        })
    };
    current(true).expect("the first copy is on the clipboard");

    let replaced = client.heard("copy replaced");
    client.copy(&["application/x-a-file"]);
    client.waits_for("copy replaced", replaced + 1);

    current(false).expect("the row is told to be an earlier copy");
}

//! Tests for chrome requests that act on clients and processes.
//!
//! Closing a window and spawning a program both finish outside the compositor,
//! so these tests use a real client and a real process. Unit tests stop at the
//! request reaching the Wayland thread.

mod raw;
mod running;

use domicile_protocol::{ChromeMessage, HostMessage, SystemEvent, SystemRequest};
use wayland_client::Proxy as _;

use crate::raw::Raw;
use crate::running::Compositor;

const ONE_DISPLAY: &str = r#"
{ "output": { "displays": [{ "name": "left", "size": [1920, 1080] }] } }
"#;

/// A chrome's `close_app` closes the client and the chrome hears `app_closed`.
///
/// Waiting for the client to exit shows the close was received, not only sent.
/// `test-client` exits zero on `xdg_toplevel::Event::Close`. Both
/// halves are checked because they fail independently.
#[test]
fn a_close_from_the_chrome_reaches_the_client_and_comes_back() {
    let compositor = Compositor::started_with(ONE_DISPLAY);

    // Connect before the client so the announcement arrives live, not through
    // the `hello` replay.
    let mut chrome = compositor.chrome();
    let mut client = compositor.client("closer");

    let appeared = chrome
        .wait_for(|message| matches!(message, HostMessage::AppAppeared { .. }))
        .expect("a client that opened a window is announced to the chrome");
    let HostMessage::AppAppeared { app_id, .. } = appeared else {
        unreachable!("the wait matched on this variant")
    };

    chrome
        .say(&ChromeMessage::CloseApp {
            app_id: app_id.clone(),
        })
        .expect("the chrome socket takes a close");

    assert!(
        client.wait_for_exit(),
        "the client was asked to close and did not exit cleanly; it traced:\n{}",
        client.trace()
    );

    chrome
        .wait_for(|message| matches!(message, HostMessage::AppClosed { .. }))
        .expect("the chrome is told the window it closed is gone");
}

/// A chrome that connects after a client mapped is told about that window.
///
/// `app_appeared` is sent once, at map time, so a chrome that connects later
/// (for example after a page reload) relies on `announce_open_apps` on `hello`.
/// The client must be mapped before the chrome connects, or the announcement
/// arrives live and the test checks nothing.
///
/// The unit test `a_page_that_says_hello_is_told_what_is_already_running`
/// covers the replay against a hand-made `Host`; this checks a real mapped
/// `xdg_toplevel` is in `open_apps`.
#[test]
fn a_chrome_that_connects_late_is_told_about_a_window_already_open() {
    let compositor = Compositor::started_with(ONE_DISPLAY);

    let client = compositor.client("early");
    // Wait for the first frame, not the start: until then there is no window
    // to replay.
    compositor.wait_for_log("toplevel drew");

    // `Compositor::chrome` completes the handshake, which sends `hello`.
    let mut chrome = compositor.chrome();

    let appeared = chrome
        .wait_for(|message| matches!(message, HostMessage::AppAppeared { .. }))
        .unwrap_or_else(|_| {
            panic!(
                "a chrome that says hello is told about the windows already \
                 open; this one came up to an empty desktop with a client \
                 still drawing. The client traced:\n{}",
                client.trace()
            )
        });

    // With one client, any non-empty id is that client's.
    let HostMessage::AppAppeared {
        app_id,
        already_open,
        ..
    } = appeared
    else {
        unreachable!("the wait matched on this variant")
    };
    assert!(
        !app_id.to_string().is_empty(),
        "the late chrome was told about a window with no id, which is a window \
         nothing can be said about afterward"
    );
    assert!(
        already_open,
        "a window open before the chrome said hello is not one that opened: a \
         shell that focuses new windows would take the user's keyboard to it"
    );

    // The replay also sends `focus_changed`, which a new page cannot learn any
    // other way.
    chrome
        .wait_for(|message| matches!(message, HostMessage::FocusChanged { .. }))
        .expect("the catch-up names who has the keyboard, after the windows");
}

/// A window's `app_appeared` names the process that connected its client.
///
/// Only a real client has a socket for `SO_PEERCRED` to read.
#[test]
fn a_window_names_the_process_that_owns_it() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let client = compositor.client("an owned window");

    let appeared = chrome
        .wait_for(|message| matches!(message, HostMessage::AppAppeared { .. }))
        .expect("a client that opened a window is announced to the chrome");
    let HostMessage::AppAppeared { owner, .. } = appeared else {
        unreachable!("the wait matched on this variant")
    };

    // SAFETY: `getuid` cannot fail and touches no memory.
    let uid = unsafe { libc::getuid() };
    assert_eq!(
        (owner.pid, owner.uid),
        (client.pid() as i32, uid),
        "the window should name the test client, which this test started"
    );
}

/// A chrome's `spawn` starts a process on this compositor's display.
///
/// A process that inherits the compositor's own `WAYLAND_DISPLAY` opens on the
/// host desktop instead, which looks like nothing happened.
#[test]
fn a_spawned_program_is_pointed_at_this_compositor() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();

    let reported = compositor.scratch_file("spawned-display");
    chrome
        .say(&ChromeMessage::Spawn {
            command: vec![
                "sh".to_string(),
                "-c".to_string(),
                // Write by rename: `await_file` polls, and a plain redirect
                // can be read while still empty.
                format!(
                    "printf '%s' \"$WAYLAND_DISPLAY\" > {0}.new && mv {0}.new {0}",
                    reported.display()
                ),
            ],
            from: None,
        })
        .expect("the chrome socket takes a spawn");

    let said = compositor.await_file(&reported);
    assert_eq!(
        said,
        compositor.wayland_display(),
        "the spawned program was aimed at {said:?}, not at the display this \
         compositor published ({:?})",
        compositor.wayland_display()
    );
}

/// A desk's startup commands run on this compositor's display, with no chrome.
#[test]
fn a_startup_command_runs_on_this_compositor() {
    let directory = tempfile::tempdir().expect("a directory to report into");
    let reported = directory.path().join("started-display");
    let compositor = Compositor::started_with(&format!(
        r#"{{
  "output": {{ "displays": [{{ "name": "left", "size": [1920, 1080] }}] }},
  "startup": {{
    "commands": [["sh", "-c", "printf '%s' \"$WAYLAND_DISPLAY\" > {0}.new && mv {0}.new {0}"]]
  }}
}}"#,
        reported.display()
    ));

    assert_eq!(
        compositor.await_file(&reported),
        compositor.wayland_display()
    );
}

/// What an app started by a compositor with the EGL vendor `manifest` has in
/// `__EGL_VENDOR_LIBRARY_FILENAMES`. See
/// [`Compositor::started_with_an_egl_vendor`].
fn an_apps_egl_vendor(manifest: &str, for_itself: bool) -> String {
    let directory = tempfile::tempdir().expect("a directory to report into");
    let reported = directory.path().join("egl-vendor");
    let compositor = Compositor::started_with_an_egl_vendor(
        &format!(
            r#"{{
  "output": {{ "displays": [{{ "name": "left", "size": [1920, 1080] }}] }},
  "startup": {{
    "commands": [["sh", "-c", "printf '%s' \"${{__EGL_VENDOR_LIBRARY_FILENAMES-unset}}\" > {0}.new && mv {0}.new {0}"]]
  }}
}}"#,
            reported.display()
        ),
        manifest,
        for_itself,
    );
    compositor.await_file(&reported)
}

/// An app for the NVIDIA card of a laptop whose desk draws with Mesa finds
/// NVIDIA's EGL.
#[test]
fn an_app_does_not_get_the_egl_vendor_the_launcher_picked_for_the_desk() {
    assert_eq!(an_apps_egl_vendor("/mesa.json", true), "unset");
}

#[test]
fn an_app_gets_the_egl_vendor_the_user_set() {
    assert_eq!(an_apps_egl_vendor("/users.json", false), "/users.json");
}

/// An empty spawn does not stop the compositor reading that chrome.
///
/// `an_empty_command_spawns_nothing` unit-tests the refusal. This checks the
/// connection's reader thread survives, since indexing an empty command would
/// panic it. The follow-up must be a second request on the same chrome: a new
/// connection, or a broadcast to this one, still works after the reader dies.
#[test]
fn a_spawn_with_no_command_does_not_stop_the_compositor_listening() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();

    chrome
        .say(&ChromeMessage::Spawn {
            command: vec![],
            from: None,
        })
        .expect("the chrome socket takes it");

    let after = compositor.scratch_file("ran-after-the-empty-spawn");
    chrome
        .say(&ChromeMessage::Spawn {
            command: vec![
                "sh".to_string(),
                "-c".to_string(),
                format!("printf ran > {0}.new && mv {0}.new {0}", after.display()),
            ],
            from: None,
        })
        .expect("the chrome socket takes the second one");

    assert_eq!(
        compositor.await_file(&after),
        "ran",
        "the compositor stopped reading this chrome after it sent an empty spawn"
    );
}

/// A spawn logs the pid of the process it started.
///
/// With the arrival log below, this splits a slow launch into app startup and
/// time to connect. The pid matches the two lines when several spawns are in
/// flight. `$$` is the shell's pid, which is the process the compositor
/// started.
#[test]
fn a_spawn_says_which_process_it_started() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();

    let reported = compositor.scratch_file("spawned-pid");
    chrome
        .say(&ChromeMessage::Spawn {
            command: vec![
                "sh".to_string(),
                "-c".to_string(),
                // Write by rename, as above.
                format!(
                    "printf '%s' $$ > {0}.new && mv {0}.new {0}",
                    reported.display()
                ),
            ],
            from: None,
        })
        .expect("the chrome socket takes a spawn");

    let pid = compositor.await_file(&reported);

    compositor.wait_for_log(&format!("spawning client pid={pid}"));
}

/// A client that connects is logged with its pid.
///
/// The pid comes from the kernel's peer credentials, which a unit test on a
/// socket pair cannot show belong to the real client.
#[test]
fn a_client_that_reaches_the_socket_is_said_to_have_arrived() {
    let compositor = Compositor::started_with(ONE_DISPLAY);

    let client = compositor.client("arriving");

    compositor.wait_for_log(&format!("app client connected pid={}", client.pid()));
}

/// A window is announced when it first draws, with its size and what its
/// client said before: a title, an app id, a fixed size, which makes it a
/// dialog, and a request to draw its own frame, which the test client always
/// makes.
///
/// `test-client` cannot rename its window, so `app_titled` and
/// `app_desktop_id` after the first frame are covered in `domicile-host`.
#[test]
fn a_fixed_size_window_is_announced_as_a_dialog_at_the_size_it_drew() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let _client = compositor.client_with(
        "a dialog",
        &["--min-size", "320x240", "--max-size", "320x240"],
    );

    let appeared = chrome
        .wait_for(|message| matches!(message, HostMessage::AppAppeared { .. }))
        .expect("a client that drew a window is announced to the chrome");
    let HostMessage::AppAppeared {
        title,
        desktop_id,
        size,
        dialog,
        client_frame,
        ..
    } = appeared
    else {
        unreachable!("the wait matched on this variant")
    };
    assert_eq!(title.as_deref(), Some("a dialog"));
    // The id `test-client` sets.
    assert_eq!(
        desktop_id.as_deref(),
        Some("com.domicile_desktop.test-client")
    );
    assert_eq!(size, [320.0, 240.0]);
    assert!(dialog, "a fixed-size window is a dialog");
    assert!(client_frame, "the client asked to draw its own frame");
}

/// A window a client makes another's dialog after both have drawn has the
/// chrome told whose it is.
#[test]
fn a_window_made_a_dialog_after_it_drew_has_the_chrome_told_whose() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let _client = compositor.client_with("a window with a dialog", &["--dialog"]);
    let appeared = |chrome: &mut test_chrome::Chrome| {
        let appeared = chrome
            .wait_for(|message| matches!(message, HostMessage::AppAppeared { .. }))
            .expect("a client that drew a window is announced to the chrome");
        let HostMessage::AppAppeared { app_id, dialog, .. } = appeared else {
            unreachable!("the wait matched on this variant")
        };
        (app_id, dialog)
    };
    let (window, _) = appeared(&mut chrome);
    let (dialog, parented_at_first_frame) = appeared(&mut chrome);
    assert!(
        !parented_at_first_frame,
        "the dialog has no parent until after it drew"
    );

    assert_eq!(
        chrome
            .wait_for(|message| matches!(message, HostMessage::AppTransientFor { .. }))
            .expect("a parent set after the first frame reaches the chrome"),
        HostMessage::AppTransientFor {
            app_id: dialog,
            transient_for: Some(window),
        }
    );
}

/// A client's minimum and maximum sizes reach the chrome.
///
/// Electron apps set a minimum size and do not draw below it. Both limits are
/// checked because separate code forwards each.
#[test]
fn a_client_that_limits_its_size_has_the_chrome_told() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let _client = compositor.client_with(
        "a window with limits",
        &["--min-size", "680x500", "--max-size", "1920x0"],
    );

    let smallest = chrome
        .wait_for(|message| matches!(message, HostMessage::AppMinSize { .. }))
        .expect("a client with a minimum size has the chrome told");
    let HostMessage::AppMinSize { size, .. } = smallest else {
        unreachable!("the wait matched on this variant")
    };
    assert_eq!(size, [680.0, 500.0]);

    let largest = chrome
        .wait_for(|message| matches!(message, HostMessage::AppMaxSize { .. }))
        .expect("a client with a maximum size has the chrome told");
    let HostMessage::AppMaxSize { size, .. } = largest else {
        unreachable!("the wait matched on this variant")
    };
    // `0` means no limit on that axis.
    assert_eq!(size, [1920.0, 0.0]);
}

/// A window that redraws at a new size has the chrome told.
///
/// The engine maps the pointer into the window by the size it was last told,
/// so a stale size puts every click off by the ratio of the two.
#[test]
fn a_window_that_draws_at_a_new_size_has_the_chrome_told() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let _client = compositor.client_with("a growing window", &["--resize-to", "400x300"]);

    let resized = chrome
        .wait_for(|message| matches!(message, HostMessage::AppResized { .. }))
        .expect("a window that drew at a new size has the chrome told");
    let HostMessage::AppResized { size, .. } = resized else {
        unreachable!("the wait matched on this variant")
    };
    assert_eq!(size, [400.0, 300.0]);
}

/// A window cropped by a viewport source with no destination is the source's
/// size, as `wp_viewporter` defines it.
///
/// Sized by the whole buffer, the engine would squeeze the crop into a box the
/// buffer's width, and the window would be drawn narrower than the client
/// drew it.
#[test]
fn a_window_cropped_by_its_viewport_is_the_crops_size() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let _client = compositor.client_with("a cropped window", &["--viewport-source", "200x150"]);

    let appeared = chrome
        .wait_for(|message| matches!(message, HostMessage::AppAppeared { .. }))
        .expect("a cropped window appears");
    let HostMessage::AppAppeared { size, .. } = appeared else {
        unreachable!("the wait matched on this variant")
    };
    assert_eq!(size, [200.0, 150.0], "the crop's size, not the buffer's");
}

/// A window resized by its viewport alone, with no new buffer, has the chrome
/// told.
///
/// The commit changes how the buffer on screen maps, which is a new frame even
/// though no buffer came with it.
#[test]
fn a_window_resized_by_its_viewport_alone_has_the_chrome_told() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let _client = compositor.client_with("a rescaled window", &["--viewport-to", "400x300"]);

    let resized = chrome
        .wait_for(|message| matches!(message, HostMessage::AppResized { .. }))
        .expect("a window resized by its viewport has the chrome told");
    let HostMessage::AppResized { size, .. } = resized else {
        unreachable!("the wait matched on this variant")
    };
    assert_eq!(size, [400.0, 300.0]);
}

/// A window drawn as one `wp_single_pixel_buffer_v1` color, stretched by its
/// viewport, appears at the viewport's size.
///
/// The compositor advertises the protocol, so a client may map with it. A
/// buffer the compositor did not recognize was never shown, and the window
/// never appeared.
#[test]
fn a_window_drawn_as_a_single_pixel_appears_at_its_viewports_size() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let _client = compositor.client_with("a one-color window", &["--single-pixel-at", "200x150"]);

    let appeared = chrome
        .wait_for(|message| matches!(message, HostMessage::AppAppeared { .. }))
        .expect("a window drawn as a single pixel appears");
    let HostMessage::AppAppeared { size, .. } = appeared else {
        unreachable!("the wait matched on this variant")
    };
    assert_eq!(
        size,
        [200.0, 150.0],
        "the viewport's size, not the buffer's"
    );
}

/// A window whose client takes its buffer away closes, and opens as a new
/// window, with the title it had, when the client draws it again.
#[test]
fn a_window_that_hides_itself_closes_and_comes_back_as_a_new_one() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut client = Raw::connected(&compositor);
    let window = client.drawn_window((200, 100));
    client.roundtrip();
    let (first, _) = appeared(&mut chrome);

    client.hide(&window);
    client.roundtrip();
    assert_eq!(
        chrome
            .wait_for(|message| matches!(message, HostMessage::AppClosed { .. }))
            .expect("the chrome is told a hidden window is gone"),
        HostMessage::AppClosed {
            app_id: first.clone()
        }
    );

    client.configured(&window);
    client.draw(&window.surface, (200, 100));
    client.roundtrip();
    let (second, title) = appeared(&mut chrome);
    assert_ne!(second, first, "the closed window's id is not used again");
    assert_eq!(title.as_deref(), Some("raw"));
}

/// A player that hides its window keeps its idle inhibitor, which holds the
/// screens on only while the window is there.
#[test]
fn a_window_that_hides_itself_stops_holding_the_screens_on() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut client = Raw::connected(&compositor);
    let window = client.drawn_window((200, 100));
    client.hold_the_screens_on(&window);
    client.roundtrip();
    assert_eq!(holders(&mut chrome, 1).len(), 1);

    client.hide(&window);
    client.roundtrip();
    assert_eq!(holders(&mut chrome, 2), Vec::<String>::new());

    client.configured(&window);
    client.draw(&window.surface, (200, 100));
    client.roundtrip();
    assert_eq!(holders(&mut chrome, 3).len(), 1);
}

/// What holds the screens on, as a page that starts listening under `id` is
/// told.
fn holders(chrome: &mut test_chrome::Chrome, id: u32) -> Vec<String> {
    chrome
        .say(&ChromeMessage::SystemRequest {
            id,
            request: SystemRequest::IdleHolds,
        })
        .expect("the chrome socket takes a system call");
    let heard = chrome
        .wait_for(|message| {
            matches!(message, HostMessage::SystemEvent { id: of, event: SystemEvent::IdleHolds { .. } }
                if *of == id)
        })
        .expect("the page hears what holds the screens on");
    let HostMessage::SystemEvent {
        event: SystemEvent::IdleHolds { holders },
        ..
    } = heard
    else {
        unreachable!("the wait matched on this variant")
    };
    holders
}

/// Many clients take a new window's buffer away before they have drawn one.
/// That window is configured once and opens as any other.
#[test]
fn a_window_that_opens_by_taking_its_buffer_away_is_not_closed() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut client = Raw::connected(&compositor);
    let window = client.window();
    let configured = format!("{}.configure", window.xdg_surface.id());

    client.hide(&window);
    client.waits_for(&configured, 1);
    client.draw(&window.surface, (200, 100));
    client.roundtrip();

    let message = chrome
        .wait_for(|message| {
            matches!(
                message,
                HostMessage::AppAppeared { .. } | HostMessage::AppClosed { .. }
            )
        })
        .expect("the window is announced");
    assert!(
        matches!(message, HostMessage::AppAppeared { .. }),
        "{message:?}"
    );
    assert_eq!(client.heard(&configured), 1);
}

/// A menu whose client takes its buffer away closes, and is placed as a new
/// one when the client draws it again.
#[test]
fn a_menu_that_hides_itself_closes_and_comes_back_as_a_new_one() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut chrome = compositor.chrome();
    let mut client = Raw::connected(&compositor);
    let window = client.drawn_window((200, 100));
    let menu = client.popup(&window, (50, 40));
    client.waits_for(&format!("{}.configure", menu.xdg_surface.id()), 1);
    client.draw(&menu.surface, (50, 40));
    client.roundtrip();
    let first = placed(&mut chrome);

    client.hide(&menu);
    client.roundtrip();
    assert_eq!(
        chrome
            .wait_for(|message| matches!(message, HostMessage::AppClosed { .. }))
            .expect("the chrome is told a hidden menu is gone"),
        HostMessage::AppClosed {
            app_id: first.clone()
        }
    );

    client.configured(&menu);
    client.draw(&menu.surface, (50, 40));
    client.roundtrip();
    assert_ne!(
        placed(&mut chrome),
        first,
        "the closed menu's id is not used again"
    );
}

/// The id and title of the next window the chrome is told of.
fn appeared(chrome: &mut test_chrome::Chrome) -> (String, Option<String>) {
    let appeared = chrome
        .wait_for(|message| matches!(message, HostMessage::AppAppeared { .. }))
        .expect("a client that drew a window is announced to the chrome");
    let HostMessage::AppAppeared { app_id, title, .. } = appeared else {
        unreachable!("the wait matched on this variant")
    };
    (app_id, title)
}

/// The id of the next menu the chrome is told of.
fn placed(chrome: &mut test_chrome::Chrome) -> String {
    let placed = chrome
        .wait_for(|message| matches!(message, HostMessage::PopupPlaced { .. }))
        .expect("a client that drew a menu is announced to the chrome");
    let HostMessage::PopupPlaced { app_id, .. } = placed else {
        unreachable!("the wait matched on this variant")
    };
    app_id
}

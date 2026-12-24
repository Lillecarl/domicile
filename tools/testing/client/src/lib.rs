//! A minimal Wayland client that tests open windows with.
//!
//! It needs no weston, libwayland or GPU, so checks that need a real client
//! run on any machine that builds the workspace.
//!
//! The `test-client` executable is a `[[bin]]` of
//! `domicile-compositor`. Cargo builds a package's binaries when it builds that
//! package's tests, but cannot depend on another package's binary, so this is
//! how `cargo test -p domicile-compositor` gets the client it spawns.

#![allow(
    clippy::print_stderr,
    reason = "a test fixture: the tests that start it read what it says"
)]

use std::ffi::OsString;
use std::process::ExitCode;

mod anchor_protocol;
pub mod arguments;
mod notification;
pub mod trace;
mod tray;
mod window;

pub use window::{
    scrolled_to, BUBBLE, BUBBLE_GROWN, CARET, CARET_ADVANCE, DEEP_COLOR, POPUP, POPUP_COLOR,
    POPUP_MOVED, SCROLLING_BUBBLE, STRIPE_COLOR, TRANSLUCENT_ALPHA, TRANSLUCENT_COLORS,
    TURNED_COLORS,
};

/// The requests and events of `domicile_anchor_v1`'s global, for a client that
/// sends any of them.
pub fn anchor_manager_interface() -> &'static wayland_client::backend::protocol::Interface {
    use wayland_client::Proxy;
    anchor_protocol::domicile_anchor_manager_v1::DomicileAnchorManagerV1::interface()
}

/// Run the client: open a window on `WAYLAND_DISPLAY` and draw until killed.
///
/// See [`arguments`] for the accepted command line.
pub fn run(command_line: impl IntoIterator<Item = OsString>) -> ExitCode {
    let asked = match arguments::arguments(command_line) {
        Ok(asked) => asked,
        Err(err) => {
            eprintln!("test-client: {err}");
            eprintln!(
                "usage: test-client [--title NAME] [--trace] [--translucent] [--still] [--follow-configure] [--ask-for-focus | --ask-for-focus-when-entered | --ask-for-focus-when-left | --ask-for-focus-with-its-launch-token] [--hold-the-screens-on] [--hold-the-screens-on-before-it-has-a-window] [--inhibit-shortcuts | --inhibit-shortcuts-before-it-has-a-window] [--outlive-its-window] [--ring-the-bell] [--copy TEXT] [--copy-primary TEXT] [--notify SUMMARY] [--tray] [--paste] [--take-drag MIME [--keep-drops]] [--drag-out TEXT [--drag-out-when-entered]] [--popup] [--popup-grab] [--repositioned-popup] [--popup-over-itself | --popups-over-each-other] [--anchor NAME] [--sliding-menu | --grabbing-menu] [--bubble] [--bubble-without-input] [--redrawn-bubble] [--bubble-hidden-last] [--scrolling-bubble [--late-bubble]] [--resized-bubble [--stretched-bubble]] [--window-geometry WxH+X+Y] [--min-size WxH] [--max-size WxH] [--viewport-source WxH] [--viewport-to WxH] [--single-pixel-at WxH] [--buffer-transform TURN] [--no-touch] [--text-input]"
            );
            return ExitCode::from(2);
        }
    };

    if asked.trace {
        trace::wanted();
    }

    // `window::run` returns only on failure; callers end the client with a
    // signal.
    let Err(err) = window::run(&asked);
    eprintln!("test-client: {err}");
    ExitCode::FAILURE
}

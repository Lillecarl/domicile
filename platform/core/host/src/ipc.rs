//! Host-chrome IPC: newline-delimited JSON, one message per line.
//!
//! Transport-agnostic, so tests can use in-memory strings.
//! [`apply_chrome_message`] runs the version handshake and forwards chrome
//! messages to [`Host`].

use domicile_protocol::{negotiate, ChromeMessage, HostMessage, PROTOCOL_VERSION};
use serde::Serialize;

use crate::Host;

/// Encodes a message as one newline-terminated JSON line.
pub fn to_line<T: Serialize>(message: &T) -> String {
    let mut line = serde_json::to_string(message).expect("protocol messages always serialize");
    line.push('\n');
    line
}

/// Parses one chrome message from a JSON line without its newline.
pub fn parse_chrome(line: &str) -> Result<ChromeMessage, serde_json::Error> {
    serde_json::from_str(line)
}

/// Applies a parsed chrome message and returns the replies.
///
/// Before the handshake, only `Hello` is handled. The compositor parses each
/// line itself, so it can intercept messages such as `Spawn` first.
pub fn apply_chrome_message(
    host: &mut Host,
    ready: &mut bool,
    message: ChromeMessage,
) -> Vec<HostMessage> {
    match message {
        ChromeMessage::Hello {
            protocol_version, ..
        } => match negotiate(protocol_version) {
            Ok(agreed) => {
                *ready = true;
                // Send the current state after `Welcome`. State messages are
                // only sent on change, so a reloaded chrome has nothing until
                // it gets these. The keymap is the browser's only source of a
                // layout off ChromeOS; it is absent when none was set.
                [
                    HostMessage::Welcome {
                        protocol_version: agreed,
                    },
                    host.desktop.describe_desktop(),
                    // Needed before first paint, or the shell flashes the
                    // wrong theme.
                    host.desktop.describe_theme(),
                    // The theme the browser draws its own pages in.
                    host.desktop.describe_windows_theme(),
                    host.desktop.describe_appearance(),
                    // Before any site loads, so its first page is drawn dark.
                    host.desktop.describe_force_dark(),
                ]
                .into_iter()
                .chain(host.desktop.describe_keymap())
                .chain(host.desktop.describe_shell_config())
                .chain(host.desktop.describe_extensions())
                .chain(host.desktop.describe_browser_profiles())
                .chain(host.desktop.describe_spellcheck())
                .chain(host.desktop.describe_tray())
                .chain(host.desktop.describe_notifications())
                .chain(host.desktop.describe_portal_requests())
                .collect()
            }
            // Reply with this build's version so the chrome can report the
            // mismatch instead of waiting forever. `Welcome` is readable at
            // any version.
            //
            // Clear `ready` even if an earlier `Hello` succeeded: the
            // compositor broadcasts only to ready connections.
            Err(_) => {
                *ready = false;
                vec![HostMessage::Welcome {
                    protocol_version: PROTOCOL_VERSION,
                }]
            }
        },
        other if *ready => {
            // Placement/focus errors (e.g. an unknown app) are non-fatal.
            let _ = host.windows.handle_chrome_message(other);
            // Focus changes are not returned: replies go only to this
            // chrome, but every chrome needs them. The compositor broadcasts
            // `Windows::focus_change` instead.
            Vec::new()
        }
        _ => Vec::new(),
    }
}

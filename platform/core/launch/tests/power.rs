//! Tests for asking before powering off, rebooting or logging out.

use std::collections::HashMap;
use std::os::unix::net::UnixStream;
use std::sync::{Arc, Mutex};

use domicile_launch::notification::connected;
use domicile_launch::power::{confirmed, Power, Program};
use domicile_protocol::SHELL_APP_ID;
use zbus::{OwnedObjectPath, OwnedVariant};

/// What one `AccessDialog` was asked.
#[derive(Debug, PartialEq)]
struct Asked {
    handle: String,
    app_id: String,
    title: String,
    subtitle: String,
    grant: String,
    deny: String,
    destructive: bool,
}

/// An Access portal that answers every `AccessDialog` with `response`.
struct Portal {
    response: u32,
    asked: Arc<Mutex<Vec<Asked>>>,
}

/// A string option's value.
fn text(options: &HashMap<String, OwnedVariant>, key: &str) -> String {
    String::try_from(options[key].try_clone().unwrap()).unwrap()
}

#[zbus::interface(name = "org.freedesktop.impl.portal.Access")]
impl Portal {
    #[allow(clippy::too_many_arguments)] // The portal's signature.
    async fn access_dialog(
        &self,
        handle: OwnedObjectPath,
        app_id: String,
        _parent_window: String,
        title: String,
        subtitle: String,
        _body: String,
        options: HashMap<String, OwnedVariant>,
    ) -> (u32, HashMap<String, OwnedVariant>) {
        self.asked.lock().unwrap().push(Asked {
            handle: handle.to_string(),
            app_id,
            title,
            subtitle,
            grant: text(&options, "grant_label"),
            deny: text(&options, "deny_label"),
            destructive: bool::try_from(&options["destructive"]).unwrap(),
        });
        (self.response, HashMap::new())
    }
}

/// The client's end of a fake Access portal answering `response`, and what
/// each dialog was asked.
fn a_portal(response: u32) -> (zbus::Connection, zbus::Connection, Arc<Mutex<Vec<Asked>>>) {
    let (theirs, ours) = UnixStream::pair().unwrap();
    let asked = Arc::new(Mutex::new(Vec::new()));
    let portal = Portal {
        response,
        asked: Arc::clone(&asked),
    };
    let guid = zbus::Guid::generate();
    let server = std::thread::spawn(move || {
        zbus::block_on(
            zbus::connection::Builder::unix_stream(theirs)
                .server(guid)
                .p2p()
                .serve_at("/org/freedesktop/portal/desktop", portal)
                .build(),
        )
        .unwrap()
    });
    let client = connected(zbus::connection::Builder::unix_stream(ours).p2p()).unwrap();
    (server.join().unwrap(), client, asked)
}

#[test]
fn power_off_asks_in_the_access_dialog() {
    let (_server, client, asked) = a_portal(0);
    assert_eq!(confirmed(&client, Power::Off), Ok(true));
    assert_eq!(
        *asked.lock().unwrap(),
        [Asked {
            handle: format!(
                "/org/freedesktop/portal/desktop/request/launcher/shutdown_{}",
                std::process::id()
            ),
            app_id: SHELL_APP_ID.to_string(),
            title: "Shut down?".to_string(),
            subtitle: "Are you sure you want to shut down? Unsaved work is lost.".to_string(),
            grant: "Shut down".to_string(),
            deny: "Cancel".to_string(),
            destructive: true,
        }]
    );
}

#[test]
fn reboot_asks_its_own_question() {
    let (_server, client, asked) = a_portal(0);
    assert_eq!(confirmed(&client, Power::Reboot), Ok(true));
    let asked = asked.lock().unwrap();
    assert!(asked[0].handle.contains("/launcher/reboot_"));
    assert_eq!(asked[0].title, "Reboot?");
    assert_eq!(
        asked[0].subtitle,
        "Are you sure you want to reboot? Unsaved work is lost."
    );
    assert_eq!(asked[0].grant, "Reboot");
}

#[test]
fn log_out_asks_its_own_question() {
    let (_server, client, asked) = a_portal(0);
    assert_eq!(confirmed(&client, Power::LogOut), Ok(true));
    let asked = asked.lock().unwrap();
    assert!(asked[0].handle.contains("/launcher/logout_"));
    assert_eq!(asked[0].title, "Log out?");
    assert_eq!(
        asked[0].subtitle,
        "Are you sure you want to log out? Unsaved work is lost."
    );
    assert_eq!(asked[0].grant, "Log out");
}

#[test]
fn a_canceled_or_unanswered_dialog_is_a_no() {
    // 2 is the portal's "ended some other way", such as no shell to ask.
    for response in [1, 2] {
        let (_server, client, _) = a_portal(response);
        assert_eq!(confirmed(&client, Power::Off), Ok(false));
    }
}

#[test]
fn an_unknown_answer_is_an_error() {
    let (_server, client, _) = a_portal(7);
    assert!(confirmed(&client, Power::Off).is_err());
}

#[test]
fn power_runs_systemctl_ignoring_inhibitors() {
    assert_eq!(
        Power::Off.command(None),
        Ok((
            Program::Systemctl,
            vec!["poweroff".to_string(), "-i".to_string()]
        ))
    );
    assert_eq!(
        Power::Reboot.command(None),
        Ok((
            Program::Systemctl,
            vec!["reboot".to_string(), "-i".to_string()]
        ))
    );
}

#[test]
fn log_out_terminates_this_login_session() {
    assert_eq!(
        Power::LogOut.command(Some("4")),
        Ok((
            Program::Loginctl,
            vec!["terminate-session".to_string(), "4".to_string()]
        ))
    );
}

#[test]
fn log_out_outside_a_login_session_is_an_error() {
    assert!(Power::LogOut.command(None).is_err());
}

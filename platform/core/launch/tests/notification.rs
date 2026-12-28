use std::collections::HashMap;
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::sync::{Arc, Mutex};

use domicile_launch::config_notice::{ConfigNotice, ConfigNoticeUp};
use domicile_launch::notification::{connected, notify, ANSWER_WITHIN};
use zbus::OwnedVariant;

/// One `Notify` call the fake server received.
#[derive(Debug, PartialEq)]
struct Heard {
    app_name: String,
    app_icon: String,
    summary: String,
    body: String,
    urgency: Option<u8>,
}

struct Server {
    heard: Arc<Mutex<Vec<Heard>>>,
    closed: Arc<Mutex<Vec<u32>>>,
}

#[zbus::interface(name = "org.freedesktop.Notifications")]
impl Server {
    #[allow(clippy::too_many_arguments)]
    fn notify(
        &self,
        app_name: String,
        _replaces_id: u32,
        app_icon: String,
        summary: String,
        body: String,
        _actions: Vec<String>,
        hints: HashMap<String, OwnedVariant>,
        _expire_timeout: i32,
    ) -> u32 {
        let urgency = hints
            .get("urgency")
            .map(|value| u8::try_from(value).unwrap());
        let mut told = self.heard.lock().unwrap();
        told.push(Heard {
            app_name,
            app_icon,
            summary,
            body,
            urgency,
        });
        u32::try_from(told.len()).unwrap()
    }

    fn close_notification(&self, id: u32) {
        self.closed.lock().unwrap().push(id);
    }
}

/// A fake server and a client, connected peer-to-peer over a socket pair.
fn paired() -> (zbus::Connection, zbus::Connection, Arc<Mutex<Vec<Heard>>>) {
    let (server, client, heard, _) = paired_hearing_closes();
    (server, client, heard)
}

/// [`paired`], with the ids of what the client closed too.
#[allow(clippy::type_complexity)]
fn paired_hearing_closes() -> (
    zbus::Connection,
    zbus::Connection,
    Arc<Mutex<Vec<Heard>>>,
    Arc<Mutex<Vec<u32>>>,
) {
    let (theirs, ours) = UnixStream::pair().unwrap();
    let heard = Arc::new(Mutex::new(Vec::new()));
    let closed = Arc::new(Mutex::new(Vec::new()));
    let guid = zbus::Guid::generate();
    let server = std::thread::spawn({
        let heard = Arc::clone(&heard);
        let closed = Arc::clone(&closed);
        move || {
            zbus::block_on(
                zbus::connection::Builder::unix_stream(theirs)
                    .server(guid)
                    .p2p()
                    .serve_at("/org/freedesktop/Notifications", Server { heard, closed })
                    .build(),
            )
            .unwrap()
        }
    });
    let client = connected(zbus::connection::Builder::unix_stream(ours).p2p()).unwrap();
    (server.join().unwrap(), client, heard, closed)
}

#[test]
fn says_what_failed_as_domicile() {
    let (_server, client, heard) = paired();
    notify(
        &client,
        "",
        "domicile.ts did not reload",
        "SyntaxError: Unexpected token",
    )
    .unwrap();
    assert_eq!(
        *heard.lock().unwrap(),
        [Heard {
            app_name: "Domicile".into(),
            app_icon: String::new(),
            summary: "domicile.ts did not reload".into(),
            body: "SyntaxError: Unexpected token".into(),
            urgency: Some(2),
        }]
    );
}

#[test]
fn draws_with_the_icon_given() {
    let (_server, client, heard) = paired();
    notify(&client, "element", "Element runs on its own Electron", "").unwrap();
    assert_eq!(heard.lock().unwrap()[0].app_icon, "element");
}

#[test]
fn a_server_that_never_answers_is_an_error_not_a_hang() {
    let (theirs, ours) = UnixStream::pair().unwrap();
    let guid = zbus::Guid::generate();
    let server = std::thread::spawn(move || {
        zbus::block_on(
            zbus::connection::Builder::unix_stream(theirs)
                .server(guid)
                .p2p()
                .build(),
        )
        .unwrap()
    });
    let client = connected(zbus::connection::Builder::unix_stream(ours).p2p()).unwrap();
    let _server = server.join().unwrap();
    let asked = std::time::Instant::now();
    assert!(notify(&client, "", "summary", "body").is_err());
    assert!(asked.elapsed() < ANSWER_WITHIN * 2);
}

fn a_mistake() -> ConfigNotice {
    ConfigNotice::mistake(Path::new("/c/domicile.json"), "no such key", "")
}

#[test]
fn a_fixed_config_takes_its_notice_down_once() {
    let (_server, client, _, closed) = paired_hearing_closes();
    let up = ConfigNoticeUp::default();
    up.say(&client, &a_mistake()).unwrap();
    up.fixed(|| Ok(client.clone())).unwrap();
    up.fixed(|| panic!("nothing is up")).unwrap();
    assert_eq!(*closed.lock().unwrap(), [1]);
}

#[test]
fn a_later_config_notice_takes_the_earlier_ones_place() {
    let (_server, client, heard, closed) = paired_hearing_closes();
    let up = ConfigNoticeUp::default();
    up.say(&client, &a_mistake()).unwrap();
    up.say(&client, &a_mistake()).unwrap();
    assert_eq!(*closed.lock().unwrap(), [1]);
    assert_eq!(heard.lock().unwrap().len(), 2);
}

/// Its id is another notification's now.
#[test]
fn a_config_notice_the_last_compositor_showed_is_left_alone() {
    let (_server, client, _, closed) = paired_hearing_closes();
    let up = ConfigNoticeUp::default();
    up.say(&client, &a_mistake()).unwrap();
    up.forget();
    up.fixed(|| Ok(client.clone())).unwrap();
    assert!(closed.lock().unwrap().is_empty());
}

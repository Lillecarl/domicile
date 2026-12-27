//! Who may start a cast, on a private `dbus-daemon`.

use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};

use domicile_miracast::cast::Buses;
use domicile_miracast::p2p::Peer;
use domicile_miracast::service::{self, Miracast, State};
use zbus::Connection;

/// The name the running desktop owns.
const DESKTOP: &str = "org.freedesktop.impl.portal.desktop.domicile";

/// A session bus. Stopped on drop.
struct Bus {
    daemon: Child,
    address: String,
    _directory: tempfile::TempDir,
}

impl Bus {
    fn started() -> Bus {
        let directory = tempfile::tempdir().expect("a directory");
        let config = directory.path().join("bus.conf");
        let listen = format!("unix:path={}", directory.path().join("bus").display());
        std::fs::write(
            &config,
            format!(
                r#"<busconfig><type>session</type><listen>{listen}</listen>
<policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>"#
            ),
        )
        .expect("the config is written");
        let mut daemon = Command::new("dbus-daemon")
            .args(["--nofork", "--print-address"])
            .arg(format!("--config-file={}", config.display()))
            .stdout(Stdio::piped())
            .spawn()
            .expect("dbus-daemon starts; it is in `nix develop .#full`");
        let mut address = String::new();
        BufReader::new(daemon.stdout.take().expect("stdout was piped"))
            .read_line(&mut address)
            .expect("dbus-daemon prints its address");
        Bus {
            daemon,
            address: address.trim().to_string(),
            _directory: directory,
        }
    }

    fn client(&self) -> Connection {
        zbus::block_on(zbus::connection::Builder::address(self.address.as_str()).build())
            .expect("the bus takes a client")
    }
}

impl Drop for Bus {
    fn drop(&mut self) {
        let _ = self.daemon.kill();
        let _ = self.daemon.wait();
    }
}

/// The service on `bus`, with a TV near, `p2p:/p/1`.
fn serving(bus: &Bus) -> Connection {
    let state = Arc::new(Mutex::new(State::default()));
    let buses = Buses {
        session: bus.client(),
        system: bus.client(),
    };
    let served = zbus::block_on(
        zbus::connection::Builder::address(bus.address.as_str())
            .name(service::NAME)
            .serve_at(
                service::PATH,
                Miracast {
                    state: state.clone(),
                    buses: Arc::new(buses),
                    name: "desk".to_string(),
                },
            )
            .build(),
    )
    .expect("the service is served");
    service::peers_found(
        &state,
        &served,
        vec![Peer {
            path: "/p/1".into(),
            name: "Fire TV".into(),
        }],
    );
    served
}

/// Asks for a cast to the TV as `client`.
fn cast(client: &Connection) -> Result<String, zbus::Error> {
    zbus::block_on(client.call_method(
        Some(service::NAME),
        service::PATH,
        Some(service::INTERFACE),
        "Cast",
        &("p2p:/p/1",),
    ))?
    .body()
    .deserialize()
}

#[test]
fn the_desktop_casts_from_any_of_its_connections() {
    let bus = Bus::started();
    let _service = serving(&bus);
    let desktop = bus.client();
    zbus::block_on(desktop.request_name(DESKTOP)).expect("nobody has the name");

    let cast = cast(&bus.client()).expect("a cast");
    assert!(cast.starts_with("cast-"), "{cast}");
}

#[test]
fn another_program_starts_no_cast() {
    let bus = Bus::started();
    let _service = serving(&bus);
    let desktop = bus.client();
    zbus::block_on(desktop.request_name(DESKTOP)).expect("nobody has the name");

    let asked = Command::new("dbus-send")
        .args(["--session", "--type=method_call", "--print-reply"])
        .arg(format!("--dest={}", service::NAME))
        .arg(service::PATH)
        .arg(format!("{}.Cast", service::INTERFACE))
        .arg("string:p2p:/p/1")
        .env("DBUS_SESSION_BUS_ADDRESS", &bus.address)
        .output()
        .expect("dbus-send runs; it is in `nix develop .#full`");

    let why = String::from_utf8_lossy(&asked.stderr);
    assert!(
        why.contains("org.freedesktop.DBus.Error.AccessDenied"),
        "{} {why}",
        String::from_utf8_lossy(&asked.stdout)
    );
}

#[test]
fn with_no_desktop_running_nothing_starts_a_cast() {
    let bus = Bus::started();
    let _service = serving(&bus);

    let why = cast(&bus.client())
        .expect_err("no desktop asked")
        .to_string();
    assert!(why.contains("AccessDenied"), "{why}");
}

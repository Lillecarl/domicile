//! `domicile inhibit-idle`'s hold, on a session bus of its own.

use std::io::{BufRead as _, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{channel, Sender};
use std::time::{Duration, Instant};

use domicile_launch::idle_inhibit::inhibit_idle_on;

const NAME: &str = "org.freedesktop.ScreenSaver";

/// How long a hold may take to arrive.
const ARRIVES_WITHIN: Duration = Duration::from_secs(10);

/// A compositor restart leaves the command running, so the new compositor is
/// asked to keep the screens on too.
#[test]
fn the_next_compositor_holds_the_screens_on() {
    let bus = Bus::start();
    let (told, holds) = channel();
    let directory = tempfile::tempdir().unwrap();
    let started = directory.path().join("started");
    let done = directory.path().join("done");
    let compositor = bus.serves_the_screen_saver(&told);
    let command = [
        "sh".to_string(),
        "-c".to_string(),
        format!(
            "touch {}; until [ -e {} ]; do sleep 0.05; done",
            started.display(),
            done.display()
        ),
    ];
    let ours = bus.connect();
    let running =
        std::thread::spawn(move || inhibit_idle_on(&ours, &command, |said| panic!("{said}")));
    let first = holds.recv_timeout(ARRIVES_WITHIN);
    let until = Instant::now() + ARRIVES_WITHIN;
    while !started.exists() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(10));
    }

    zbus::block_on(compositor.close()).expect("the first compositor leaves the bus");
    let _next = bus.serves_the_screen_saver(&told);
    let second = holds.recv_timeout(ARRIVES_WITHIN);

    std::fs::write(&done, "").unwrap();
    let status = running.join().unwrap().expect("the command ran");
    assert!(status.success());
    assert_eq!(first.as_deref(), Ok("sh"));
    assert_eq!(second.as_deref(), Ok("sh"), "the new compositor was asked");
}

/// A screen saver that says who holds the screens on.
struct ScreenSaver {
    told: Sender<String>,
}

#[zbus::interface(name = "org.freedesktop.ScreenSaver")]
impl ScreenSaver {
    fn inhibit(&self, application: String, _reason: String) -> u32 {
        self.told.send(application).expect("the test is listening");
        1
    }

    fn un_inhibit(&self, _cookie: u32) {}
}

/// A private `dbus-daemon`, ended on drop.
struct Bus {
    daemon: Child,
    address: String,
}

impl Bus {
    fn start() -> Bus {
        let mut daemon = Command::new("dbus-daemon")
            .args(["--session", "--nofork", "--print-address=1"])
            .stdout(Stdio::piped())
            .spawn()
            .expect("dbus-daemon starts; it is in `nix develop .#full`");
        let mut address = String::new();
        BufReader::new(daemon.stdout.take().expect("its output is piped"))
            .read_line(&mut address)
            .expect("dbus-daemon prints its address");
        Bus {
            daemon,
            address: address.trim().to_string(),
        }
    }

    fn connect(&self) -> zbus::Connection {
        zbus::block_on(zbus::connection::Builder::address(self.address.as_str()).build())
            .expect("the bus answers")
    }

    fn serves_the_screen_saver(&self, told: &Sender<String>) -> zbus::Connection {
        zbus::block_on(
            zbus::connection::Builder::address(self.address.as_str())
                .serve_at(
                    "/org/freedesktop/ScreenSaver",
                    ScreenSaver { told: told.clone() },
                )
                .name(NAME)
                .build(),
        )
        .expect("the name is free")
    }
}

impl Drop for Bus {
    fn drop(&mut self) {
        // Fails only when it has ended already.
        let _ = self.daemon.kill();
        let _ = self.daemon.wait();
    }
}

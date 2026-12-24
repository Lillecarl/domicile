//! The server driven by a real `reis` client over a socket.
//!
//! The server runs on a calloop loop, as on the Wayland thread. The compositor
//! it serves records what it was asked to inject, since `inject` is
//! `handle_client_request` in the real one.

use std::sync::mpsc::{channel, Receiver};
use std::time::{Duration, Instant};

use calloop::EventLoop;
use domicile_scene::Point;
use reis::ei;
use reis::enumflags2::BitFlags;
use reis::event::{Connection, Device, DeviceCapability};

use super::barriers::{placed, Zone};
use super::recorded::{a_client, a_receiver, Got, Recorded, Saw, KEYSYM_A, KEYSYM_CAPITAL_A};
use super::Compositor;
use super::{serve, Capabilities, Capture, Captured, Captures, DeskInput, Display, Eis, Emulated};
use crate::{SeatInput, Seen};

/// How long a test waits for the client or the server.
const PATIENCE: Duration = Duration::from_secs(10);

const EVERYTHING: Capabilities = Capabilities {
    pointer: true,
    pointer_absolute: true,
    keyboard: true,
    touch: true,
};

/// A served loop and the compositor it serves.
struct Served {
    event_loop: EventLoop<'static, Recorded>,
    compositor: Recorded,
    eis: Eis,
    captures: Captures,
}

impl Served {
    fn new() -> Served {
        let event_loop = EventLoop::try_new().unwrap();
        let (eis, captures) = serve(&event_loop.handle()).unwrap();
        Served {
            event_loop,
            compositor: Recorded::default(),
            eis,
            captures,
        }
    }

    /// Whether a capture took `request` from the seat.
    fn diverted(&mut self, request: SeatInput) -> bool {
        // Orders from the capture's handle first.
        self.event_loop
            .dispatch(Duration::ZERO, &mut self.compositor)
            .unwrap();
        self.captures
            .divert(Seen::from(&request), &self.compositor.desk())
    }

    /// Run the loop until `done` holds of what was injected.
    fn until(&mut self, done: impl Fn(&[SeatInput]) -> bool) {
        let started = Instant::now();
        while !done(&self.compositor.injected) {
            assert!(
                started.elapsed() < PATIENCE,
                "gave up waiting; injected so far: {:?}",
                self.compositor.injected
            );
            self.event_loop
                .dispatch(Duration::from_millis(10), &mut self.compositor)
                .unwrap();
        }
    }

    /// Run the loop until `done` holds of what went to the engine.
    fn until_the_engine(&mut self, done: impl Fn(&[DeskInput]) -> bool) {
        let started = Instant::now();
        while !done(&self.compositor.engine_injected) {
            assert!(
                started.elapsed() < PATIENCE,
                "gave up waiting; the engine got so far: {:?}",
                self.compositor.engine_injected
            );
            self.event_loop
                .dispatch(Duration::from_millis(10), &mut self.compositor)
                .unwrap();
        }
    }

    /// Run the loop until the client says something.
    fn heard<T>(&mut self, from: &Receiver<T>) -> T {
        let started = Instant::now();
        loop {
            if let Ok(said) = from.try_recv() {
                return said;
            }
            assert!(started.elapsed() < PATIENCE, "the client said nothing");
            self.event_loop
                .dispatch(Duration::from_millis(10), &mut self.compositor)
                .unwrap();
        }
    }
}

/// The device named `name`, emulating, with `send` run on it and then framed.
fn emulate(connection: &Connection, devices: &[Device], name: &str, send: impl FnOnce(&Device)) {
    let device = devices
        .iter()
        .find(|device| device.name() == Some(name))
        .unwrap();
    device.device().start_emulating(connection.serial(), 1);
    send(device);
    device.device().frame(connection.serial(), 1);
}

#[test]
fn a_client_gets_a_device_for_each_granted_kind_and_absolute_ones_reach_the_displays() {
    let mut served = Served::new();
    let (socket, _session) = served
        .eis
        .connect(Capabilities {
            keyboard: true,
            pointer_absolute: true,
            ..Capabilities::default()
        })
        .unwrap();
    let seen = a_client(socket, 2, |_, _| {});
    assert_eq!(
        served.heard(&seen),
        Saw::Devices(vec![
            ("keyboard".into(), vec![]),
            ("absolute pointer".into(), vec![(0, 0, 1280, 800, 2.0)]),
        ])
    );
}

#[test]
fn a_monitor_plugged_in_gives_absolute_devices_the_new_regions() {
    let mut served = Served::new();
    let (socket, _session) = served
        .eis
        .connect(Capabilities {
            keyboard: true,
            pointer_absolute: true,
            ..Capabilities::default()
        })
        .unwrap();
    let seen = a_client(socket, 2, |connection, devices| {
        emulate(connection, devices, "absolute pointer", |pointer| {
            pointer
                .interface::<ei::Button>()
                .unwrap()
                .button(0x111, ei::button::ButtonState::Press);
        });
    });
    served.until(|injected| !injected.is_empty());
    assert!(matches!(served.heard(&seen), Saw::Devices(_)));

    served.compositor.plugged.push(Display {
        position: (-1920, 0),
        logical: (1920, 1080),
        scale: 1.0,
    });
    served.eis.displays_changed();

    assert_eq!(
        served.heard(&seen),
        Saw::Devices(vec![
            ("keyboard".into(), vec![]),
            (
                "absolute pointer".into(),
                vec![(1920, 0, 1280, 800, 2.0), (0, 0, 1920, 1080, 1.0)]
            ),
        ])
    );
    assert_eq!(
        served.compositor.injected.last(),
        Some(&SeatInput::PointerButton {
            button: 0x111,
            pressed: false
        }),
        "what it held is let go of"
    );
}

/// A client may give up its absolute devices and bind them again later.
#[test]
fn an_absolute_device_bound_after_a_monitor_was_plugged_in_has_its_region() {
    let mut served = Served::new();
    let (socket, _session) = served
        .eis
        .connect(Capabilities {
            keyboard: true,
            pointer_absolute: true,
            ..Capabilities::default()
        })
        .unwrap();
    let (plugged, bind_again) = channel();
    let seen = a_client(socket, 2, move |connection, devices| {
        let seat = devices[0].seat();
        seat.bind_capabilities(DeviceCapability::Keyboard.into());
        emulate(connection, devices, "keyboard", |keyboard| {
            keyboard
                .interface::<ei::Keyboard>()
                .unwrap()
                .key(30, ei::keyboard::KeyState::Press);
        });
        connection.flush().unwrap();
        bind_again.recv().unwrap();
        seat.bind_capabilities(BitFlags::all());
    });
    served.until(|injected| !injected.is_empty());
    assert!(matches!(served.heard(&seen), Saw::Devices(_)));

    served.compositor.plugged.push(Display {
        position: (1280, 0),
        logical: (1920, 1080),
        scale: 1.0,
    });
    served.eis.displays_changed();
    // Heard after the change, as orders come in turn.
    served.eis.emulate().send(Emulated::Key {
        keycode: 31,
        pressed: true,
    });
    served.until(|injected| {
        injected
            .iter()
            .any(|request| matches!(request, SeatInput::Key { keycode: 31, .. }))
    });
    plugged.send(()).unwrap();

    assert_eq!(
        served.heard(&seen),
        Saw::Devices(vec![
            ("keyboard".into(), vec![]),
            (
                "absolute pointer".into(),
                vec![(0, 0, 1280, 800, 2.0), (1280, 0, 1920, 1080, 1.0)]
            ),
        ])
    );
}

#[test]
fn emulated_input_becomes_seat_input() {
    let mut served = Served::new();
    let (socket, _session) = served.eis.connect(EVERYTHING).unwrap();
    let _seen = a_client(socket, 4, |connection, devices| {
        emulate(connection, devices, "keyboard", |keyboard| {
            keyboard
                .interface::<ei::Keyboard>()
                .unwrap()
                .key(30, ei::keyboard::KeyState::Press);
        });
        emulate(connection, devices, "absolute pointer", |pointer| {
            pointer
                .interface::<ei::PointerAbsolute>()
                .unwrap()
                .motion_absolute(110.0, 120.0);
        });
        emulate(connection, devices, "pointer", |pointer| {
            pointer
                .interface::<ei::Button>()
                .unwrap()
                .button(0x111, ei::button::ButtonState::Press);
            pointer
                .interface::<ei::Scroll>()
                .unwrap()
                .scroll_discrete(0, 120);
        });
        emulate(connection, devices, "touchscreen", |touch| {
            touch
                .interface::<ei::Touchscreen>()
                .unwrap()
                .down(1, 130.0, 120.0);
        });
    });
    let expected = [
        SeatInput::Key {
            keycode: 30,
            pressed: true,
        },
        SeatInput::PointerMotion {
            app_id: "1".into(),
            x: 10.0,
            y: 20.0,
            moved: true,
        },
        SeatInput::PointerButton {
            button: 0x111,
            pressed: true,
        },
        SeatInput::PointerAxis {
            dx: 0.0,
            dy: 15.0,
            v120_x: 0,
            v120_y: 120,
            source: domicile_protocol::PointerAxisSource::Wheel,
            stop_x: false,
            stop_y: false,
        },
        SeatInput::PointerMotion {
            app_id: "1".into(),
            x: 30.0,
            y: 20.0,
            moved: true,
        },
        SeatInput::PointerButton {
            button: 0x110,
            pressed: true,
        },
    ];
    served.until(|injected| injected.len() >= expected.len());
    assert_eq!(served.compositor.injected, expected);
}

#[test]
fn closing_the_session_disconnects_the_client_and_lets_go_of_its_keys() {
    let mut served = Served::new();
    let (socket, session) = served.eis.connect(EVERYTHING).unwrap();
    let seen = a_client(socket, 4, |connection, devices| {
        emulate(connection, devices, "keyboard", |keyboard| {
            keyboard
                .interface::<ei::Keyboard>()
                .unwrap()
                .key(30, ei::keyboard::KeyState::Press);
        });
    });
    served.until(|injected| !injected.is_empty());
    assert!(matches!(served.heard(&seen), Saw::Devices(_)));

    drop(session);
    assert_eq!(served.heard(&seen), Saw::Disconnected);
    assert_eq!(
        served.compositor.injected.last(),
        Some(&SeatInput::Key {
            keycode: 30,
            pressed: false
        })
    );
}

#[test]
fn input_sent_without_a_socket_takes_the_same_path_and_is_let_go_of() {
    // RemoteDesktop's `NotifyKeyboardKeysym` and the other legacy methods.
    let mut served = Served::new();
    let emulator = served.eis.emulate();

    emulator.keysym(KEYSYM_A, true);
    emulator.send(Emulated::Motion {
        dx: -240.0,
        dy: -100.0,
    });
    served.until(|injected| injected.len() >= 2);
    drop(emulator);
    served.until(|injected| injected.len() >= 4);

    assert_eq!(
        served.compositor.injected,
        [
            SeatInput::Key {
                keycode: 30,
                pressed: true,
            },
            // From the middle of the display, inside the window.
            SeatInput::PointerMotion {
                app_id: "1".into(),
                x: 300.0,
                y: 200.0,
                moved: true,
            },
            SeatInput::Key {
                keycode: 30,
                pressed: false,
            },
            SeatInput::PointerLeave,
        ]
    );
}

#[test]
fn a_typed_keysym_holds_the_modifiers_its_key_needs() {
    let mut served = Served::new();
    let emulator = served.eis.emulate();
    let key = |keycode, pressed| SeatInput::Key { keycode, pressed };

    emulator.typed_keysym(KEYSYM_CAPITAL_A, true);
    emulator.typed_keysym(KEYSYM_CAPITAL_A, false);
    // A Shift the client holds itself is its own to let go of.
    emulator.send(Emulated::Key {
        keycode: 42,
        pressed: true,
    });
    emulator.typed_keysym(KEYSYM_CAPITAL_A, true);
    emulator.typed_keysym(KEYSYM_CAPITAL_A, false);
    served.until(|injected| injected.len() >= 7);

    assert_eq!(
        served.compositor.injected,
        [
            key(42, true),
            key(30, true),
            key(30, false),
            key(42, false),
            key(42, true),
            key(30, true),
            key(30, false),
        ]
    );
}

/// A client whose own Shift comes up first lets go of `a`, having pressed `A`.
#[test]
fn a_typed_keysyms_modifiers_come_up_with_its_key_whatever_it_types_by_then() {
    let mut served = Served::new();
    let emulator = served.eis.emulate();
    let key = |keycode, pressed| SeatInput::Key { keycode, pressed };

    emulator.typed_keysym(KEYSYM_CAPITAL_A, true);
    emulator.typed_keysym(KEYSYM_A, false);
    emulator.typed_keysym(KEYSYM_A, true);
    served.until(|injected| injected.len() >= 5);

    assert_eq!(
        served.compositor.injected,
        [
            key(42, true),
            key(30, true),
            key(30, false),
            key(42, false),
            key(30, true),
        ]
    );
}

#[test]
fn where_the_engine_takes_input_a_clients_goes_to_it_and_is_let_go_of() {
    // A headless desk: the shell, over which the seat reaches nothing, must
    // see it.
    let mut served = Served::new();
    served.compositor.engine_takes_input = true;
    let (socket, session) = served.eis.connect(EVERYTHING).unwrap();
    let seen = a_client(socket, 4, |connection, devices| {
        emulate(connection, devices, "absolute pointer", |pointer| {
            pointer
                .interface::<ei::PointerAbsolute>()
                .unwrap()
                .motion_absolute(900.0, 120.0);
        });
        emulate(connection, devices, "pointer", |pointer| {
            pointer
                .interface::<ei::Button>()
                .unwrap()
                .button(0x110, ei::button::ButtonState::Press);
        });
        emulate(connection, devices, "keyboard", |keyboard| {
            keyboard
                .interface::<ei::Keyboard>()
                .unwrap()
                .key(125, ei::keyboard::KeyState::Press);
        });
    });
    served.until_the_engine(|injected| injected.len() >= 3);
    assert!(matches!(served.heard(&seen), Saw::Devices(_)));

    drop(session);
    assert_eq!(served.heard(&seen), Saw::Disconnected);
    served.until_the_engine(|injected| injected.len() >= 5);
    assert_eq!(
        served.compositor.engine_injected,
        [
            DeskInput::Pointer { x: 900.0, y: 120.0 },
            DeskInput::Button {
                code: 0x110,
                pressed: true
            },
            DeskInput::Key {
                code: 125,
                pressed: true
            },
            DeskInput::Key {
                code: 125,
                pressed: false
            },
            DeskInput::Button {
                code: 0x110,
                pressed: false
            },
        ]
    );
    assert_eq!(served.compositor.injected, [], "and none to the seat");
}

#[test]
fn where_the_engine_takes_input_input_sent_without_a_socket_goes_to_it_too() {
    let mut served = Served::new();
    served.compositor.engine_takes_input = true;
    let emulator = served.eis.emulate();

    emulator.keysym(KEYSYM_A, true);
    served.until_the_engine(|injected| !injected.is_empty());
    drop(emulator);
    served.until_the_engine(|injected| injected.len() >= 2);

    assert_eq!(
        served.compositor.engine_injected,
        [
            DeskInput::Key {
                code: 30,
                pressed: true
            },
            DeskInput::Key {
                code: 30,
                pressed: false
            },
        ]
    );
    assert_eq!(served.compositor.injected, []);
}

/// A pointer and keyboard capture with one barrier, 7, on the desk's display,
/// and what its client gets.
fn capturing(
    served: &mut Served,
    barrier: [i32; 4],
    heard: impl Fn(Captured) + Send + 'static,
) -> (Receiver<Got>, Capture) {
    let (socket, capture) = served
        .eis
        .capture(
            Capabilities {
                pointer: true,
                keyboard: true,
                ..Capabilities::default()
            },
            heard,
        )
        .unwrap();
    let got = a_receiver(socket);
    assert_eq!(served.heard(&got), Got::Devices(2));
    let (barriers, _) = placed(
        &[Zone {
            x: 0,
            y: 0,
            width: 1280,
            height: 800,
        }],
        &[(7, barrier)],
    );
    capture.barriers(barriers);
    capture.enable(true);
    (got, capture)
}

#[test]
fn a_capture_takes_the_input_that_crosses_a_barrier_until_released() {
    let mut served = Served::new();
    let (tell, told) = std::sync::mpsc::channel();
    let (got, capture) = capturing(&mut served, [1280, 0, 1280, 799], move |captured| {
        let _ = tell.send(captured);
    });

    // Window 2 reaches the right edge.
    let pointing = |x, y| SeatInput::PointerMotion {
        app_id: "2".into(),
        x,
        y,
        moved: true,
    };
    assert!(
        !served.diverted(pointing(100.0, 100.0)),
        "short of the barrier"
    );
    assert!(served.diverted(pointing(279.5, 100.0)));
    assert_eq!(
        told.try_recv(),
        Ok(Captured::Activated {
            activation_id: 1,
            cursor: Point::new(1279.5, 100.0),
            barrier_id: 7,
        })
    );
    assert!(served.diverted(pointing(270.5, 90.0)));
    assert!(served.diverted(SeatInput::Key {
        keycode: 30,
        pressed: true
    }));
    assert_eq!(served.heard(&got), Got::Emulating(1));
    assert_eq!(served.heard(&got), Got::Motion(-9.0, -10.0));
    assert_eq!(served.heard(&got), Got::Key(30, true));

    assert!(served.diverted(SeatInput::PointerAxis {
        dx: 0.0,
        dy: 2.5,
        v120_x: 0,
        v120_y: 0,
        source: domicile_protocol::PointerAxisSource::Finger,
        stop_x: true,
        stop_y: false,
    }));
    assert_eq!(served.heard(&got), Got::Scroll(0.0, 2.5));
    assert_eq!(served.heard(&got), Got::ScrollStop(true, false));

    capture.release();
    assert!(!served.diverted(SeatInput::Key {
        keycode: 30,
        pressed: false
    }));
    assert!(
        served.compositor.injected.is_empty(),
        "the seat got nothing"
    );
}

#[test]
fn what_was_held_when_a_capture_started_is_released_on_the_seat() {
    let mut served = Served::new();
    let (got, capture) = capturing(&mut served, [0, 0, 1279, 0], |_| {});
    let key = |keycode, pressed| SeatInput::Key { keycode, pressed };
    let button = |button, pressed| SeatInput::PointerButton { button, pressed };
    assert!(!served.diverted(key(42, true)));
    assert!(!served.diverted(button(0x110, true)));
    let crossing = SeatInput::PointerMotion {
        app_id: "2".into(),
        x: 100.0,
        y: 0.0,
        moved: true,
    };
    assert!(served.diverted(crossing.clone()));
    assert!(served.diverted(key(30, true)));
    assert!(served.diverted(button(0x111, true)));

    assert!(!served.diverted(key(42, false)));
    assert!(!served.diverted(button(0x110, false)));
    assert!(served.diverted(key(30, false)));
    assert!(served.diverted(button(0x111, false)));

    assert_eq!(served.heard(&got), Got::Emulating(1));
    assert_eq!(served.heard(&got), Got::Key(30, true));
    assert_eq!(served.heard(&got), Got::Button(0x111, true));
    assert_eq!(served.heard(&got), Got::Key(30, false));
    assert_eq!(served.heard(&got), Got::Button(0x111, false));

    // One whose release never comes is let go of for the client, once.
    assert!(served.diverted(button(0x111, true)));
    served.captures.let_go();
    assert!(!served.diverted(button(0x111, false)));
    assert_eq!(served.heard(&got), Got::Button(0x111, true));
    assert_eq!(served.heard(&got), Got::Button(0x111, false));

    // Nothing is sent to a client whose capture is over.
    assert!(served.diverted(key(30, true)));
    capture.release();
    assert!(!served.diverted(key(30, false)));
    served.captures.let_go();
    assert!(served.diverted(crossing));
    assert!(served.diverted(key(31, true)));
    assert_eq!(served.heard(&got), Got::Key(30, true));
    assert_eq!(served.heard(&got), Got::Key(31, true));
}

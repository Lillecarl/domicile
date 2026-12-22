//! `org.freedesktop.impl.portal.InputCapture`: an application takes the
//! desk's input once the pointer reaches a barrier it placed on a screen
//! edge, as a software KVM does.
//!
//! Zones are the displays. Barriers and capture run on the Wayland thread in
//! [`domicile_eis`], which sends the input to the application's receiving EIS
//! client. See `docs/PORTALS.md`.

#[cfg(test)]
mod fixture;

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use domicile_protocol::{CapturingKind, Devices, InputCaptureDialog, PortalAnswer, PortalKind};
use zbus::fdo;
use zbus::message::Header;
use zbus::object_server::ObjectServer;
use zbus::{OwnedObjectPath, OwnedVariant, Variant};

use domicile_eis::barriers::{placed, Barrier, Zone};
use domicile_eis::{self as eis, Capabilities, Captured, Eis};
use domicile_portal::queue::{ask, Listed, Queue};
use domicile_portal::{session, OBJECT_PATH};

/// The `org.freedesktop.impl.portal.InputCapture` version implemented.
const INTERFACE_VERSION: u32 = 1;

/// Capability bits, as the portal numbers them.
const KEYBOARD: u32 = 1;
const POINTER: u32 = 2;

/// What can be captured. The engine forwards no touch, so no touchscreen.
const SUPPORTED: u32 = KEYBOARD | POINTER;

/// The interface, for its signals.
const INPUT_CAPTURE: &str = "org.freedesktop.impl.portal.InputCapture";

/// What the backend asks the portal thread to do, through
/// [`InputCapture::heard`].
#[derive(Debug)]
pub enum Told {
    /// End the session at this handle, as when the shell stops it.
    End(OwnedObjectPath),
    /// The displays changed to zone set `set`.
    Rezoned { set: u32 },
    /// A session's capture says something.
    Captured {
        session: OwnedObjectPath,
        captured: Captured,
    },
}

/// The displays as zones, and the serial of that arrangement.
#[derive(Debug, Default)]
struct Zones {
    set: u32,
    zones: Vec<Zone>,
}

impl Zones {
    /// Take `zones`, and say whether they changed.
    fn replace(&mut self, zones: Vec<Zone>) -> bool {
        let changed = zones != self.zones;
        if changed {
            self.set += 1;
            self.zones = zones;
        }
        changed
    }
}

/// Every InputCapture session, by handle.
#[derive(Default)]
struct Inputs(Mutex<HashMap<OwnedObjectPath, Input>>);

/// One session, granted at `CreateSession`.
struct Input {
    devices: Devices,
    barriers: Vec<Barrier>,
    enabled: bool,
    /// The receiving EIS context, once `ConnectToEIS` opened it.
    capture: Option<eis::Capture>,
    _listed: Listed,
}

/// The `InputCapture` backend object. Cheap to clone: clones share the
/// sessions.
#[derive(Clone)]
pub struct InputCapture {
    queue: Arc<Queue>,
    /// Set once the Wayland loop serves EIS.
    eis: Arc<OnceLock<Eis>>,
    inputs: Arc<Inputs>,
    zones: Arc<Mutex<Zones>>,
    tell: Arc<dyn Fn(Told) + Send + Sync>,
}

impl InputCapture {
    /// Sessions asked through `queue`'s dialogs, capturing through `eis`
    /// once it is set, and telling the portal thread through `tell`.
    pub fn new(
        queue: Arc<Queue>,
        eis: Arc<OnceLock<Eis>>,
        tell: impl Fn(Told) + Send + Sync + 'static,
    ) -> InputCapture {
        InputCapture {
            queue,
            eis,
            inputs: Arc::default(),
            zones: Arc::default(),
            tell: Arc::new(tell),
        }
    }

    /// The displays are now `zones`.
    pub fn displays(&self, zones: Vec<Zone>) {
        let mut held = self.zones.lock().unwrap();
        if held.replace(zones) {
            (self.tell)(Told::Rezoned { set: held.set });
        }
    }

    /// Do what the backend asked, on the portal thread's `connection`.
    pub fn heard(&self, connection: &zbus::Connection, told: Told) -> zbus::Result<()> {
        match told {
            Told::End(handle) => zbus::block_on(session::end(connection.object_server(), &handle)),
            Told::Rezoned { set } => {
                for session in self.inputs.rezoned() {
                    zbus::block_on(connection.emit_signal(
                        None::<&str>,
                        OBJECT_PATH,
                        INPUT_CAPTURE,
                        "ZonesChanged",
                        &(&session, HashMap::from([("zone_set", Variant::from(set))])),
                    ))?;
                }
                Ok(())
            }
            Told::Captured {
                session,
                captured:
                    Captured::Activated {
                        activation_id,
                        cursor,
                        barrier_id,
                    },
            } => zbus::block_on(connection.emit_signal(
                None::<&str>,
                OBJECT_PATH,
                INPUT_CAPTURE,
                "Activated",
                &(
                    &session,
                    activated(activation_id, (cursor.x, cursor.y), barrier_id),
                ),
            )),
        }
    }

    /// The input server, or an error for the application before it is up.
    fn eis(&self) -> fdo::Result<&Eis> {
        self.eis
            .get()
            .ok_or_else(|| fdo::Error::Failed("the desktop takes no input yet".into()))
    }
}

#[zbus::interface(name = "org.freedesktop.impl.portal.InputCapture")]
impl InputCapture {
    /// Ask the user, and open the session with what can be captured of what
    /// it asked for.
    #[allow(clippy::too_many_arguments)] // The spec's own signature.
    async fn create_session(
        &self,
        #[zbus(object_server)] server: &ObjectServer,
        #[zbus(header)] header: Header<'_>,
        handle: OwnedObjectPath,
        session_handle: OwnedObjectPath,
        app_id: String,
        parent_window: String,
        options: HashMap<String, OwnedVariant>,
    ) -> fdo::Result<(u32, HashMap<String, OwnedVariant>)> {
        let asked = options
            .get("capabilities")
            .and_then(|value| u32::try_from(value).ok())
            .unwrap_or(SUPPORTED)
            & SUPPORTED;
        let devices = devices(asked);
        let kind = PortalKind::InputCapture(InputCaptureDialog { devices });
        match ask(
            &self.queue,
            server,
            &header,
            handle,
            app_id.clone(),
            &parent_window,
            kind,
        )
        .await
        {
            PortalAnswer::InputCapture => {
                self.open(server, &header, session_handle, app_id, devices)
                    .await?;
                Ok((
                    0,
                    HashMap::from([("capabilities".to_string(), OwnedVariant::from(asked))]),
                ))
            }
            PortalAnswer::Canceled => Ok((1, HashMap::new())),
            _ => Ok((2, HashMap::new())),
        }
    }

    /// The displays, as `(width, height, x, y)`.
    async fn get_zones(
        &self,
        _handle: OwnedObjectPath,
        session_handle: OwnedObjectPath,
        _app_id: String,
        _options: HashMap<String, OwnedVariant>,
    ) -> fdo::Result<(u32, HashMap<String, OwnedVariant>)> {
        self.inputs.with(&session_handle, |_| ())?;
        let zones = self.zones.lock().unwrap();
        let listed: Vec<(u32, u32, i32, i32)> = zones
            .zones
            .iter()
            .map(|zone| (zone.width, zone.height, zone.x, zone.y))
            .collect();
        Ok((
            0,
            HashMap::from([
                ("zones".to_string(), owned(Variant::from(listed))),
                ("zone_set".to_string(), OwnedVariant::from(zones.set)),
            ]),
        ))
    }

    /// Place barriers on the outer edges of `zone_set`. Those that are not
    /// on one, or all of them for a stale `zone_set`, fail.
    #[allow(clippy::too_many_arguments)] // The spec's own signature.
    async fn set_pointer_barriers(
        &self,
        _handle: OwnedObjectPath,
        session_handle: OwnedObjectPath,
        _app_id: String,
        _options: HashMap<String, OwnedVariant>,
        barriers: Vec<HashMap<String, OwnedVariant>>,
        zone_set: u32,
    ) -> fdo::Result<(u32, HashMap<String, OwnedVariant>)> {
        let asked: Vec<(u32, [i32; 4])> = barriers.iter().filter_map(barrier).collect();
        let (accepted, failed) = {
            let zones = self.zones.lock().unwrap();
            if zones.set == zone_set {
                placed(&zones.zones, &asked)
            } else {
                (Vec::new(), asked.iter().map(|(id, _)| *id).collect())
            }
        };
        self.inputs.with(&session_handle, |input| {
            if let Some(capture) = &input.capture {
                capture.barriers(accepted.clone());
            }
            input.barriers = accepted;
        })?;
        Ok((
            0,
            HashMap::from([("failed_barriers".to_string(), owned(Variant::from(failed)))]),
        ))
    }

    async fn enable(
        &self,
        session_handle: OwnedObjectPath,
        _app_id: String,
        _options: HashMap<String, OwnedVariant>,
    ) -> fdo::Result<()> {
        self.inputs.enable(&session_handle, true)
    }

    async fn disable(
        &self,
        session_handle: OwnedObjectPath,
        _app_id: String,
        _options: HashMap<String, OwnedVariant>,
    ) -> fdo::Result<()> {
        self.inputs.enable(&session_handle, false)
    }

    /// Give the input back. The pointer stays where it is: the compositor
    /// cannot move the engine's cursor.
    async fn release(
        &self,
        session_handle: OwnedObjectPath,
        _app_id: String,
        _options: HashMap<String, OwnedVariant>,
    ) -> fdo::Result<()> {
        self.inputs.with(&session_handle, |input| {
            if let Some(capture) = &input.capture {
                capture.release();
            }
        })
    }

    /// A receiving libei socket for the captured input.
    #[zbus(name = "ConnectToEIS")]
    async fn connect_to_eis(
        &self,
        session_handle: OwnedObjectPath,
        _app_id: String,
        _options: HashMap<String, OwnedVariant>,
    ) -> fdo::Result<zbus::OwnedFd> {
        let eis = self.eis()?;
        let told = Arc::clone(&self.tell);
        let session = session_handle.clone();
        self.inputs.with(&session_handle, |input| {
            let granted = Capabilities {
                pointer: input.devices.pointer,
                keyboard: input.devices.keyboard,
                ..Capabilities::default()
            };
            let (socket, capture) = eis
                .capture(granted, move |captured| {
                    told(Told::Captured {
                        session: session.clone(),
                        captured,
                    });
                })
                .map_err(|why| fdo::Error::Failed(format!("no EIS socket: {why}")))?;
            capture.barriers(input.barriers.clone());
            capture.enable(input.enabled);
            input.capture = Some(capture);
            Ok(socket.into())
        })?
    }

    #[zbus(property(emits_changed_signal = "const"))]
    fn supported_capabilities(&self) -> u32 {
        SUPPORTED
    }

    #[zbus(property(emits_changed_signal = "const"), name = "version")]
    fn version(&self) -> u32 {
        INTERFACE_VERSION
    }
}

impl InputCapture {
    /// Open a granted session: list it for the shell and export its object.
    async fn open(
        &self,
        server: &ObjectServer,
        header: &Header<'_>,
        session_handle: OwnedObjectPath,
        app_id: String,
        devices: Devices,
    ) -> fdo::Result<()> {
        let told = Arc::clone(&self.tell);
        let stopping = session_handle.clone();
        let id = self
            .queue
            .begin(app_id, CapturingKind::InputCapture { devices }, move || {
                told(Told::End(stopping));
            });
        self.inputs.0.lock().unwrap().insert(
            session_handle.clone(),
            Input {
                devices,
                barriers: Vec::new(),
                enabled: false,
                capture: None,
                _listed: Listed::new(id, &self.queue),
            },
        );
        let inputs = Arc::clone(&self.inputs);
        let closing = session_handle.clone();
        session::open(server, &self.queue, header, &session_handle, move || {
            inputs.0.lock().unwrap().remove(&closing);
        })
        .await?;
        Ok(())
    }
}

impl Inputs {
    fn with<T>(
        &self,
        handle: &OwnedObjectPath,
        act: impl FnOnce(&mut Input) -> T,
    ) -> fdo::Result<T> {
        self.0
            .lock()
            .unwrap()
            .get_mut(handle)
            .map(act)
            .ok_or_else(|| fdo::Error::InvalidArgs(format!("no session {handle}")))
    }

    fn enable(&self, handle: &OwnedObjectPath, enabled: bool) -> fdo::Result<()> {
        self.with(handle, |input| {
            input.enabled = enabled;
            if let Some(capture) = &input.capture {
                capture.enable(enabled);
            }
        })
    }

    /// The zones changed: every session's barriers are gone. Returns the
    /// sessions, to tell.
    fn rezoned(&self) -> Vec<OwnedObjectPath> {
        self.0
            .lock()
            .unwrap()
            .iter_mut()
            .map(|(handle, input)| {
                input.barriers.clear();
                if let Some(capture) = &input.capture {
                    capture.barriers(Vec::new());
                }
                handle.clone()
            })
            .collect()
    }
}

/// The `Activated` options for a capture.
fn activated(
    activation_id: u32,
    cursor: (f64, f64),
    barrier_id: u32,
) -> HashMap<String, OwnedVariant> {
    HashMap::from([
        (
            "activation_id".to_string(),
            OwnedVariant::from(activation_id),
        ),
        ("cursor_position".to_string(), owned(Variant::from(cursor))),
        ("barrier_id".to_string(), OwnedVariant::from(barrier_id)),
    ])
}

/// A barrier's id and position. One missing either is skipped: it has no id
/// to fail under.
fn barrier(barrier: &HashMap<String, OwnedVariant>) -> Option<(u32, [i32; 4])> {
    let id = u32::try_from(barrier.get("barrier_id")?).ok()?;
    let (x1, y1, x2, y2) =
        <(i32, i32, i32, i32)>::try_from(barrier.get("position")?.try_clone().ok()?).ok()?;
    Some((id, [x1, y1, x2, y2]))
}

fn devices(capabilities: u32) -> Devices {
    Devices {
        keyboard: capabilities & KEYBOARD != 0,
        pointer: capabilities & POINTER != 0,
        touchscreen: false,
    }
}

fn owned(value: Variant<'_>) -> OwnedVariant {
    OwnedVariant::try_from(value).expect("a value with no file descriptor is ownable")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::thread;
    use std::time::Duration;
    use zbus::export::ordered_stream::OrderedStreamExt;

    use zbus::MatchRule;
    use zbus::MessageStream;

    use crate::fixture::{call, next, options, path, reply, served, Results, Served, APP, SESSION};
    use domicile_eis::recorded::{a_receiver, Got};
    use domicile_eis::SeatInput;

    /// One 1280x800 display.
    const DISPLAY: Zone = Zone {
        x: 0,
        y: 0,
        width: 1280,
        height: 800,
    };

    /// A session that asked for everything, granted.
    fn granted(served: &Served) -> Results {
        served.input_capture.displays(vec![DISPLAY]);
        let client = served.client.clone();
        let creating = thread::spawn(move || {
            let created = zbus::block_on(client.call_method(
                None::<&str>,
                OBJECT_PATH,
                Some(INPUT_CAPTURE),
                "CreateSession",
                &(
                    path("/r/1"),
                    path(SESSION),
                    APP,
                    "",
                    options(vec![("capabilities", Variant::from(7u32))]),
                ),
            ))
            .expect("CreateSession answered");
            reply(created)
        });
        let (items, _) = next(served);
        assert_eq!(
            items[0].kind,
            PortalKind::InputCapture(InputCaptureDialog {
                devices: Devices {
                    keyboard: true,
                    pointer: true,
                    touchscreen: false,
                },
            })
        );
        served
            .input_capture
            .queue
            .answer(items[0].id, PortalAnswer::InputCapture);
        let (response, results) = creating.join().expect("CreateSession returned");
        assert_eq!(response, 0);
        results
    }

    fn barriers(served: &Served, zone_set: u32) -> Vec<u32> {
        let barrier = |id: u32, position: (i32, i32, i32, i32)| {
            HashMap::from([
                ("barrier_id".to_string(), OwnedVariant::from(id)),
                ("position".to_string(), owned(Variant::from(position))),
            ])
        };
        let set = call(
            &served.client,
            INPUT_CAPTURE,
            "SetPointerBarriers",
            &(
                path("/r/2"),
                path(SESSION),
                APP,
                Results::new(),
                vec![barrier(7, (1280, 0, 1280, 799)), barrier(8, (5, 5, 5, 9))],
                zone_set,
            ),
        )
        .expect("SetPointerBarriers answered");
        let (_, results) = reply(set);
        Vec::<u32>::try_from(results["failed_barriers"].try_clone().expect("no fds")).expect("ids")
    }

    #[test]
    fn a_granted_session_captures_what_the_seat_can_give_and_is_listed() {
        let served = served();

        let results = granted(&served);

        assert_eq!(results.get("capabilities"), Some(&OwnedVariant::from(3u32)));
        let capturing = loop {
            let (_, capturing) = next(&served);
            if !capturing.is_empty() {
                break capturing;
            }
        };
        assert_eq!(
            capturing[0].kind,
            CapturingKind::InputCapture {
                devices: devices(3)
            }
        );
    }

    #[test]
    fn barriers_go_on_the_outer_edges_of_the_current_zones() {
        let served = served();
        granted(&served);

        let zones = call(
            &served.client,
            INPUT_CAPTURE,
            "GetZones",
            &(path("/r/3"), path(SESSION), APP, Results::new()),
        )
        .expect("GetZones answered");
        let (_, zones) = reply(zones);
        assert_eq!(
            Vec::<(u32, u32, i32, i32)>::try_from(zones["zones"].try_clone().expect("no fds")),
            Ok(vec![(1280, 800, 0, 0)])
        );
        let zone_set = u32::try_from(&zones["zone_set"]).expect("a serial");

        assert_eq!(barriers(&served, zone_set), [8]);
        assert_eq!(barriers(&served, zone_set + 1), [7, 8], "a stale set fails");
    }

    #[test]
    fn reaching_a_barrier_activates_the_capture() {
        let served = served();
        granted(&served);
        let mut activations = zbus::block_on(MessageStream::for_match_rule(
            MatchRule::builder()
                .msg_type(zbus::message::Type::Signal)
                .interface(INPUT_CAPTURE)
                .member("Activated")
                .build()
                .expect("a match rule"),
            &served.client,
            None,
        ))
        .expect("listening");
        let socket = call(
            &served.client,
            INPUT_CAPTURE,
            "ConnectToEIS",
            &(path(SESSION), APP, Results::new()),
        )
        .expect("ConnectToEIS answered");
        let socket: zbus::OwnedFd = socket.body().deserialize().expect("a socket");
        let got = a_receiver(socket.into());
        assert_eq!(
            got.recv_timeout(Duration::from_secs(10)),
            Ok(Got::Devices(2))
        );
        assert_eq!(barriers(&served, 1), [8]);
        call(
            &served.client,
            INPUT_CAPTURE,
            "Enable",
            &(path(SESSION), APP, Results::new()),
        )
        .expect("Enable answered");

        // Window 2 of the fixture reaches the right edge.
        served
            .input
            .send(SeatInput::PointerMotion {
                app_id: "2".into(),
                x: 279.5,
                y: 100.0,
                moved: true,
            })
            .expect("the loop listens");

        let signal = std::iter::from_fn(|| zbus::block_on(activations.next()))
            .next()
            .expect("a signal")
            .expect("read");
        let (session, options): (OwnedObjectPath, Results) =
            signal.body().deserialize().expect("its arguments");
        assert_eq!(session.as_str(), SESSION);
        assert_eq!(options, activated(1, (1279.5, 100.0), 7));
        assert_eq!(
            got.recv_timeout(Duration::from_secs(10)),
            Ok(Got::Emulating(1))
        );
    }
}

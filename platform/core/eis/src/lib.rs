//! The EIS server: emulated input from libei clients.
//!
//! RemoteDesktop's and InputCapture's `ConnectToEIS` hand an app one end of a
//! socket. [`Eis::connect`] makes that socket for the input a session was
//! granted, and dropping the returned [`Session`] revokes it. RemoteDesktop's
//! legacy `Notify*` methods send through an [`Emulator`] instead, which takes
//! the same path. Design: `docs/PORTALS.md`.
//!
//! - [`devices`] decides which devices a client gets for its grant.
//! - [`desk`] maps the displays to regions and points to windows.
//! - [`translation`] turns events into the requests the engine's input
//!   becomes, which the lock refuses on a locked desk, or, on a headless
//!   desk, into the engine's own input.
//!
//! The server runs on the Wayland loop, reading each socket only when it is
//! readable, so a client never blocks the loop. [`Eis`] and [`Session`] can be
//! used from any thread, such as the D-Bus one.

pub mod barriers;
mod capture;
mod desk;
mod devices;
mod seat;
mod translation;

use std::cell::RefCell;
use std::collections::HashMap;
use std::io;
use std::os::fd::OwnedFd;
use std::os::unix::net::UnixStream;
use std::rc::Rc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use calloop::channel::{channel, Event as ChannelEvent, Sender};
use calloop::{LoopHandle, PostAction, RegistrationToken};
use reis::calloop::{EisRequestSource, EisRequestSourceEvent};
use reis::eis;
use reis::eis::connection::DisconnectReason;
use reis::eis::device::DeviceType;
use reis::request::{Bind, Connection, Device, EisRequest, Seat};
use tracing::{debug, error, warn};

use self::barriers::Barrier;
use self::capture::Capture as Capturing;
pub use self::capture::Captured;
use self::desk::Region;
pub use self::desk::{Desk, Display, Window};
pub use self::devices::Capabilities;
use self::devices::{devices, Kind};
pub use self::seat::{SeatInput, Seen};
pub use self::translation::Input;
pub use self::translation::{DeskInput, Emulated};

/// What the server needs from the compositor it runs in.
pub trait Compositor {
    /// The displays and windows now.
    fn desk(&self) -> Desk;

    /// Send a request down the path the engine's input takes.
    fn inject(&mut self, request: SeatInput);

    /// The evdev key that types `keysym` on the desk's keyboard, if any.
    fn keycode(&self, keysym: u32) -> Option<u32>;

    /// The evdev keys to hold so [`Compositor::keycode`]'s key types `keysym`,
    /// such as Shift for `A`, beside the keys in `held` and the locks that are
    /// on: none when it needs none, or nothing types it.
    fn modifiers(&self, keysym: u32, held: &[u32]) -> Vec<u32>;

    /// Whether emulated input goes to the engine, which hands it to the
    /// shell's window, instead of down the seat's path. Only a headless
    /// desk's does.
    fn engine_takes_input(&self) -> bool;

    /// Send an event to the engine.
    fn inject_into_the_engine(&mut self, input: DeskInput);
}

/// Send `emulated` where the compositor takes emulated input. One with a
/// number that is not finite is dropped: no pointer comes back from there.
fn send(input: &mut Input, emulated: Emulated, compositor: &mut impl Compositor) {
    if !emulated.is_finite() {
        warn!(
            ?emulated,
            "an application sent input that is not on any desk"
        );
        return;
    }
    let desk = compositor.desk();
    if compositor.engine_takes_input() {
        for event in input.for_the_engine(emulated, &desk) {
            compositor.inject_into_the_engine(event);
        }
    } else {
        for request in input.translate(emulated, &desk) {
            compositor.inject(request);
        }
    }
}

/// Release everything `input` holds, where it was sent.
fn let_go(input: &mut Input, compositor: &mut impl Compositor) {
    if compositor.engine_takes_input() {
        for event in input.let_go_of_the_engine() {
            compositor.inject_into_the_engine(event);
        }
    } else {
        for request in input.let_go() {
            compositor.inject(request);
        }
    }
}

/// Opens EIS contexts. Cheap to clone; usable from any thread.
#[derive(Clone)]
pub struct Eis {
    orders: Sender<Order>,
    next: Arc<AtomicU64>,
}

/// One open EIS context. Dropping it revokes the context: the client is
/// disconnected and everything it held is released.
pub struct Session {
    id: u64,
    orders: Sender<Order>,
}

/// One InputCapture context. Dropping it revokes it, as for [`Session`].
pub struct Capture {
    id: u64,
    orders: Sender<Order>,
}

/// The captures, for the Wayland thread to divert input to. See
/// [`Captures::divert`].
pub struct Captures(Rc<RefCell<HashMap<u64, Served>>>);

/// Input sent without a socket. Dropping it lets go of every key and button
/// it holds.
pub struct Emulator {
    id: u64,
    orders: Sender<Order>,
    /// See [`Eis::lend_the_pointer`].
    lent: bool,
}

/// What [`Eis`], [`Session`] and [`Emulator`] ask of the loop.
enum Order {
    Open {
        id: u64,
        socket: UnixStream,
        granted: Capabilities,
        /// Set for an InputCapture receiver.
        capture: Option<Box<dyn Fn(Captured) + Send>>,
    },
    Barriers {
        id: u64,
        barriers: Vec<Barrier>,
    },
    Enable {
        id: u64,
        enabled: bool,
    },
    Release {
        id: u64,
    },
    Revoke {
        id: u64,
    },
    Emulate {
        id: u64,
        emulated: Emulated,
        lent: bool,
    },
    Keysym {
        id: u64,
        keysym: u32,
        pressed: bool,
        /// Whether to hold the modifiers it needs as well.
        typed: bool,
    },
    /// See [`Eis::displays_changed`].
    Displays,
}

/// One client the server is serving.
struct Served {
    token: RegistrationToken,
    /// Set once the handshake is done.
    connection: Option<Connection>,
    devices: Devices,
    input: Input,
    /// Set for an InputCapture receiver, which sends no input.
    capture: Option<Capturing>,
}

/// Serve EIS on `handle`'s loop.
pub fn serve<D: Compositor + 'static>(
    handle: &LoopHandle<'static, D>,
) -> Result<(Eis, Captures), calloop::Error> {
    let (orders, heard) = channel();
    let served: Rc<RefCell<HashMap<u64, Served>>> = Rc::default();
    let captures = Captures(Rc::clone(&served));
    // Each emulator's input, created by its first event.
    let mut emulated: HashMap<u64, Input> = HashMap::new();
    // The keys each emulator's keysyms hold down, by keycode.
    let mut held: HashMap<(u64, u32), HeldKeysym> = HashMap::new();
    let loop_handle = handle.clone();
    handle
        .insert_source(heard, move |event, _, compositor| {
            if let ChannelEvent::Msg(order) = event {
                match order {
                    Order::Open {
                        id,
                        socket,
                        granted,
                        capture,
                    } => open(&loop_handle, &served, id, socket, granted, capture),
                    Order::Barriers { id, barriers } => {
                        capturing(&served, id, |capture, _| capture.barriers = barriers);
                    }
                    Order::Enable { id, enabled } => capturing(&served, id, |capture, devices| {
                        capture.enabled = enabled;
                        if !enabled {
                            capture.deactivate(devices);
                        }
                    }),
                    Order::Release { id } => {
                        capturing(&served, id, |capture, devices| capture.deactivate(devices));
                    }
                    Order::Revoke { id } => {
                        held.retain(|(emulator, _), _| *emulator != id);
                        if let Some(mut input) = emulated.remove(&id) {
                            let_go(&mut input, compositor);
                        }
                        revoke(&loop_handle, &served, id, compositor);
                    }
                    Order::Displays => {
                        for this in served.borrow_mut().values_mut() {
                            this.displays_changed(compositor);
                        }
                    }
                    Order::Emulate {
                        id,
                        emulated: event,
                        lent,
                    } => send(
                        emulated.entry(id).or_insert_with(|| {
                            if lent {
                                Input::lent()
                            } else {
                                Input::default()
                            }
                        }),
                        event,
                        compositor,
                    ),
                    Order::Keysym {
                        id,
                        keysym,
                        pressed,
                        typed,
                    } => {
                        let types = compositor.keycode(keysym);
                        let input = emulated.entry(id).or_default();
                        if pressed {
                            match types {
                                Some(keycode) => {
                                    let modifiers: Vec<u32> = if typed {
                                        let needed =
                                            compositor.modifiers(keysym, &input.held_keys());
                                        needed
                                            .into_iter()
                                            .filter(|key| !input.holds(*key))
                                            .collect()
                                    } else {
                                        Vec::new()
                                    };
                                    for &keycode in modifiers.iter().chain([&keycode]) {
                                        send(input, Emulated::Key { keycode, pressed }, compositor);
                                    }
                                    let key = held.entry((id, keycode)).or_default();
                                    key.keysym = keysym;
                                    key.modifiers.extend(modifiers);
                                }
                                None => {
                                    debug!(
                                        keysym,
                                        "no key on this keyboard types an emulated keysym"
                                    );
                                }
                            }
                        } else {
                            // The key that went down for it: the keymap may
                            // have changed since. A client that pressed `A` and
                            // let go of its Shift releases `a`, the same key.
                            let went_down = held
                                .iter()
                                .find(|((emulator, _), key)| {
                                    *emulator == id && key.keysym == keysym
                                })
                                .map(|((_, keycode), _)| *keycode);
                            if let Some(keycode) = went_down.or(types) {
                                let key = held.remove(&(id, keycode)).unwrap_or_default();
                                for &keycode in
                                    [&keycode].into_iter().chain(key.modifiers.iter().rev())
                                {
                                    send(input, Emulated::Key { keycode, pressed }, compositor);
                                }
                            }
                        }
                    }
                }
            }
        })
        .map_err(|inserting| inserting.error)?;
    Ok((
        Eis {
            orders,
            next: Arc::new(AtomicU64::new(0)),
        },
        captures,
    ))
}

/// A key an emulator's keysym holds down.
#[derive(Default)]
struct HeldKeysym {
    /// The last keysym that pressed it.
    keysym: u32,
    /// The modifiers held down with it, to type that keysym.
    modifiers: Vec<u32>,
}

/// Run `change` on capture `id`'s state, if it is still open.
fn capturing(
    served: &Rc<RefCell<HashMap<u64, Served>>>,
    id: u64,
    change: impl FnOnce(&mut Capturing, &[(Kind, Device)]),
) {
    if let Some(this) = served.borrow_mut().get_mut(&id) {
        if let Some(capture) = &mut this.capture {
            change(capture, &this.devices.held);
            if let Some(connection) = &this.connection {
                let _ = connection.flush();
            }
        }
    }
}

impl Captures {
    /// Whether an InputCapture session takes `seen` from the seat, and sends
    /// it to its client instead. Called on the Wayland thread for input the
    /// lock let through.
    pub fn divert(&self, seen: Seen, desk: &Desk) -> bool {
        // Borrowed already while an EIS client's input is being injected.
        // Emulated input is never captured.
        match self.0.try_borrow_mut() {
            Ok(mut served) => {
                served
                    .values_mut()
                    .any(|this| match (&mut this.capture, &this.connection) {
                        (Some(capture), Some(connection)) => {
                            capture.divert(seen, desk, &this.devices.held, connection)
                        }
                        _ => false,
                    })
            }
            Err(_) => false,
        }
    }

    /// Let go of every key and button the clients were sent a press of. For
    /// when the releases will not come: the desk locks, or the page that saw
    /// the presses is gone. Never called while an EIS client's input is being
    /// injected.
    pub fn let_go(&self) {
        for this in self.0.borrow_mut().values_mut() {
            if let (Some(capture), Some(connection)) = (&mut this.capture, &this.connection) {
                capture.let_go(&this.devices.held, connection);
            }
        }
    }
}

impl Eis {
    /// Open a context for `granted` input.
    ///
    /// Returns the client's end of the socket, which `ConnectToEIS` hands out,
    /// and the session that keeps it open.
    pub fn connect(&self, granted: Capabilities) -> io::Result<(OwnedFd, Session)> {
        let (ours, theirs) = UnixStream::pair()?;
        // Here rather than on the loop, so a failure reaches the caller.
        ours.set_nonblocking(true)?;
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        self.orders
            .send(Order::Open {
                id,
                socket: ours,
                granted,
                capture: None,
            })
            .map_err(|_| io::Error::other("the compositor's loop has stopped"))?;
        Ok((
            theirs.into(),
            Session {
                id,
                orders: self.orders.clone(),
            },
        ))
    }

    /// Open a receiving context that gets the desk's `granted` input once a
    /// barrier is reached. `heard` hears each activation.
    pub fn capture(
        &self,
        granted: Capabilities,
        heard: impl Fn(Captured) + Send + 'static,
    ) -> io::Result<(OwnedFd, Capture)> {
        let (ours, theirs) = UnixStream::pair()?;
        ours.set_nonblocking(true)?;
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        self.orders
            .send(Order::Open {
                id,
                socket: ours,
                granted,
                capture: Some(Box::new(heard)),
            })
            .map_err(|_| io::Error::other("the compositor's loop has stopped"))?;
        Ok((
            theirs.into(),
            Capture {
                id,
                orders: self.orders.clone(),
            },
        ))
    }
}

impl Eis {
    /// The displays may have changed. Regions are fixed for a device's life,
    /// so a client whose regions are stale gets new devices.
    pub fn displays_changed(&self) {
        // Fails only once the loop has stopped, and every client with it.
        let _ = self.orders.send(Order::Displays);
    }
}

impl Capture {
    /// Where the pointer starts a capture. Replaces any earlier barriers.
    pub fn barriers(&self, barriers: Vec<Barrier>) {
        self.order(Order::Barriers {
            id: self.id,
            barriers,
        });
    }

    /// Whether reaching a barrier starts a capture. Disabling ends one.
    pub fn enable(&self, enabled: bool) {
        self.order(Order::Enable {
            id: self.id,
            enabled,
        });
    }

    /// End the active capture: input goes back to the seat.
    pub fn release(&self) {
        self.order(Order::Release { id: self.id });
    }

    fn order(&self, order: Order) {
        // Fails only once the loop has stopped, and the capture with it.
        let _ = self.orders.send(order);
    }
}

impl Drop for Capture {
    fn drop(&mut self) {
        self.order(Order::Revoke { id: self.id });
    }
}

impl Eis {
    /// Open an emulator, for input that arrives without a socket.
    pub fn emulate(&self) -> Emulator {
        Emulator {
            id: self.next.fetch_add(1, Ordering::Relaxed),
            orders: self.orders.clone(),
            lent: false,
        }
    }

    /// Open an emulator for the user's own pointer, lent to the shell as a
    /// touchpad it draws: where the engine takes input, its relative motion
    /// moves the engine's cursor from wherever it is, as one more mouse's
    /// does, instead of from a point of the emulator's own.
    pub fn lend_the_pointer(&self) -> Emulator {
        Emulator {
            id: self.next.fetch_add(1, Ordering::Relaxed),
            orders: self.orders.clone(),
            lent: true,
        }
    }
}

impl Emulator {
    /// Send one event. The caller checks it against the grant.
    pub fn send(&self, emulated: Emulated) {
        self.order(Order::Emulate {
            id: self.id,
            emulated,
            lent: self.lent,
        });
    }

    /// Press or release the key that types `keysym`. Dropped if no key does.
    pub fn keysym(&self, keysym: u32, pressed: bool) {
        self.order(Order::Keysym {
            id: self.id,
            keysym,
            pressed,
            typed: false,
        });
    }

    /// As [`Emulator::keysym`], but holds the Shift or AltGr the key needs to
    /// type `keysym` while it is down, so `A` is not `a`.
    pub fn typed_keysym(&self, keysym: u32, pressed: bool) {
        self.order(Order::Keysym {
            id: self.id,
            keysym,
            pressed,
            typed: true,
        });
    }

    fn order(&self, order: Order) {
        // Fails only once the loop has stopped, and the input with it.
        let _ = self.orders.send(order);
    }
}

impl Drop for Emulator {
    fn drop(&mut self) {
        self.order(Order::Revoke { id: self.id });
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        // Fails only once the loop has stopped, which took every client with
        // it, so there is nothing left to revoke.
        let _ = self.orders.send(Order::Revoke { id: self.id });
    }
}

fn open<D: Compositor + 'static>(
    handle: &LoopHandle<'static, D>,
    served: &Rc<RefCell<HashMap<u64, Served>>>,
    id: u64,
    socket: UnixStream,
    granted: Capabilities,
    capture: Option<Box<dyn Fn(Captured) + Send>>,
) {
    let context = eis::Context::new(socket)
        .expect("a socket already made non-blocking can be made non-blocking again");
    let serving = served.clone();
    let inserted = handle.insert_source(
        EisRequestSource::new(context, 1),
        move |event, connection, compositor| {
            let mut served = serving.borrow_mut();
            let this = served
                .get_mut(&id)
                .expect("a revoked client's source is removed with it");
            let action = match event {
                Ok(EisRequestSourceEvent::Connected) => {
                    // The connection keeps the seat, and `Bind` hands it back.
                    let _seat =
                        connection.add_seat(Some("domicile"), this.devices.granted.offered());
                    this.connection = Some(connection.clone());
                    PostAction::Continue
                }
                Ok(EisRequestSourceEvent::Request(request)) => this.heard(request, compositor),
                Err(err) => {
                    warn!(%err, "an EIS client broke the protocol, so it was disconnected");
                    PostAction::Remove
                }
            };
            if action == PostAction::Remove {
                let_go(&mut this.input, compositor);
                served.remove(&id);
            }
            if let Err(err) = connection.flush() {
                // A client that stopped reading is disconnected when its
                // socket closes.
                debug!(%err, "could not write to an EIS client");
            }
            Ok(action)
        },
    );
    match inserted {
        Ok(token) => {
            served.borrow_mut().insert(
                id,
                Served {
                    token,
                    connection: None,
                    devices: Devices {
                        granted,
                        seat: None,
                        regions: Vec::new(),
                        held: Vec::new(),
                    },
                    input: Input::default(),
                    capture: capture.map(Capturing::new),
                },
            );
        }
        // The socket is dropped with the error, so the client sees it close.
        Err(inserting) => error!(err = %inserting.error, "could not serve an EIS client"),
    }
}

fn revoke<D: Compositor>(
    handle: &LoopHandle<'static, D>,
    served: &Rc<RefCell<HashMap<u64, Served>>>,
    id: u64,
    compositor: &mut D,
) {
    // Absent when the client disconnected first.
    let removed = served.borrow_mut().remove(&id);
    if let Some(mut this) = removed {
        if let Some(connection) = &this.connection {
            connection.disconnected(DisconnectReason::Disconnected, Some("the session closed"));
            if let Err(err) = connection.flush() {
                debug!(%err, "could not tell an EIS client its session closed");
            }
        }
        let_go(&mut this.input, compositor);
        handle.remove(this.token);
    }
}

impl Served {
    /// Give the client new devices for those whose regions are stale, and let
    /// go of what it held through them.
    fn displays_changed(&mut self, compositor: &mut impl Compositor) {
        let regions = compositor.desk().regions();
        if self.devices.regions != regions && self.devices.have_regions() {
            let_go(&mut self.input, compositor);
            self.devices.replace(regions);
            if let Some(connection) = &self.connection {
                if let Err(err) = connection.flush() {
                    debug!(%err, "could not give an EIS client new regions");
                }
            }
        }
    }

    fn heard(&mut self, request: EisRequest, compositor: &mut impl Compositor) -> PostAction {
        match request {
            EisRequest::Disconnect => PostAction::Remove,
            EisRequest::Bind(bind) => {
                self.devices.bind(bind, &compositor.desk());
                PostAction::Continue
            }
            // A receiver sends no input.
            _ if self.capture.is_some() => PostAction::Continue,
            other => {
                if let Some(emulated) = emulated(&other) {
                    send(&mut self.input, emulated, compositor);
                }
                PostAction::Continue
            }
        }
    }
}

/// What a client was granted, and the devices it holds of it.
struct Devices {
    granted: Capabilities,
    /// The seat the client bound them on.
    seat: Option<Seat>,
    /// The displays the devices in `held` that have regions were given.
    regions: Vec<Region>,
    /// A device for each granted kind the client bound.
    held: Vec<(Kind, Device)>,
}

impl Devices {
    /// Give the client a device for each granted kind it bound, and take back
    /// the ones it no longer binds.
    fn bind(&mut self, bind: Bind, desk: &Desk) {
        let wanted = devices(self.granted, bind.capabilities);
        self.held.retain(|(kind, device)| {
            let keep = wanted.contains(kind);
            if !keep {
                device.remove();
            }
            keep
        });
        // While it holds some with regions, a change since is
        // `Order::Displays`'s, which replaces them all.
        if !self.have_regions() {
            self.regions = desk.regions();
        }
        for kind in wanted {
            if !self.held.iter().any(|(had, _)| *had == kind) {
                let device = device(&bind.seat, kind, &self.regions);
                self.held.push((kind, device));
            }
        }
        self.seat = Some(bind.seat);
    }

    /// Whether any device carries the displays' regions.
    fn have_regions(&self) -> bool {
        self.held.iter().any(|(kind, _)| kind.has_regions())
    }

    /// Replace each device that carries regions with one that carries
    /// `regions`.
    fn replace(&mut self, regions: Vec<Region>) {
        self.regions = regions;
        let seat = self
            .seat
            .as_ref()
            .expect("a client with devices bound a seat");
        for (kind, held) in &mut self.held {
            if kind.has_regions() {
                held.remove();
                *held = device(seat, *kind, &self.regions);
            }
        }
    }
}

/// A device of `kind` on `seat`, ready to use, reaching `regions` if it
/// addresses points on the displays.
fn device(seat: &Seat, kind: Kind, regions: &[Region]) -> Device {
    let device = seat.add_device(
        Some(kind.name()),
        DeviceType::Virtual,
        kind.capabilities(),
        |device| {
            for region in regions.iter().filter(|_| kind.has_regions()) {
                device.device().region(
                    region.offset.0,
                    region.offset.1,
                    region.size.0,
                    region.size.1,
                    region.scale,
                );
            }
        },
    );
    device.resumed();
    device
}

/// The input in a request, if it is input.
fn emulated(request: &EisRequest) -> Option<Emulated> {
    match request {
        EisRequest::PointerMotion(motion) => Some(Emulated::Motion {
            dx: f64::from(motion.dx),
            dy: f64::from(motion.dy),
        }),
        EisRequest::PointerMotionAbsolute(motion) => Some(Emulated::MotionAbsolute {
            x: f64::from(motion.dx_absolute),
            y: f64::from(motion.dy_absolute),
        }),
        EisRequest::Button(button) => Some(Emulated::Button {
            button: button.button,
            pressed: button.state == eis::button::ButtonState::Press,
        }),
        EisRequest::ScrollDelta(scroll) => Some(Emulated::Scroll {
            dx: f64::from(scroll.dx),
            dy: f64::from(scroll.dy),
        }),
        EisRequest::ScrollDiscrete(scroll) => Some(Emulated::ScrollDiscrete {
            v120_x: scroll.discrete_dx,
            v120_y: scroll.discrete_dy,
        }),
        EisRequest::KeyboardKey(key) => Some(Emulated::Key {
            keycode: key.key,
            pressed: key.state == eis::keyboard::KeyState::Press,
        }),
        EisRequest::TouchDown(touch) => Some(Emulated::TouchDown {
            id: touch.touch_id,
            x: f64::from(touch.x),
            y: f64::from(touch.y),
        }),
        EisRequest::TouchMotion(touch) => Some(Emulated::TouchMotion {
            id: touch.touch_id,
            x: f64::from(touch.x),
            y: f64::from(touch.y),
        }),
        EisRequest::TouchUp(touch) => Some(Emulated::TouchUp { id: touch.touch_id }),
        EisRequest::TouchCancel(touch) => Some(Emulated::TouchUp { id: touch.touch_id }),
        // Framing and emulation bounds carry no input. The seat has no scroll
        // stop, and no text device is offered.
        EisRequest::Disconnect
        | EisRequest::Bind(_)
        | EisRequest::DeviceClosed(_)
        | EisRequest::RequestDevice(_)
        | EisRequest::Frame(_)
        | EisRequest::Ready(_)
        | EisRequest::DeviceStartEmulating(_)
        | EisRequest::DeviceStopEmulating(_)
        | EisRequest::ScrollStop(_)
        | EisRequest::ScrollCancel(_)
        | EisRequest::TextKeysym(_)
        | EisRequest::TextUtf8(_) => None,
    }
}

#[cfg(any(test, feature = "testing"))]
pub mod recorded;
#[cfg(test)]
mod with_a_client;

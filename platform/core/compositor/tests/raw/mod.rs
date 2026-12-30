//! A Wayland client a test drives one request at a time, for requests and
//! orders of them the test client never sends.

// Each test binary compiles its own copy of this module and uses only part of
// it, so the rest is dead code in that binary.
#![allow(dead_code)]

use std::fs::File;
use std::os::fd::{AsFd as _, FromRawFd as _, OwnedFd};
use std::os::unix::net::UnixStream;
use std::time::{Duration, Instant};

use wayland_client::backend::protocol::{Argument, Message};
use wayland_client::protocol::{
    wl_buffer, wl_callback, wl_compositor,
    wl_data_device::{self, WlDataDevice},
    wl_data_device_manager::WlDataDeviceManager,
    wl_data_offer::WlDataOffer,
    wl_data_source::{self, WlDataSource},
    wl_output, wl_pointer, wl_registry, wl_seat, wl_shm, wl_shm_pool, wl_subcompositor,
    wl_subsurface, wl_surface, wl_touch,
};
use wayland_client::{
    event_created_child, Connection, Dispatch, DispatchError, EventQueue, Proxy, QueueHandle,
};
use wayland_protocols::ext::data_control::v1::client::{
    ext_data_control_device_v1::{self, ExtDataControlDeviceV1},
    ext_data_control_manager_v1::ExtDataControlManagerV1,
    ext_data_control_offer_v1::ExtDataControlOfferV1,
    ext_data_control_source_v1::{self, ExtDataControlSourceV1},
};
use wayland_protocols::wp::idle_inhibit::zv1::client::{
    zwp_idle_inhibit_manager_v1::ZwpIdleInhibitManagerV1, zwp_idle_inhibitor_v1::ZwpIdleInhibitorV1,
};
use wayland_protocols::wp::primary_selection::zv1::client::{
    zwp_primary_selection_device_manager_v1::ZwpPrimarySelectionDeviceManagerV1,
    zwp_primary_selection_device_v1::{self, ZwpPrimarySelectionDeviceV1},
    zwp_primary_selection_offer_v1::ZwpPrimarySelectionOfferV1,
    zwp_primary_selection_source_v1::{self, ZwpPrimarySelectionSourceV1},
};
use wayland_protocols::wp::text_input::zv3::client::{
    zwp_text_input_manager_v3::ZwpTextInputManagerV3,
    zwp_text_input_v3::{self, ZwpTextInputV3},
};
use wayland_protocols::xdg::shell::client::{
    xdg_popup, xdg_positioner, xdg_surface, xdg_toplevel, xdg_wm_base,
};
use wayland_protocols::xdg::xdg_output::zv1::client::{
    zxdg_output_manager_v1::ZxdgOutputManagerV1, zxdg_output_v1::ZxdgOutputV1,
};

use crate::running::Compositor;

/// How long to wait for the compositor to say something.
const PATIENCE: Duration = Duration::from_secs(10);

/// A connection to the apps' display.
pub struct Raw {
    connection: Connection,
    queue: EventQueue<Heard>,
    registry: wl_registry::WlRegistry,
    heard: Heard,
}

/// A window or popup, which has drawn nothing until its test draws it.
pub struct Shown {
    pub surface: wl_surface::WlSurface,
    pub xdg_surface: xdg_surface::XdgSurface,
}

/// The client's globals and what it was told.
#[derive(Default)]
struct Heard {
    compositor: Option<wl_compositor::WlCompositor>,
    subcompositor: Option<wl_subcompositor::WlSubcompositor>,
    shm: Option<wl_shm::WlShm>,
    seat: Option<wl_seat::WlSeat>,
    /// The pointer, and the serial of its last enter.
    pointer: Option<wl_pointer::WlPointer>,
    entered: Option<u32>,
    wm_base: Option<xdg_wm_base::XdgWmBase>,
    data_control: Option<ExtDataControlManagerV1>,
    data_devices: Option<WlDataDeviceManager>,
    primary_devices: Option<ZwpPrimarySelectionDeviceManagerV1>,
    text_inputs: Option<ZwpTextInputManagerV3>,
    idle_inhibit: Option<ZwpIdleInhibitManagerV1>,
    xdg_outputs: Option<ZxdgOutputManagerV1>,
    /// The name and version of each `wl_output`, which only a test binds.
    outputs: Vec<(u32, u32)>,
    /// Each event a test reads, in order.
    said: Vec<String>,
    /// The pipes to write this client's copy into.
    pastes: Vec<File>,
    /// Buffers' memory, kept until the client goes.
    drawn: Vec<OwnedFd>,
}

impl Raw {
    pub fn connected(compositor: &Compositor) -> Raw {
        let socket = UnixStream::connect(compositor.wayland_socket())
            .expect("the apps' display takes a connection");
        let connection = Connection::from_socket(socket).expect("a Wayland connection");
        let mut queue = connection.new_event_queue();
        let registry = connection.display().get_registry(&queue.handle(), ());
        let mut heard = Heard::default();
        queue.roundtrip(&mut heard).expect("globals listed");
        heard.pointer = heard
            .seat
            .as_ref()
            .map(|seat| seat.get_pointer(&queue.handle(), ()));
        Raw {
            connection,
            queue,
            registry,
            heard,
        }
    }

    /// Binds the displays the client was told of on connecting, whether or not
    /// they are still there.
    pub fn bind_the_first_displays(&self) -> Vec<wl_output::WlOutput> {
        self.heard
            .outputs
            .iter()
            .map(|(name, version)| {
                self.registry
                    .bind(*name, *version, &self.queue.handle(), ())
            })
            .collect()
    }

    /// Asks where `display` is on the desk.
    pub fn ask_where(&self, display: &wl_output::WlOutput) {
        self.heard
            .xdg_outputs
            .as_ref()
            .expect("zxdg_output_manager_v1")
            .get_xdg_output(display, &self.queue.handle(), ());
    }

    pub fn roundtrip(&mut self) {
        self.try_roundtrip().expect("the compositor answers");
    }

    /// A roundtrip that fails if the compositor disconnected this client.
    pub fn try_roundtrip(&mut self) -> Result<usize, DispatchError> {
        self.queue.roundtrip(&mut self.heard)
    }

    /// The code of the protocol error that disconnected this client.
    pub fn protocol_error(&self) -> Option<u32> {
        self.connection.protocol_error().map(|error| error.code)
    }

    /// Waits until the client has heard `line` `wanted` times.
    pub fn waits_for(&mut self, line: &str, wanted: usize) {
        self.waits_until(&format!("{line:?} {wanted} times"), |heard| {
            heard.said.iter().filter(|said| *said == line).count() >= wanted
        });
    }

    /// How many times the client has heard `line`.
    pub fn heard(&self, line: &str) -> usize {
        self.heard.said.iter().filter(|said| *said == line).count()
    }

    fn waits_until(&mut self, what: &str, done: impl Fn(&Heard) -> bool) {
        let until = Instant::now() + PATIENCE;
        while !done(&self.heard) {
            assert!(
                Instant::now() < until,
                "the client never heard {what}; it heard {:#?}",
                self.heard.said
            );
            self.roundtrip();
        }
    }

    /// Sends request `opcode` of `object` with `arguments` the bindings would
    /// not let through.
    pub fn send(&self, object: &impl Proxy, opcode: u16, arguments: &[u32]) {
        self.connection
            .backend()
            .send_request(
                Message {
                    sender_id: object.id(),
                    opcode,
                    args: arguments
                        .iter()
                        .map(|argument| Argument::Uint(*argument))
                        .collect(),
                },
                None,
                None,
            )
            .expect("the request is sent");
    }

    pub fn surface(&self) -> wl_surface::WlSurface {
        self.heard
            .compositor
            .as_ref()
            .expect("wl_compositor")
            .create_surface(&self.queue.handle(), ())
    }

    /// A window that has committed nothing.
    pub fn window(&self) -> Shown {
        let handle = self.queue.handle();
        let surface = self.surface();
        let xdg_surface = self.wm_base().get_xdg_surface(&surface, &handle, ());
        xdg_surface
            .get_toplevel(&handle, ())
            .set_title("raw".to_string());
        Shown {
            surface,
            xdg_surface,
        }
    }

    /// A window that has drawn at `size`.
    pub fn drawn_window(&mut self, size: (i32, i32)) -> Shown {
        let window = self.window();
        self.configured(&window);
        self.draw(&window.surface, size);
        window
    }

    /// A popup `size` big at the top left of `parent`, which has committed
    /// nothing.
    pub fn popup(&self, parent: &Shown, size: (i32, i32)) -> Shown {
        self.popup_over(parent, size).0
    }

    /// Reads `wl_touch`, so a finger is not made into a pointer.
    pub fn read_touch(&mut self) {
        let seat = self.heard.seat.as_ref().expect("wl_seat");
        seat.get_touch(&self.queue.handle(), ());
        self.roundtrip();
    }

    /// A menu over `parent`, which asks for the keyboard as it opens.
    pub fn menu(&self, parent: &Shown) -> Shown {
        let (shown, popup) = self.popup_over(parent, (10, 10));
        popup.grab(self.heard.seat.as_ref().expect("wl_seat"), 0);
        shown.surface.commit();
        self.flush();
        shown
    }

    fn popup_over(&self, parent: &Shown, size: (i32, i32)) -> (Shown, xdg_popup::XdgPopup) {
        let handle = self.queue.handle();
        let positioner = self.wm_base().create_positioner(&handle, ());
        positioner.set_size(size.0, size.1);
        positioner.set_anchor_rect(0, 0, 1, 1);
        positioner.set_anchor(xdg_positioner::Anchor::TopLeft);
        positioner.set_gravity(xdg_positioner::Gravity::BottomRight);
        let surface = self.surface();
        let xdg_surface = self.wm_base().get_xdg_surface(&surface, &handle, ());
        let popup = xdg_surface.get_popup(Some(&parent.xdg_surface), &positioner, &handle, ());
        let shown = Shown {
            surface,
            xdg_surface,
        };
        (shown, popup)
    }

    /// Commits `shown` with no buffer, and waits for the configure that
    /// answers.
    pub fn configured(&mut self, shown: &Shown) {
        let line = format!("{}.configure", shown.xdg_surface.id());
        let before = self.heard(&line);
        shown.surface.commit();
        self.waits_for(&line, before + 1);
    }

    /// Takes `shown`'s buffer away, which hides it.
    pub fn hide(&self, shown: &Shown) {
        shown.surface.attach(None, 0, 0);
        shown.surface.commit();
    }

    /// Holds the screens on while `shown` is on them.
    pub fn hold_the_screens_on(&self, shown: &Shown) {
        self.heard
            .idle_inhibit
            .as_ref()
            .expect("zwp_idle_inhibit_manager_v1")
            .create_inhibitor(&shown.surface, &self.queue.handle(), ());
    }

    /// A synchronized subsurface of `parent` at `at`.
    pub fn subsurface(
        &self,
        parent: &wl_surface::WlSurface,
        at: (i32, i32),
    ) -> wl_surface::WlSurface {
        let surface = self.surface();
        self.heard
            .subcompositor
            .as_ref()
            .expect("wl_subcompositor")
            .get_subsurface(&surface, parent, &self.queue.handle(), ())
            .set_position(at.0, at.1);
        surface
    }

    /// A cursor of the client's own, over the surface the pointer entered.
    pub fn cursor(&self) -> wl_surface::WlSurface {
        let surface = self.surface();
        self.heard.pointer.as_ref().expect("wl_pointer").set_cursor(
            self.heard.entered.expect("the pointer entered a surface"),
            Some(&surface),
            0,
            0,
        );
        surface
    }

    /// Commits a blank buffer of `size` to `surface`.
    pub fn draw(
        &mut self,
        surface: &wl_surface::WlSurface,
        size: (i32, i32),
    ) -> wl_buffer::WlBuffer {
        let (width, height) = size;
        let pool = self.pool(width * height * 4);
        let buffer = pool.create_buffer(
            0,
            width,
            height,
            width * 4,
            wl_shm::Format::Argb8888,
            &self.queue.handle(),
            (),
        );
        surface.attach(Some(&buffer), 0, 0);
        surface.damage_buffer(0, 0, width, height);
        surface.commit();
        buffer
    }

    /// Asks for `surface`'s next frame, which its next commit carries.
    pub fn ask_for_a_frame(&self, surface: &wl_surface::WlSurface) {
        surface.frame(&self.queue.handle(), ());
    }

    /// Sends everything asked for so far.
    pub fn flush(&self) {
        self.connection.flush().expect("the requests are sent");
    }

    /// A pool of `length` bytes.
    pub fn pool(&mut self, length: i32) -> wl_shm_pool::WlShmPool {
        // SAFETY: a fresh memfd, owned here.
        let fd = unsafe { libc::memfd_create(c"raw".as_ptr(), libc::MFD_CLOEXEC) };
        assert!(fd >= 0, "a memfd");
        // SAFETY: `fd` is open and owned by nothing else.
        let memory = unsafe { OwnedFd::from_raw_fd(fd) };
        File::from(memory.try_clone().expect("a duplicate"))
            .set_len(u64::try_from(length).expect("a positive length"))
            .expect("sized");
        let pool = self.heard.shm.as_ref().expect("wl_shm").create_pool(
            memory.as_fd(),
            length,
            &self.queue.handle(),
            (),
        );
        self.heard.drawn.push(memory);
        pool
    }

    /// Offers `mime` as the clipboard, with no window focused.
    pub fn copy(&self, mimes: &[&str]) {
        let handle = self.queue.handle();
        let manager = self
            .heard
            .data_control
            .as_ref()
            .expect("ext_data_control_manager_v1");
        let source = manager.create_data_source(&handle, ());
        for mime in mimes {
            source.offer((*mime).to_string());
        }
        manager
            .get_data_device(self.heard.seat.as_ref().expect("wl_seat"), &handle, ())
            .set_selection(Some(&source));
    }

    /// Offers `mimes` as the clipboard, as a window's app does: refused
    /// without the keyboard.
    pub fn copy_from_its_window(&self, mimes: &[&str]) -> WlDataSource {
        let source = self
            .data_devices()
            .create_data_source(&self.queue.handle(), ());
        for mime in mimes {
            source.offer((*mime).to_string());
        }
        self.data_device().set_selection(Some(&source), 0);
        source
    }

    pub fn data_device(&self) -> WlDataDevice {
        self.data_devices().get_data_device(
            self.heard.seat.as_ref().expect("wl_seat"),
            &self.queue.handle(),
            (),
        )
    }

    fn data_devices(&self) -> &WlDataDeviceManager {
        self.heard
            .data_devices
            .as_ref()
            .expect("wl_data_device_manager")
    }

    /// Offers `mimes` as the middle-click selection: refused without the
    /// keyboard.
    pub fn select_in_its_window(&self, mimes: &[&str]) {
        let source = self
            .primary_devices()
            .create_source(&self.queue.handle(), ());
        for mime in mimes {
            source.offer((*mime).to_string());
        }
        self.primary_device().set_selection(Some(&source), 0);
    }

    pub fn primary_device(&self) -> ZwpPrimarySelectionDeviceV1 {
        self.primary_devices().get_device(
            self.heard.seat.as_ref().expect("wl_seat"),
            &self.queue.handle(),
            (),
        )
    }

    fn primary_devices(&self) -> &ZwpPrimarySelectionDeviceManagerV1 {
        self.heard
            .primary_devices
            .as_ref()
            .expect("zwp_primary_selection_device_manager_v1")
    }

    /// Empties the clipboard, with no window focused.
    pub fn clear_the_clipboard(&self) {
        let handle = self.queue.handle();
        self.heard
            .data_control
            .as_ref()
            .expect("ext_data_control_manager_v1")
            .get_data_device(self.heard.seat.as_ref().expect("wl_seat"), &handle, ())
            .set_selection(None);
    }

    /// The pipe the compositor asked for this client's copy in, once it asks.
    pub fn paste(&mut self) -> File {
        self.waits_until("a request for its copy", |heard| !heard.pastes.is_empty());
        self.heard.pastes.remove(0)
    }

    pub fn text_input(&self) -> ZwpTextInputV3 {
        self.heard
            .text_inputs
            .as_ref()
            .expect("zwp_text_input_manager_v3")
            .get_text_input(
                self.heard.seat.as_ref().expect("wl_seat"),
                &self.queue.handle(),
                (),
            )
    }

    fn wm_base(&self) -> &xdg_wm_base::XdgWmBase {
        self.heard.wm_base.as_ref().expect("xdg_wm_base")
    }
}

impl Dispatch<wl_registry::WlRegistry, ()> for Heard {
    fn event(
        heard: &mut Self,
        registry: &wl_registry::WlRegistry,
        event: wl_registry::Event,
        _: &(),
        _: &Connection,
        handle: &QueueHandle<Self>,
    ) {
        if let wl_registry::Event::Global {
            name,
            interface,
            version,
        } = event
        {
            match interface.as_str() {
                "wl_compositor" => heard.compositor = Some(registry.bind(name, 4, handle, ())),
                "wl_subcompositor" => {
                    heard.subcompositor = Some(registry.bind(name, 1, handle, ()));
                }
                "wl_shm" => heard.shm = Some(registry.bind(name, 1, handle, ())),
                "wl_output" => heard.outputs.push((name, version)),
                "wl_seat" => heard.seat = Some(registry.bind(name, 5, handle, ())),
                "xdg_wm_base" => heard.wm_base = Some(registry.bind(name, 3, handle, ())),
                "ext_data_control_manager_v1" => {
                    heard.data_control = Some(registry.bind(name, 1, handle, ()));
                }
                "wl_data_device_manager" => {
                    heard.data_devices = Some(registry.bind(name, 3, handle, ()));
                }
                "zwp_primary_selection_device_manager_v1" => {
                    heard.primary_devices = Some(registry.bind(name, 1, handle, ()));
                }
                "zwp_text_input_manager_v3" => {
                    heard.text_inputs = Some(registry.bind(name, 1, handle, ()));
                }
                "zwp_idle_inhibit_manager_v1" => {
                    heard.idle_inhibit = Some(registry.bind(name, 1, handle, ()));
                }
                "zxdg_output_manager_v1" => {
                    heard.xdg_outputs = Some(registry.bind(name, 3, handle, ()));
                }
                _ => {}
            }
        }
    }
}

impl Dispatch<xdg_wm_base::XdgWmBase, ()> for Heard {
    fn event(
        _: &mut Self,
        wm_base: &xdg_wm_base::XdgWmBase,
        event: xdg_wm_base::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        if let xdg_wm_base::Event::Ping { serial } = event {
            wm_base.pong(serial);
        }
    }
}

impl Dispatch<xdg_surface::XdgSurface, ()> for Heard {
    fn event(
        heard: &mut Self,
        xdg_surface: &xdg_surface::XdgSurface,
        event: xdg_surface::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        if let xdg_surface::Event::Configure { serial } = event {
            xdg_surface.ack_configure(serial);
            heard.said.push(format!("{}.configure", xdg_surface.id()));
        }
    }
}

impl Dispatch<wl_surface::WlSurface, ()> for Heard {
    fn event(
        heard: &mut Self,
        _: &wl_surface::WlSurface,
        event: wl_surface::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        match event {
            wl_surface::Event::Enter { .. } => {
                heard.said.push("surface entered a display".to_string());
            }
            wl_surface::Event::Leave { .. } => {
                heard.said.push("surface left a display".to_string());
            }
            _ => {}
        }
    }
}

impl Dispatch<wl_buffer::WlBuffer, ()> for Heard {
    fn event(
        heard: &mut Self,
        _: &wl_buffer::WlBuffer,
        event: wl_buffer::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        if let wl_buffer::Event::Release = event {
            heard.said.push("buffer released".to_string());
        }
    }
}

impl Dispatch<wl_callback::WlCallback, ()> for Heard {
    fn event(
        heard: &mut Self,
        _: &wl_callback::WlCallback,
        event: wl_callback::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        if let wl_callback::Event::Done { .. } = event {
            heard.said.push("frame done".to_string());
        }
    }
}

impl Dispatch<wl_pointer::WlPointer, ()> for Heard {
    fn event(
        heard: &mut Self,
        _: &wl_pointer::WlPointer,
        event: wl_pointer::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        if let wl_pointer::Event::Enter {
            serial,
            surface,
            surface_x,
            surface_y,
        } = event
        {
            heard.entered = Some(serial);
            heard.said.push(format!(
                "pointer entered {} at {surface_x}, {surface_y}",
                surface.id()
            ));
        }
    }
}

impl Dispatch<wl_touch::WlTouch, ()> for Heard {
    fn event(
        heard: &mut Self,
        _: &wl_touch::WlTouch,
        event: wl_touch::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        if matches!(event, wl_touch::Event::Down { .. }) {
            heard.said.push("touch_down".to_string());
        }
    }
}

impl Dispatch<xdg_popup::XdgPopup, ()> for Heard {
    fn event(
        heard: &mut Self,
        _: &xdg_popup::XdgPopup,
        event: xdg_popup::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        if matches!(event, xdg_popup::Event::PopupDone) {
            heard.said.push("popup_done".to_string());
        }
    }
}

impl Dispatch<ZwpTextInputV3, ()> for Heard {
    fn event(
        heard: &mut Self,
        _: &ZwpTextInputV3,
        event: zwp_text_input_v3::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        if let zwp_text_input_v3::Event::Enter { .. } = event {
            heard.said.push("text input entered".to_string());
        }
    }
}

impl Dispatch<ExtDataControlSourceV1, ()> for Heard {
    fn event(
        heard: &mut Self,
        _: &ExtDataControlSourceV1,
        event: ext_data_control_source_v1::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        match event {
            ext_data_control_source_v1::Event::Send { fd, .. } => {
                heard.pastes.push(File::from(fd));
            }
            // The only other event says a newer copy replaced this one.
            _ => heard.said.push("copy replaced".to_string()),
        }
    }
}

impl Dispatch<WlDataSource, ()> for Heard {
    fn event(
        heard: &mut Self,
        _: &WlDataSource,
        event: wl_data_source::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        if let wl_data_source::Event::Send { fd, .. } = event {
            heard.pastes.push(File::from(fd));
        }
    }
}

impl Dispatch<WlDataDevice, ()> for Heard {
    fn event(
        _: &mut Self,
        _: &WlDataDevice,
        _: wl_data_device::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
    }

    event_created_child!(Heard, WlDataDevice, [
        wl_data_device::EVT_DATA_OFFER_OPCODE => (WlDataOffer, ()),
    ]);
}

impl Dispatch<ZwpPrimarySelectionSourceV1, ()> for Heard {
    fn event(
        heard: &mut Self,
        _: &ZwpPrimarySelectionSourceV1,
        event: zwp_primary_selection_source_v1::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        if let zwp_primary_selection_source_v1::Event::Send { fd, .. } = event {
            heard.pastes.push(File::from(fd));
        }
    }
}

impl Dispatch<ZwpPrimarySelectionDeviceV1, ()> for Heard {
    fn event(
        _: &mut Self,
        _: &ZwpPrimarySelectionDeviceV1,
        _: zwp_primary_selection_device_v1::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
    }

    event_created_child!(Heard, ZwpPrimarySelectionDeviceV1, [
        zwp_primary_selection_device_v1::EVT_DATA_OFFER_OPCODE => (ZwpPrimarySelectionOfferV1, ()),
    ]);
}

impl Dispatch<ExtDataControlDeviceV1, ()> for Heard {
    fn event(
        _: &mut Self,
        _: &ExtDataControlDeviceV1,
        _: ext_data_control_device_v1::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
    }

    event_created_child!(Heard, ExtDataControlDeviceV1, [
        ext_data_control_device_v1::EVT_DATA_OFFER_OPCODE => (ExtDataControlOfferV1, ()),
    ]);
}

wayland_client::delegate_noop!(Heard: ignore wl_compositor::WlCompositor);
wayland_client::delegate_noop!(Heard: ignore wl_subcompositor::WlSubcompositor);
wayland_client::delegate_noop!(Heard: ignore wl_subsurface::WlSubsurface);
wayland_client::delegate_noop!(Heard: ignore wl_shm::WlShm);
wayland_client::delegate_noop!(Heard: ignore wl_shm_pool::WlShmPool);
wayland_client::delegate_noop!(Heard: ignore wl_seat::WlSeat);
wayland_client::delegate_noop!(Heard: ignore wl_output::WlOutput);
wayland_client::delegate_noop!(Heard: ignore xdg_positioner::XdgPositioner);
wayland_client::delegate_noop!(Heard: ignore xdg_toplevel::XdgToplevel);
wayland_client::delegate_noop!(Heard: ignore WlDataDeviceManager);
wayland_client::delegate_noop!(Heard: ignore WlDataOffer);
wayland_client::delegate_noop!(Heard: ignore ZwpPrimarySelectionDeviceManagerV1);
wayland_client::delegate_noop!(Heard: ignore ZwpPrimarySelectionOfferV1);
wayland_client::delegate_noop!(Heard: ignore ExtDataControlManagerV1);
wayland_client::delegate_noop!(Heard: ignore ExtDataControlOfferV1);
wayland_client::delegate_noop!(Heard: ignore ZwpTextInputManagerV3);
wayland_client::delegate_noop!(Heard: ignore ZwpIdleInhibitManagerV1);
wayland_client::delegate_noop!(Heard: ignore ZwpIdleInhibitorV1);
wayland_client::delegate_noop!(Heard: ignore ZxdgOutputManagerV1);
wayland_client::delegate_noop!(Heard: ignore ZxdgOutputV1);

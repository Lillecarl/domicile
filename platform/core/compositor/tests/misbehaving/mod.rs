//! A Wayland client that sends random requests, seeded so a run repeats.
//!
//! It reads each interface's requests from the tables `wayland-scanner`
//! generates, so it knows every request's arguments. Most of what it sends is
//! valid, since the compositor ends a client at its first protocol error; the
//! rest is odd values, dead objects and broken bytes.

// Each test file compiles its own copy and uses only some of it.
#![allow(dead_code)]

mod wire;

use std::os::fd::OwnedFd;
use std::path::Path;
use std::time::{Duration, Instant};

use wayland_client::backend::protocol::{AllowNull, ArgumentType, Interface, MessageDesc};
use wayland_client::Proxy;

pub use wire::Body;
pub use wire::Ended;
use wire::{Said, Wire};

/// The interface of every global the compositor offers.
fn interface_named(name: &str) -> Option<&'static Interface> {
    use wayland_client::protocol::*;
    use wayland_protocols::ext::{
        data_control::v1::client::*, foreign_toplevel_list::v1::client::*,
        image_capture_source::v1::client::*, image_copy_capture::v1::client::*,
    };
    use wayland_protocols::wp::{
        color_management::v1::client::*, content_type::v1::client::*, cursor_shape::v1::client::*,
        fractional_scale::v1::client::*, idle_inhibit::zv1::client::*,
        keyboard_shortcuts_inhibit::zv1::client::*, linux_dmabuf::zv1::client::*,
        pointer_constraints::zv1::client::*, pointer_gestures::zv1::client::*,
        presentation_time::client::*, primary_selection::zv1::client::*,
        relative_pointer::zv1::client::*, security_context::v1::client::*,
        single_pixel_buffer::v1::client::*, tablet::zv2::client::*, text_input::zv3::client::*,
        viewporter::client::*,
    };
    use wayland_protocols::xdg::{
        activation::v1::client::*, decoration::zv1::client::*, foreign::zv1::client::*,
        foreign::zv2::client::*, shell::client::*, system_bell::v1::client::*,
        xdg_output::zv1::client::*,
    };
    use wayland_protocols_misc::{
        server_decoration::client::*, zwp_input_method_v2::client::*,
        zwp_virtual_keyboard_v1::client::*,
    };
    use wayland_protocols_wlr::{
        data_control::v1::client::*, gamma_control::v1::client::*, screencopy::v1::client::*,
    };

    [
        wl_compositor::WlCompositor::interface(),
        wl_subcompositor::WlSubcompositor::interface(),
        wl_shm::WlShm::interface(),
        wl_seat::WlSeat::interface(),
        wl_output::WlOutput::interface(),
        wl_data_device_manager::WlDataDeviceManager::interface(),
        xdg_wm_base::XdgWmBase::interface(),
        ext_data_control_manager_v1::ExtDataControlManagerV1::interface(),
        ext_foreign_toplevel_list_v1::ExtForeignToplevelListV1::interface(),
        ext_output_image_capture_source_manager_v1::ExtOutputImageCaptureSourceManagerV1::interface(),
        ext_foreign_toplevel_image_capture_source_manager_v1::ExtForeignToplevelImageCaptureSourceManagerV1::interface(),
        ext_image_copy_capture_manager_v1::ExtImageCopyCaptureManagerV1::interface(),
        wp_color_manager_v1::WpColorManagerV1::interface(),
        wp_content_type_manager_v1::WpContentTypeManagerV1::interface(),
        wp_cursor_shape_manager_v1::WpCursorShapeManagerV1::interface(),
        wp_fractional_scale_manager_v1::WpFractionalScaleManagerV1::interface(),
        zwp_idle_inhibit_manager_v1::ZwpIdleInhibitManagerV1::interface(),
        zwp_keyboard_shortcuts_inhibit_manager_v1::ZwpKeyboardShortcutsInhibitManagerV1::interface(),
        zwp_linux_dmabuf_v1::ZwpLinuxDmabufV1::interface(),
        zwp_pointer_constraints_v1::ZwpPointerConstraintsV1::interface(),
        zwp_pointer_gestures_v1::ZwpPointerGesturesV1::interface(),
        wp_presentation::WpPresentation::interface(),
        zwp_primary_selection_device_manager_v1::ZwpPrimarySelectionDeviceManagerV1::interface(),
        zwp_relative_pointer_manager_v1::ZwpRelativePointerManagerV1::interface(),
        wp_security_context_manager_v1::WpSecurityContextManagerV1::interface(),
        wp_single_pixel_buffer_manager_v1::WpSinglePixelBufferManagerV1::interface(),
        zwp_tablet_manager_v2::ZwpTabletManagerV2::interface(),
        zwp_text_input_manager_v3::ZwpTextInputManagerV3::interface(),
        wp_viewporter::WpViewporter::interface(),
        xdg_activation_v1::XdgActivationV1::interface(),
        zxdg_decoration_manager_v1::ZxdgDecorationManagerV1::interface(),
        zxdg_exporter_v1::ZxdgExporterV1::interface(),
        zxdg_exporter_v2::ZxdgExporterV2::interface(),
        xdg_system_bell_v1::XdgSystemBellV1::interface(),
        zxdg_output_manager_v1::ZxdgOutputManagerV1::interface(),
        org_kde_kwin_server_decoration_manager::OrgKdeKwinServerDecorationManager::interface(),
        zwp_input_method_manager_v2::ZwpInputMethodManagerV2::interface(),
        zwp_virtual_keyboard_manager_v1::ZwpVirtualKeyboardManagerV1::interface(),
        zwlr_data_control_manager_v1::ZwlrDataControlManagerV1::interface(),
        zwlr_gamma_control_manager_v1::ZwlrGammaControlManagerV1::interface(),
        zwlr_screencopy_manager_v1::ZwlrScreencopyManagerV1::interface(),
        test_client::anchor_manager_interface(),
    ]
    .into_iter()
    .find(|interface| interface.name == name)
}

/// SplitMix64: small, and the same on every machine.
pub struct Random(u64);

impl Random {
    pub fn seeded(seed: u64) -> Random {
        Random(seed)
    }

    pub fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mixed = (self.0 ^ (self.0 >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        let mixed = (mixed ^ (mixed >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        mixed ^ (mixed >> 31)
    }

    /// Below `end`, which is not zero.
    pub fn below(&mut self, end: usize) -> usize {
        (self.next() % end as u64) as usize
    }

    /// Whether something with a chance of `percent` happens.
    pub fn chance(&mut self, percent: usize) -> bool {
        self.below(100) < percent
    }

    pub fn of<T: Copy>(&mut self, from: &[T]) -> T {
        from[self.below(from.len())]
    }
}

/// Something the client made or was given.
#[derive(Clone, Copy)]
pub struct Object {
    pub id: u32,
    interface: &'static Interface,
    version: u32,
    /// The first number of the last event it had: a configure's serial.
    serial: u32,
    /// A surface with a role, which another role would end the client over.
    taken: bool,
}

/// How a client's run went.
pub struct Run {
    pub ended: Option<Ended>,
    /// The protocol error the compositor ended it with.
    pub error: Option<String>,
    pub requests: usize,
    /// What it said, the last of it last.
    pub said: Vec<String>,
}

const DISPLAY: u32 = 1;
const REGISTRY: u32 = 2;

pub struct Client {
    wire: Wire,
    random: Random,
    /// Whether it does more at random than a test asked it to.
    strays: bool,
    patience: Duration,
    objects: Vec<Object>,
    dead: Vec<u32>,
    globals: Vec<(u32, String, u32)>,
    next: u32,
    /// Numbers and strings the compositor sent: serials, names and handles.
    numbers: Vec<u32>,
    strings: Vec<Vec<u8>>,
    run: Run,
}

/// Connect to `socket` and send `steps` random requests from `seed`, then
/// leave without a goodbye.
pub fn misbehave(socket: &Path, seed: u64, steps: usize, patience: Duration) -> Run {
    let mut client = Client::connected(socket, seed, patience);
    client.run.ended = client.act(steps).err();
    // The error it was ended with can still be unread.
    if client.run.error.is_none() {
        for said in client.wire.heard().unwrap_or_default() {
            client.take(&said);
        }
    }
    client.run
}

/// Whether the compositor answers a new client within `patience`.
pub fn answers(socket: &Path, patience: Duration) -> bool {
    let Ok(mut wire) = Wire::connect(socket, patience) else {
        return false;
    };
    let mut sync = Body::default();
    sync.uint(2);
    let until = Instant::now() + patience;
    let mut answered = wire.say(DISPLAY, 0, &sync).is_ok();
    while answered && Instant::now() < until {
        match wire.heard() {
            Ok(said) if said.is_empty() => std::thread::sleep(Duration::from_millis(1)),
            Ok(_) => return true,
            Err(_) => answered = false,
        }
    }
    false
}

impl Client {
    /// A client that has done nothing yet.
    fn connected(socket: &Path, seed: u64, patience: Duration) -> Client {
        Client {
            wire: Wire::connect(socket, patience).expect("the compositor takes a client"),
            random: Random::seeded(seed),
            strays: true,
            patience,
            objects: Vec::new(),
            dead: Vec::new(),
            globals: Vec::new(),
            next: 3,
            numbers: vec![0],
            strings: Vec::new(),
            run: Run {
                ended: None,
                error: None,
                requests: 0,
                said: Vec::new(),
            },
        }
    }

    /// A client with every global, for a test to say what it sends.
    pub fn with_everything(socket: &Path, patience: Duration) -> Client {
        let mut client = Client::connected(socket, 0, patience);
        client.strays = false;
        client
            .bind_globals(100)
            .expect("the compositor offers its globals");
        client
    }

    /// Bind each global with a chance of `percent`.
    fn bind_globals(&mut self, percent: usize) -> Result<(), Ended> {
        let mut registry = Body::default();
        registry.uint(REGISTRY);
        self.wire.say(DISPLAY, 1, &registry)?;
        self.finish_hearing()?;
        for (name, interface, version) in self.globals.clone() {
            if self.random.chance(percent) {
                self.bind(name, &interface, version)?;
            }
        }
        Ok(())
    }

    /// The error the compositor ended this client with, waited for.
    pub fn error(&mut self) -> Option<String> {
        let until = Instant::now() + self.patience;
        while self.run.error.is_none() && Instant::now() < until && self.hear().is_ok() {
            std::thread::sleep(Duration::from_millis(1));
        }
        self.run.error.clone()
    }

    fn act(&mut self, steps: usize) -> Result<(), Ended> {
        self.bind_globals(90)?;
        for _ in 0..steps {
            self.hear()?;
            match self.random.below(100) {
                0..12 => self.open_a_window()?,
                12..18 => self.open_a_popup()?,
                18..22 => self.nest_a_surface()?,
                22..34 => self.draw()?,
                34..40 => self.settle(|_| false)?,
                _ => self.ask()?,
            }
        }
        // Last, as few clients live through it.
        if self.random.chance(20) {
            self.babble()?;
            self.settle(|_| false)?;
        }
        Ok(())
    }

    fn bind(&mut self, name: u32, named: &str, version: u32) -> Result<(), Ended> {
        let Some(interface) = interface_named(named) else {
            panic!("the compositor offers {named}, which this client has no table for");
        };
        let highest = version.min(interface.version);
        let version = if !self.strays || self.random.chance(80) {
            highest
        } else {
            1 + self.random.below(highest as usize) as u32
        };
        let id = self.made(interface, version);
        let mut body = Body::default();
        body.uint(name)
            .string(named.as_bytes())
            .uint(version)
            .uint(id);
        self.say(
            REGISTRY,
            0,
            body,
            &format!("registry.bind({named} {version}, {id})"),
        )
    }

    fn made(&mut self, interface: &'static Interface, version: u32) -> u32 {
        let id = self.next;
        self.next += 1;
        self.objects.push(Object {
            id,
            interface,
            version,
            serial: 0,
            taken: false,
        });
        id
    }

    fn say(&mut self, object: u32, opcode: u16, body: Body, line: &str) -> Result<(), Ended> {
        self.run.requests += 1;
        self.run.said.push(line.to_string());
        self.wire.say(object, opcode, &body)
    }

    /// Read events for a moment, or until `enough`.
    fn settle(&mut self, enough: impl Fn(&Client) -> bool) -> Result<(), Ended> {
        let patience = if self.strays {
            Duration::from_millis(12)
        } else {
            self.patience
        };
        let until = Instant::now() + patience;
        while !enough(self) && Instant::now() < until {
            self.hear()?;
            std::thread::sleep(Duration::from_millis(1));
        }
        Ok(())
    }

    /// Hear all the compositor has to say so far, by asking it to answer after.
    fn finish_hearing(&mut self) -> Result<(), Ended> {
        let answer = self.next;
        self.next += 1;
        let mut sync = Body::default();
        sync.uint(answer);
        self.wire.say(DISPLAY, 0, &sync)?;
        let until = Instant::now() + self.patience;
        let mut answered = false;
        while !answered && Instant::now() < until {
            let heard = self.wire.heard()?;
            answered = heard.iter().any(|said| said.object == answer);
            for said in heard {
                self.take(&said);
            }
            std::thread::sleep(Duration::from_millis(1));
        }
        Ok(())
    }

    fn hear(&mut self) -> Result<(), Ended> {
        for said in self.wire.heard()? {
            self.take(&said);
        }
        Ok(())
    }

    /// Remember what an event says: new objects, serials, names.
    fn take(&mut self, said: &Said) {
        let mut body = Read { bytes: &said.body };
        match (said.object, said.opcode) {
            (DISPLAY, 0) => {
                let object = body.uint();
                let code = body.uint();
                let why = String::from_utf8_lossy(&body.bytes()).into_owned();
                let name = self
                    .objects
                    .iter()
                    .find(|known| known.id == object)
                    .map_or("?", |known| known.interface.name);
                self.run.error = Some(format!("{name}@{object} {code}: {why}"));
            }
            (DISPLAY, _) => {}
            (REGISTRY, 0) => {
                let name = body.uint();
                let interface = String::from_utf8_lossy(&body.bytes())
                    .trim_end_matches('\0')
                    .to_string();
                self.globals.push((name, interface, body.uint()));
            }
            _ => self.take_from_an_object(said, body),
        }
    }

    fn take_from_an_object(&mut self, said: &Said, mut body: Read) {
        let Some(at) = self
            .objects
            .iter()
            .position(|known| known.id == said.object)
        else {
            return;
        };
        let object = self.objects[at];
        let Some(event) = object.interface.events.get(usize::from(said.opcode)) else {
            return;
        };
        for (index, kind) in event.signature.iter().enumerate() {
            match kind {
                ArgumentType::Uint => {
                    let number = body.uint();
                    if index == 0 {
                        self.objects[at].serial = number;
                    }
                    self.numbers.push(number);
                    if self.numbers.len() > 24 {
                        self.numbers.remove(1);
                    }
                }
                ArgumentType::Str(_) => {
                    let mut text = body.bytes();
                    text.pop();
                    self.strings.push(text);
                    if self.strings.len() > 24 {
                        self.strings.remove(0);
                    }
                }
                ArgumentType::Array => drop(body.bytes()),
                ArgumentType::NewId => {
                    let id = body.uint();
                    if let Some(interface) = event.child_interface {
                        self.objects.push(Object {
                            id,
                            interface,
                            version: object.version,
                            serial: 0,
                            taken: false,
                        });
                    }
                }
                ArgumentType::Fd => {}
                ArgumentType::Int | ArgumentType::Fixed | ArgumentType::Object(_) => {
                    body.uint();
                }
            }
        }
    }

    /// An object of `interface`: the newest for a test, any for a client that
    /// strays.
    pub fn one(&mut self, interface: &str) -> Option<Object> {
        let those: Vec<Object> = self
            .objects
            .iter()
            .filter(|known| known.interface.name == interface)
            .copied()
            .collect();
        if those.is_empty() {
            None
        } else if !self.strays || self.random.chance(50) {
            those.last().copied()
        } else {
            Some(self.random.of(&those))
        }
    }

    /// Send `request` of `object`, by its name, with the arguments `fill`
    /// writes after a new object's id.
    pub fn call(
        &mut self,
        object: Object,
        request: &str,
        fill: impl FnOnce(&mut Body),
    ) -> Result<u32, Ended> {
        let (opcode, desc) = object
            .interface
            .requests
            .iter()
            .enumerate()
            .find(|(_, desc)| desc.name == request)
            .expect("the interface has the request");
        let mut body = Body::default();
        let id = match desc.child_interface {
            Some(child) if desc.name != "create_immed" => {
                let id = self.made(child, object.version);
                body.uint(id);
                id
            }
            _ => 0,
        };
        fill(&mut body);
        let line = format!("{}@{}.{request}(…{id})", object.interface.name, object.id);
        self.say(object.id, opcode as u16, body, &line)?;
        Ok(id)
    }

    pub fn known(&self, id: u32) -> Option<Object> {
        self.objects.iter().find(|known| known.id == id).copied()
    }

    /// A mapped toplevel, made as a real client makes one.
    pub fn open_a_window(&mut self) -> Result<(), Ended> {
        let (Some(compositor), Some(shell)) = (self.one("wl_compositor"), self.one("xdg_wm_base"))
        else {
            return Ok(());
        };
        let surface = self.call(compositor, "create_surface", |_| {})?;
        self.take_a_role(surface);
        let shown = self.call(shell, "get_xdg_surface", |body| {
            body.uint(surface);
        })?;
        let shown = self.known(shown).expect("just made");
        self.call(shown, "get_toplevel", |_| {})?;
        self.map(surface, shown.id)
    }

    fn open_a_popup(&mut self) -> Result<(), Ended> {
        let (Some(compositor), Some(shell), Some(over)) = (
            self.one("wl_compositor"),
            self.one("xdg_wm_base"),
            self.one("xdg_surface"),
        ) else {
            return Ok(());
        };
        let positioner = self.call(shell, "create_positioner", |_| {})?;
        let positioner = self.known(positioner).expect("just made");
        let size = [
            1 + self.random.below(300) as i32,
            1 + self.random.below(300) as i32,
        ];
        let edge = self.random.below(9) as u32;
        self.call(positioner, "set_size", |body| {
            body.int(size[0]).int(size[1]);
        })?;
        self.call(positioner, "set_anchor_rect", |body| {
            body.int(0).int(0).int(1).int(1);
        })?;
        self.call(positioner, "set_anchor", |body| {
            body.uint(edge);
        })?;
        for _ in 0..self.random.below(3) {
            self.ask_of(positioner)?;
        }
        if self.known(positioner.id).is_none() {
            return Ok(());
        }
        let surface = self.call(compositor, "create_surface", |_| {})?;
        self.take_a_role(surface);
        let shown = self.call(shell, "get_xdg_surface", |body| {
            body.uint(surface);
        })?;
        let shown = self.known(shown).expect("just made");
        let popup = self.call(shown, "get_popup", |body| {
            body.uint(over.id).uint(positioner.id);
        })?;
        if self.random.chance(40) {
            if let (Some(seat), Some(popup)) = (self.one("wl_seat"), self.known(popup)) {
                let serial = self.number();
                self.call(popup, "grab", |body| {
                    body.uint(seat.id).uint(serial);
                })?;
            }
        }
        self.map(surface, shown.id)
    }

    /// Commit, wait for the configure, answer it and draw.
    fn map(&mut self, surface: u32, shown: u32) -> Result<(), Ended> {
        let surface = self.known(surface).expect("just made");
        self.call(surface, "commit", |_| {})?;
        self.settle(|client| client.known(shown).is_some_and(|shown| shown.serial != 0))?;
        if let Some(shown) = self.known(shown).filter(|shown| shown.serial != 0) {
            self.call(shown, "ack_configure", |body| {
                body.uint(shown.serial);
            })?;
            self.objects
                .iter_mut()
                .filter(|known| known.id == shown.id)
                .for_each(|known| known.serial = 0);
            self.draw_on(surface)?;
        }
        Ok(())
    }

    pub fn nest_a_surface(&mut self) -> Result<(), Ended> {
        let (Some(compositor), Some(sub), Some(parent)) = (
            self.one("wl_compositor"),
            self.one("wl_subcompositor"),
            self.one("wl_surface"),
        ) else {
            return Ok(());
        };
        let surface = self.call(compositor, "create_surface", |_| {})?;
        self.take_a_role(surface);
        self.call(sub, "get_subsurface", |body| {
            body.uint(surface).uint(parent.id);
        })?;
        let surface = self.known(surface).expect("just made");
        self.draw_on(surface)
    }

    /// A new surface nested in `parent`.
    pub fn nest_a_surface_in(&mut self, parent: u32) -> Result<u32, Ended> {
        let compositor = self.one("wl_compositor").expect("a compositor");
        let surface = self.call(compositor, "create_surface", |_| {})?;
        self.nest(surface, parent)?;
        Ok(surface)
    }

    pub fn nest(&mut self, surface: u32, parent: u32) -> Result<(), Ended> {
        let subcompositor = self.one("wl_subcompositor").expect("a subcompositor");
        self.call(subcompositor, "get_subsurface", |body| {
            body.uint(surface).uint(parent);
        })?;
        Ok(())
    }

    /// A new menu over `parent`, an `xdg_surface`, as its own `xdg_surface`.
    pub fn open_a_menu_from(&mut self, parent: u32) -> Result<u32, Ended> {
        let compositor = self.one("wl_compositor").expect("a compositor");
        let place = self.a_place_for_a_menu()?;
        let surface = self.call(compositor, "create_surface", |_| {})?;
        self.show(surface, "get_popup", parent, place)
    }

    /// A small `xdg_positioner`.
    pub fn a_place_for_a_menu(&mut self) -> Result<u32, Ended> {
        let shell = self.one("xdg_wm_base").expect("a shell");
        let positioner = self.call(shell, "create_positioner", |_| {})?;
        let made = self.known(positioner).expect("just made");
        self.call(made, "set_size", |body| {
            body.int(10).int(10);
        })?;
        self.call(made, "set_anchor_rect", |body| {
            body.int(0).int(0).int(1).int(1);
        })?;
        Ok(positioner)
    }

    /// Make `surface` a window with `get_toplevel`, or with `get_popup` a menu
    /// over `parent` at `place`. Returns its new `xdg_surface`.
    pub fn show(
        &mut self,
        surface: u32,
        request: &str,
        parent: u32,
        place: u32,
    ) -> Result<u32, Ended> {
        let shell = self.one("xdg_wm_base").expect("a shell");
        let shown = self.call(shell, "get_xdg_surface", |body| {
            body.uint(surface);
        })?;
        self.show_as(shown, request, parent, place)?;
        Ok(shown)
    }

    /// As [`Client::show`], of an `xdg_surface` it has.
    pub fn show_as(
        &mut self,
        shown: u32,
        request: &str,
        parent: u32,
        place: u32,
    ) -> Result<(), Ended> {
        let shown = self.known(shown).expect("an xdg_surface it has");
        self.call(shown, request, |body| {
            if request == "get_popup" {
                body.uint(parent).uint(place);
            }
        })?;
        Ok(())
    }

    fn draw(&mut self) -> Result<(), Ended> {
        match self.one("wl_surface") {
            Some(surface) => self.draw_on(surface),
            None => Ok(()),
        }
    }

    fn draw_on(&mut self, surface: Object) -> Result<(), Ended> {
        let Some(buffer) = self.buffer()? else {
            return Ok(());
        };
        self.call(surface, "attach", |body| {
            body.uint(buffer).int(0).int(0);
        })?;
        self.call(surface, "damage", |body| {
            body.int(0).int(0).int(i32::MAX).int(i32::MAX);
        })?;
        if self.strays {
            for _ in 0..self.random.below(3) {
                self.ask_of(surface)?;
            }
        }
        if self.known(surface.id).is_none() {
            return Ok(());
        }
        self.call(surface, "commit", |_| {}).map(drop)
    }

    /// A buffer to draw: one there is, a new one, or one of one pixel.
    fn buffer(&mut self) -> Result<Option<u32>, Ended> {
        match (self.one("wl_buffer"), self.one("wl_shm")) {
            (Some(buffer), _) if self.random.chance(40) => Ok(Some(buffer.id)),
            (_, Some(shm)) => {
                let width = 1 + self.random.below(400) as i32;
                let height = 1 + self.random.below(300) as i32;
                // A file shorter than the pool says faults when read.
                let bytes = width * height * 4;
                let held = if self.strays && self.random.chance(8) {
                    bytes / 2
                } else {
                    bytes
                };
                let file = memory(held as u64);
                let pool = self.call(shm, "create_pool", |body| {
                    body.fds.push(file);
                    body.int(bytes);
                })?;
                let pool = self.known(pool).expect("just made");
                let format = self.random.below(2) as u32;
                self.call(pool, "create_buffer", |body| {
                    body.int(0)
                        .int(width)
                        .int(height)
                        .int(width * 4)
                        .uint(format);
                })
                .map(Some)
            }
            _ => Ok(None),
        }
    }

    fn take_a_role(&mut self, surface: u32) {
        for object in &mut self.objects {
            if object.id == surface {
                object.taken = true;
            }
        }
    }

    /// Bytes that are no message.
    fn babble(&mut self) -> Result<(), Ended> {
        self.run.said.push("broken bytes".into());
        let object = self.random.below(self.next as usize + 3) as u32;
        let opcode = self.random.below(40) as u32;
        let said = self.random.of(&[0, 4, 7, 8, 9, 12, 16, 4000, 65535]);
        let mut bytes = object.to_ne_bytes().to_vec();
        bytes.extend((said << 16 | opcode).to_ne_bytes());
        for _ in 0..self.random.below(8) {
            bytes.extend((self.random.next() as u32).to_ne_bytes());
        }
        self.wire.write(&bytes, &[])
    }

    /// A random request of a random object.
    fn ask(&mut self) -> Result<(), Ended> {
        // By interface first, so many surfaces do not crowd out the rest.
        let mut names: Vec<&str> = self
            .objects
            .iter()
            .map(|known| known.interface.name)
            .collect();
        names.sort_unstable();
        names.dedup();
        if names.is_empty() {
            return Ok(());
        }
        let name = self.random.of(&names);
        match self.one(name) {
            Some(object) => self.ask_of(object),
            None => Ok(()),
        }
    }

    fn ask_of(&mut self, object: Object) -> Result<(), Ended> {
        let requests: Vec<(usize, &MessageDesc)> = object
            .interface
            .requests
            .iter()
            .enumerate()
            .filter(|(_, desc)| desc.since <= object.version)
            .collect();
        if requests.is_empty() || self.known(object.id).is_none() {
            return Ok(());
        }
        let (opcode, desc) = self.random.of(&requests);
        // Few goodbyes: a run needs its objects.
        if desc.is_destructor && !self.random.chance(35) {
            return Ok(());
        }
        if self.ends_the_client(object, desc.name) && !self.random.chance(2) {
            return Ok(());
        }
        let odd = self.random.below(1000) < 8;
        let mut body = Body::default();
        let mut line = format!("{}@{}.{}(", object.interface.name, object.id, desc.name);
        let mut wanted = desc.arg_interfaces.iter();
        let mut child = None;
        for (index, kind) in desc.signature.iter().enumerate() {
            match kind {
                ArgumentType::Int => {
                    let value = self.int(object, desc.name, index, odd);
                    line += &format!("{value}, ");
                    body.int(value);
                }
                ArgumentType::Uint => {
                    let value = self.uint(object, desc.name, index, odd);
                    line += &format!("{value}, ");
                    body.uint(value);
                }
                ArgumentType::Fixed => {
                    let value = self.fixed(object, desc.name, odd);
                    line += &format!("{value}/256, ");
                    body.int(value);
                }
                ArgumentType::Str(null) => {
                    if *null == AllowNull::Yes && self.random.chance(30) {
                        body.uint(0);
                    } else {
                        let text = self.text();
                        line += &format!("a string of {}, ", text.len());
                        body.string(&text);
                    }
                }
                ArgumentType::Object(null) => {
                    let interface = wanted.next().expect("each object has an interface");
                    match self.object(interface, desc.name, *null, odd) {
                        Some(id) => {
                            line += &format!("@{id}, ");
                            body.uint(id);
                        }
                        // Nothing to name: the request can't be made yet.
                        None => return Ok(()),
                    }
                }
                ArgumentType::NewId => {
                    let interface = desc.child_interface.expect("only bind makes any interface");
                    child = Some(interface);
                    line += &format!("new {}, ", self.next);
                    body.uint(self.next);
                }
                ArgumentType::Array => {
                    let bytes: Vec<u8> = (0..self.random.below(65))
                        .map(|_| self.random.next() as u8)
                        .collect();
                    body.array(&bytes);
                }
                ArgumentType::Fd => {
                    body.fds.push(match (desc.name, self.wire.given.as_ref()) {
                        ("keymap", Some(keymap)) => keymap.try_clone().expect("another handle"),
                        _ => {
                            let size = self.random.of(&[0, 1, 4096, 1 << 20]);
                            memory(size)
                        }
                    });
                }
            }
        }
        if let Some(interface) = child {
            self.made(interface, object.version);
        }
        let spent = matches!(
            (object.interface.name, desc.name),
            ("zwlr_screencopy_frame_v1", "copy" | "copy_with_damage")
                | ("xdg_activation_token_v1", "commit")
                | ("wp_security_context_v1", "commit")
        );
        if desc.is_destructor || spent {
            self.objects.retain(|known| known.id != object.id);
            self.dead.push(object.id);
        }
        if desc.name == "ack_configure"
            || (object.interface.name, desc.name) == ("zwp_virtual_keyboard_v1", "keymap")
        {
            let serial = u32::from(desc.name == "keymap");
            self.objects
                .iter_mut()
                .filter(|known| known.id == object.id)
                .for_each(|known| known.serial = serial);
        }
        self.say(object.id, opcode as u16, body, &(line + ")"))
    }

    /// Whether `request` of `object` is a protocol error now, which says little
    /// each time but the first.
    fn ends_the_client(&self, object: Object, request: &str) -> bool {
        let has = |interface: &str| {
            self.objects
                .iter()
                .any(|known| known.interface.name == interface)
        };
        match (object.interface.name, request) {
            ("wp_color_manager_v1", "create_icc_creator")
            | ("wp_image_description_creator_params_v1", "set_tf_power" | "set_primaries")
            | ("zwp_linux_buffer_params_v1", "create" | "create_immed") => true,
            ("zwp_virtual_keyboard_v1", "key" | "modifiers") => object.serial == 0,
            ("xdg_surface", "ack_configure") => object.serial == 0,
            ("xdg_surface", "get_popup" | "get_toplevel") => true,
            ("xdg_surface", "destroy") => has("xdg_popup") || has("xdg_toplevel"),
            ("xdg_wm_base", "destroy") => has("xdg_surface"),
            ("wl_subsurface", "place_above" | "place_below") => {
                !self.run.requests.is_multiple_of(8)
            }
            ("wp_image_description_v1", "get_information") => true,
            _ => false,
        }
    }

    /// An object of `interface`, or 0 for none where a request may say so.
    fn object(
        &mut self,
        interface: &Interface,
        request: &str,
        null: AllowNull,
        odd: bool,
    ) -> Option<u32> {
        if odd {
            let id = match self.random.below(3) {
                0 => 0,
                1 if !self.dead.is_empty() => {
                    let dead = self.dead.clone();
                    self.random.of(&dead)
                }
                _ => self.random.below(self.next as usize + 2) as u32,
            };
            return Some(id);
        }
        if null == AllowNull::Yes && self.random.chance(25) {
            return Some(0);
        }
        let roleless = [
            "get_xdg_surface",
            "get_subsurface",
            "set_cursor",
            "get_input_popup_surface",
        ];
        let found = if interface.name == "wl_surface" && roleless.contains(&request) {
            let free = self
                .objects
                .iter()
                .find(|known| known.interface.name == "wl_surface" && !known.taken)
                .map(|known| known.id);
            if let Some(id) = free {
                self.take_a_role(id);
            }
            free
        } else {
            self.one(interface.name).map(|known| known.id)
        };
        found.or((null == AllowNull::Yes).then_some(0))
    }

    fn number(&mut self) -> u32 {
        let numbers = self.numbers.clone();
        self.random.of(&numbers)
    }

    fn int(&mut self, _object: Object, request: &str, index: usize, odd: bool) -> i32 {
        if odd {
            return self.random.of(&[
                0,
                -1,
                1,
                i32::MIN,
                i32::MAX,
                i32::MIN + 1,
                i32::MAX - 1,
                1 << 16,
                -(1 << 16),
                65535,
            ]);
        }
        match (request, index) {
            ("attach", _) => 0,
            ("set_buffer_scale", _) => 1 + self.random.below(3) as i32,
            ("set_buffer_transform", _) => self.random.below(8) as i32,
            ("set_size" | "set_max_size" | "set_min_size", _) => 1 + self.random.below(2000) as i32,
            ("set_window_geometry" | "set_anchor_rect", 2 | 3)
            | ("set_destination", _)
            | ("set_parent_size", _) => 1 + self.random.below(500) as i32,
            ("create_pool" | "resize", _) => 1 << 20,
            ("create_buffer", 1) => 0,
            ("create_buffer", 2 | 3) => 16,
            ("create_buffer", 4) => 64,
            _ => {
                if self.random.chance(15) {
                    self.random.of(&[i32::MIN, i32::MAX, i32::MAX - 1, 0, -1])
                } else {
                    self.random.below(800) as i32 - 200
                }
            }
        }
    }

    fn uint(&mut self, object: Object, request: &str, index: usize, odd: bool) -> u32 {
        if odd {
            return self
                .random
                .of(&[0, 1, u32::MAX, u32::MAX - 1, 1 << 31, 65536]);
        }
        match (request, index) {
            ("ack_configure" | "pong", _) => object.serial,
            ("keymap", 0) => 1,
            ("keymap", _) => self.wire.given.as_ref().map_or(4096, size_of_file),
            ("set_anchor" | "set_gravity", _) => self.random.below(9) as u32,
            ("set_constraint_adjustment", _) => self.random.below(64) as u32,
            ("create_buffer", _) => self.random.below(2) as u32,
            ("add", 1) => self.random.below(4) as u32,
            ("create_session", _) => self.random.below(2) as u32,
            ("set_actions", _) => self.random.of(&[0, 1, 2, 4, 3, 7]),
            ("set_shape", 1) => 1 + self.random.below(34) as u32,
            ("set_content_type" | "set_presentation_hint", _) => self.random.below(4) as u32,
            ("set_mode" | "request_mode", _) => 1 + self.random.below(2) as u32,
            ("resize", _) => self.random.of(&[0, 1, 2, 4, 5, 6, 8, 9, 10]),
            ("lock_pointer" | "confine_pointer", _) => 1 + self.random.below(2) as u32,
            _ if self.random.chance(55) => self.number(),
            _ if self.random.chance(10) => u32::MAX,
            _ => self.random.below(16) as u32,
        }
    }

    fn fixed(&mut self, _object: Object, request: &str, odd: bool) -> i32 {
        if odd {
            self.random.of(&[0, -1, 1, i32::MIN, i32::MAX, -256])
        } else if request == "set_source" {
            256 * self.random.below(16) as i32
        } else {
            self.random.below(256 * 500) as i32
        }
    }

    fn text(&mut self) -> Vec<u8> {
        let strings = self.strings.clone();
        match self.random.below(10) {
            0 => Vec::new(),
            1 => vec![b'x'; 3900],
            2 => vec![0xff, 0xfe, b'a', 0xc3],
            3 => "é🌲\u{202e}\n\t".repeat(40).into_bytes(),
            4 => b"text/plain;charset=utf-8".to_vec(),
            5 => b"image/png".to_vec(),
            6 if self.random.chance(3) => vec![b'y'; 40000],
            _ if !strings.is_empty() => strings[self.random.below(strings.len())].clone(),
            _ => b"text/uri-list".to_vec(),
        }
    }
}

/// Reads an event's arguments; an event cut short reads as zeros.
struct Read<'a> {
    bytes: &'a [u8],
}

impl Read<'_> {
    fn uint(&mut self) -> u32 {
        match self.bytes.split_first_chunk() {
            Some((word, rest)) => {
                self.bytes = rest;
                u32::from_ne_bytes(*word)
            }
            None => 0,
        }
    }

    fn bytes(&mut self) -> Vec<u8> {
        let length = self.uint() as usize;
        let taken = self.bytes.get(..length).unwrap_or_default().to_vec();
        self.bytes = self
            .bytes
            .get(length.next_multiple_of(4)..)
            .unwrap_or_default();
        taken
    }
}

fn size_of_file(file: &OwnedFd) -> u32 {
    let file = std::fs::File::from(file.try_clone().expect("another handle"));
    file.metadata().map_or(0, |about| about.len() as u32)
}

/// A file in memory, `size` bytes long.
pub fn memory(size: u64) -> OwnedFd {
    let file = tempfile::tempfile().expect("a file for a buffer");
    file.set_len(size).expect("the file takes a size");
    file.into()
}

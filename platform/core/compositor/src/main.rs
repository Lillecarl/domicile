//! `domicile-compositor`: the Wayland server for Domicile.
//!
//! The web engine renders the desktop, so this binary does no drawing of its
//! own. It serves the Wayland globals clients need, manages their surfaces and
//! buffers, and drives [`domicile_host::Host`]: a mapped toplevel calls
//! [`Windows::app_mapped`] and a closed one calls [`Windows::app_closed`].
//!
//! Client buffers reach the engine as viz surfaces (see `engine_session`).
//! `wl_shm` frames are first copied into a GPU buffer, or into memory for an
//! engine on the CPU (see `uploads`). Design:
//! `docs/architecture/WINDOW-COMPOSITING.md`.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use smithay::input::{
    keyboard::{Keycode, Keysym, XkbConfig},
    Seat, SeatState,
};
use smithay::output::Output;
use smithay::reexports::{
    calloop::{
        channel::{channel, Event as ChannelEvent},
        generic::Generic,
        timer::{TimeoutAction, Timer},
        EventLoop, Interest, LoopHandle, Mode, PostAction, RegistrationToken,
    },
    wayland_protocols::xdg::shell::server::xdg_toplevel::WmCapabilities,
    wayland_protocols_misc::server_decoration::server::org_kde_kwin_server_decoration_manager::Mode as KdeDefaultMode,
    wayland_server::{
        backend::ClientId,
        protocol::{wl_callback::WlCallback, wl_output::WlOutput, wl_surface::WlSurface},
        Display, DisplayHandle, Weak,
    },
};
use smithay::utils::{Clock, Monotonic, Serial};
use smithay::wayland::presentation::PresentationState;
use smithay::wayland::viewporter::ViewporterState;
use smithay::wayland::{
    compositor::CompositorState,
    content_type::ContentTypeState,
    cursor_shape::CursorShapeManagerState,
    dmabuf::{DmabufFeedbackBuilder, DmabufGlobal, DmabufState},
    fractional_scale::FractionalScaleManagerState,
    idle_inhibit::IdleInhibitManagerState,
    keyboard_shortcuts_inhibit::KeyboardShortcutsInhibitState,
    output::OutputManagerState,
    pointer_constraints::PointerConstraintsState,
    relative_pointer::RelativePointerManagerState,
    security_context::SecurityContextState,
    selection::data_device::DataDeviceState,
    selection::ext_data_control::DataControlState as ExtDataControlState,
    selection::primary_selection::PrimarySelectionState,
    selection::wlr_data_control::DataControlState as WlrDataControlState,
    shell::kde::decoration::KdeDecorationState,
    shell::xdg::decoration::XdgDecorationState,
    shell::xdg::{PopupSurface, ToplevelSurface, XdgShellState},
    shm::ShmState,
    single_pixel_buffer::SinglePixelBufferState,
    socket::ListeningSocketSource,
    xdg_activation::XdgActivationState,
};
use tracing::{debug, error, info, warn};

mod accepting;
mod activation;
mod agent_seats;
mod anchors;
mod app_logins;
mod app_scope;
mod app_sockets;
mod bell;
mod blanking;
mod buffer_transform;
mod bus_names;
mod casting;
mod chrome_connection;
mod chrome_editor;
mod chrome_hub;
mod client_damage;
mod client_requests;
mod clients;
mod clipboard;
mod color_management;
mod compositor_casts;
mod config_adoption;
mod config_overrides;
mod configure_answers;
mod configured_displays;
mod console_check;
mod cursor_surface;
mod decorations;
mod dev_switches;
mod display_sleep;
mod dmabuf_descriptor;
mod dmabuf_import;

mod drive_walks;
mod electron_apps;
mod emulated_input;
mod engine;
mod engine_buffers;
mod engine_damage;
mod engine_imports;
mod engine_lingering;
mod engine_pump;
mod engine_retired;
mod engine_session;
mod engine_surfaces;
mod engine_waiting;
mod file_indexing;
mod first_boxes;
mod foreign_toplevels;
mod frame_callbacks;
mod frame_descriptor;
mod frame_pacing;
mod frame_publishing;
mod frame_report;
mod gamma;
mod gamma_control;
mod gbm;
mod graphics;
mod held_frames;
mod idle;
mod input_trace;
mod kept_config;
mod key_names;
mod keyboard_place;
mod keymap;
mod latency;
mod latency_run;
mod launches;
mod lock;
mod locking;
mod log_levels;
mod logind;
mod memory_frames;
mod modifiers;
mod night_light;
mod notifications;
mod once_per_window;
mod opaque_region;
mod outbound;
mod outputs;
mod page_drag;
mod pam;
mod peer_process;
mod pinch;
mod pnp_ids;
mod pointer_constraints;
mod popups;
mod portals;
mod presentations;
mod primary_node;
mod protocol_trace;
mod refresh;
mod refused_requests;
mod relative_pointer;
mod restatement;
mod scale;
mod screen_keyboard;
mod screen_reader_keys;
mod screen_saver;
mod screencopy;
mod screens;
mod seat;
mod selections;
mod shell_config;
mod shm_upload;
mod shortcuts_inhibit;
mod single_pixel;
mod spawning;
mod spike_probes;
mod subsurfaces;
mod surface_commit;
mod swipe;
mod synced_moves;
mod system_keyboard;
mod text_input;
mod theme_turnover;
mod thread_priority;
mod timing_window;
mod touch;
mod transfers;
mod tray;
mod uploads;
mod viewport;
mod virtual_monitors;
mod waiting_commits;
mod watchers;
mod web_agents;
mod which_engine;
mod window_drag;
mod window_geometry;
mod windows;
mod xdg_foreign;
mod xdg_shell;

use crate::accepting::{Accepting, Maker};
use crate::dev_switches::dev_switch;
use crate::engine_session::EngineSession;
use crate::frame_callbacks::FrameCallbacks;
use crate::frame_publishing::Upload;
use crate::graphics::{Abilities, Asking, Gpu, Graphics};
use crate::held_frames::HeldFrames;
use crate::log_levels::LogFilter;
use crate::presentations::Presentations;
use crate::shm_upload::render_modifiers;
use crate::transfers::Transfers;
use crate::uploads::Uploads;

use crate::chrome_connection::{bind_chrome_socket, serve_chrome};
use crate::chrome_hub::{serve_outbound, ChromeHub};
use crate::client_requests::ClientRequest;
use crate::clients::{accept_app_client, sees_privileged_globals, ClientState};
use crate::config_adoption::{
    hand_over_the_browser_profiles, hand_over_the_extensions, hand_over_the_shell_config,
};
use crate::configure_answers::ConfigureAnswers;
use crate::drive_walks::Mounts;
use crate::engine_pump::poll_the_engine;
use crate::file_indexing::{keep_the_index, kept_at, Heard, Kept};
use crate::first_boxes::FirstBoxes;
use crate::idle::Idle;
use crate::keymap::{compiled_keymap, listed_keymaps};
use crate::latency_run::spike_latency_point;
use crate::lock::{Lock, Verdict, Verifier};
use crate::modifiers::Held;
use crate::once_per_window::OncePerWindow;
use crate::outputs::{advertise_output, screens_at_startup, LiveOutput};
use crate::portals::{shell_appearance, Selection};
use crate::screens::{Advertised, Screens};
use crate::spawning::{chrome_display, home_directory, start_client};
use crate::subsurfaces::Subsurface;
use crate::surface_commit::{LastBuffer, Role};
use crate::windows::{LaidOut, SizeLimits};
use domicile_config::{ConfigError, ConfigStore, Written};
use domicile_eis::barriers::Zone;
use domicile_host::clipboard::History;
use domicile_host::keymaps::Listed;
use domicile_host::{open_files, priority};
use domicile_launch::arguments::arguments;
use domicile_launch::handshake::{silence, Handshake, WAIT_FOR_A_PAGE};
use domicile_launch::kept_lock::{LockKeeper, Starts};
use domicile_launch::session::{publish, Session};
use domicile_protocol::WindowRequest;
use domicile_xdg::data_dirs::data_dirs;

/// Log messages that tests and operators search for by text.
///
/// Renaming one means updating the tests named on it. Not a complete list:
/// `tools/testing/harnesses/e2e/tests/e2e-dmabuf.sh` and `tests/` also match unnamed messages such as
/// `toplevel drew`.
mod grepped {
    /// A chrome message that failed to parse.
    pub const UNPARSEABLE: &str = "unparseable chrome message";
    /// `set_output_scale` ignored a chrome's density on a described desktop.
    ///
    /// Waited on by `tests/desktop.rs`.
    pub const DENSITY_REFUSED: &str = "a described desktop keeps its own scale";
    /// `set_output_size` ignored a chrome's size on a described desktop.
    ///
    /// Waited on by `tests/desktop.rs`.
    pub const SIZE_REFUSED: &str = "a described desktop keeps its own size";
    /// The logical size and density an output was advertised at.
    ///
    /// Read this first when a chrome is laid out for the wrong screen.
    pub const ADVERTISING: &str = "advertising output scale";
    /// A display that went away can no longer be bound.
    ///
    /// Waited on by `tests/outputs.rs`.
    pub const RETIRED: &str = "removed a retired display's global";
    /// `spawn_client` forked a program. With [`ARRIVED`], it times a launch.
    ///
    /// Waited on by `tests/apps.rs`.
    pub const SPAWNING: &str = "spawning client";
    /// An app client connected to the socket.
    ///
    /// Waited on by `tests/apps.rs`.
    pub const ARRIVED: &str = "app client connected";
    /// [`take_up_the_keymaps`](crate::DomicileCompositor::take_up_the_keymaps)
    /// or [`switch_the_keymap`](crate::DomicileCompositor::switch_the_keymap)
    /// kept the old keymap because the new one did not compile.
    ///
    /// A refused reload sends no message, so this line is the only sign of it.
    /// Waited on by `tests/input.rs`.
    pub const KEYMAP_REFUSED: &str = "keeping the keymap the desktop is typing on";
    /// [`rebind_the_keys`](crate::DomicileCompositor::rebind_the_keys) kept
    /// the old keybindings because the new keyboard did not compile.
    ///
    /// A refused reload sends no message, so this line is the only sign of it.
    pub const KEYS_REFUSED: &str = "keeping the keys the shells were last told";
    /// [`activation::granted`](crate::activation::granted) dropped a focus
    /// request.
    ///
    /// A dropped request sends no message, so this line is the only sign of
    /// it. Waited on by `tests/focus.rs`.
    pub const FOCUS_REQUEST_DROPPED: &str = "focus request from before the keyboard last moved";
}

/// State threaded through the calloop event loop.
///
/// Holds the `Display` (not the Wayland source) so events queued by input
/// from other threads can be flushed.
struct CalloopData {
    display: Display<DomicileCompositor>,
    state: DomicileCompositor,
}

/// Wayland globals no handler reads, kept so they stay advertised.
struct KeptGlobals {
    /// Decoration negotiation. The shell always draws decorations; see
    /// `crate::decorations`.
    _xdg_decoration: XdgDecorationState,
    /// The xdg-output manager.
    _output_manager: OutputManagerState,
    /// `wp_cursor_shape_v1`: toolkits request cursors by name here, which map
    /// onto CSS cursor keywords.
    _cursor_shape: CursorShapeManagerState,
    /// `zwp_relative_pointer_manager_v1`. See `crate::relative_pointer`.
    _relative_pointer: RelativePointerManagerState,
    /// `zwp_pointer_constraints_v1`. See `crate::pointer_constraints`.
    _pointer_constraints: PointerConstraintsState,
}

/// The compositor state: Wayland protocol globals and the shared hub.
struct DomicileCompositor {
    compositor_state: CompositorState,
    xdg_shell_state: XdgShellState,
    // Clients request focus through this. Not acted on directly; see
    // `XdgActivationHandler` in `xdg_shell.rs`.
    xdg_activation_state: XdgActivationState,
    /// Globals nothing reads, kept so they stay advertised.
    _kept: KeptGlobals,
    kde_decoration_state: KdeDecorationState,
    // Every client's inhibitor is honored; see `crate::shortcuts_inhibit`.
    keyboard_shortcuts_inhibit_state: KeyboardShortcutsInhibitState,
    shm_state: ShmState,
    seat_state: SeatState<DomicileCompositor>,
    seat: Seat<DomicileCompositor>,
    /// Every advertised output, in the same order as [`Screens`].
    ///
    /// The order must match one to one, because [`Screens::entered_by`] returns
    /// a positional list zipped against this. `set_output` updates in place,
    /// and [`adopt_the_desktop`](DomicileCompositor::adopt_the_desktop)
    /// replaces both lists together.
    ///
    /// See
    /// [`enter_the_displays_each_window_is_on`](DomicileCompositor::enter_the_displays_each_window_is_on).
    outputs: Vec<LiveOutput>,
    /// Each `wl_output` a client bound, with its `Output`. See `output_bound`.
    bound_outputs: Vec<(Weak<WlOutput>, Output)>,
    /// The live config, and the last edit that failed to parse.
    ///
    /// A [`ConfigStore`] keeps the live config when an edit fails to parse. A
    /// reload applies every field, through
    /// [`adopt_the_desktop`](DomicileCompositor::adopt_the_desktop) and
    /// [`adopt_the_rest_of_the_config`](DomicileCompositor::adopt_the_rest_of_the_config),
    /// so this is the config actually running. See [`crate::restatement`].
    ///
    /// A half-written save still parses. The watcher thread's coalescing
    /// handles that.
    config: ConfigStore,
    /// The keymaps the desktop can type on, which `hub.keymaps` lists: the
    /// config's, or the last ones xkb compiled when it refused the config's.
    keymaps: Vec<domicile_config::Keymap>,
    /// The outputs' layout, and whether the config or the chrome controls it.
    screens: Screens,
    /// The engine's last report of the monitors. Empty until it sends one.
    ///
    /// Always empty when nested: the engine does not watch displays then, since
    /// they would be the host's monitors.
    ///
    /// Kept so a config reload can be matched against the current monitors, not
    /// only a hotplug.
    engine_displays: Vec<engine::Display>,
    /// What `domicile configure-display` changed, until the desktop restarts.
    /// See [`configured_displays`].
    display_overrides: Vec<domicile_config::DisplayOverride>,
    /// The virtual monitors pages added, in the order they were. See
    /// [`virtual_monitors`].
    virtual_displays: Vec<engine::VirtualDisplay>,
    /// hwdata's `pnp.ids`, mapping EDID vendor codes to vendor names.
    ///
    /// Read once at startup; it cannot change between hotplugs. Empty if the
    /// machine has no copy, which is logged.
    vendors: pnp_ids::Vendors,
    /// The chrome's last reported `devicePixelRatio`.
    ///
    /// Used to convert the engine's device-pixel `<app>` bounds to logical
    /// units for a configure. See [`crate::scale::logical_box`]. Defaults to
    /// 1.0.
    device_pixel_ratio: f64,
    /// Both clipboards and their protocols. See [`crate::selections`].
    selections: selections::Selections,
    /// A page's drag over the native windows. See [`crate::page_drag`].
    page_drag: page_drag::PageDrag,
    /// A native window's drag. See [`crate::window_drag`].
    window_drag: window_drag::WindowDrag,
    /// The display handle, for paths that do not start at the event loop:
    /// moving clipboard focus with the keyboard (a `SeatHandler` callback) and
    /// restoring a history entry (a chrome request).
    display_handle: DisplayHandle,
    /// Where the person's pointer is and what it holds. See [`crate::seat`].
    pointer: seat::Pointer,
    /// Composition from an input method. See [`text_input`].
    text_input: text_input::TextInput,
    /// The browser's side of the input method relay. See [`crate::chrome_editor`].
    browser_ime: chrome_editor::BrowserIme,
    /// The shell's on-screen keyboard, while a page is it. See
    /// [`crate::screen_keyboard`].
    screen_keyboard: Option<screen_keyboard::ScreenKeyboard>,
    dmabuf_state: DmabufState,
    /// Kept alive so the zwp_linux_dmabuf_v1 global persists. `None` where EGL
    /// gave us no renderer, in which case the global was never advertised.
    #[allow(dead_code)]
    dmabuf_global: Option<DmabufGlobal>,
    /// Window, monitor and region streams. See [`crate::casting`].
    ///
    /// Above `gpu`, so it drops first: a frame being copied off the GPU is
    /// mapped until the renderer goes.
    casting: casting::Streams,
    /// What the graphics driver offers clients, and the renderer their buffers
    /// are imported on. `None` when the driver did not load at startup.
    graphics: Option<Graphics>,

    /// State shared with the chrome connection threads.
    hub: Arc<ChromeHub>,
    /// Whether clients start in their own systemd scopes; see
    /// [`crate::app_scope`].
    scope_clients: bool,
    /// The clients this desktop launched, kept for the next compositor;
    /// see [`crate::launches`]. `None` when started without `--launches`.
    launched: Option<Arc<launches::Launches>>,
    /// Where the entries that run `electron.apps` on the engine go; see
    /// [`crate::electron_apps`]. `None` writes none.
    electron_entries: Option<PathBuf>,
    /// Mapped toplevels, paired with the host-assigned app id (Wayland-thread only).
    toplevels: Vec<(String, ToplevelSurface)>,
    /// Where the page last said each window is, in desktop logical units
    /// (`ChromeMessage::SetAppBounds`). Decides its displays and scale; see
    /// [`place_window`](DomicileCompositor::place_window). A hidden window
    /// keeps its last box here; input and casts read
    /// [`HeldFrames::shown`].
    app_bounds: HashMap<String, domicile_scene::Bounds>,
    /// Each window's CSS `zoom`, from the engine's configure. Multiplies the
    /// scale it draws at, and its popups', so a zoomed window stays sharp. A
    /// window not here is at 1. See [`crate::scale::zoomed`].
    app_zoom: HashMap<String, f64>,
    /// Each monitor's gamma ramps and the night light's fade into them. See
    /// [`crate::gamma_control`].
    gamma: gamma_control::Gamma,
    /// The `wp_color_management_output_v1`s clients hold, told when their
    /// display goes into or out of HDR.
    display_colors: color_management::DisplayColors,
    /// Frame callbacks of the windows the page hides. See
    /// [`crate::held_frames`].
    held_frames: HeldFrames<WlCallback>,
    /// The first `<app>` boxes that wait for the shell's states.
    first_boxes: FirstBoxes<LaidOut>,
    /// The windows marked `suspended`, so the chromes hear only changes.
    suspended: HashSet<String>,
    /// Which frame of each window the chromes hear was presented. See
    /// [`crate::presentations`].
    presentations: Presentations,
    /// Frame callbacks and presentation feedback waiting on the engine. See
    /// [`crate::frame_pacing`].
    frame_pacing: frame_pacing::FramePacing,
    /// Every announced popup (menus), by its host-assigned id.
    ///
    /// The engine treats each as its own app, placed rather than laid out; see
    /// `HostMessage::PopupPlaced`. Announced once it has a buffer.
    popups: Vec<(String, PopupSurface)>,
    /// Popups holding a grab, outermost first.
    ///
    /// They have the keyboard while open. Focus moving anywhere but their
    /// window dismisses them all; see `ClientRequest::KeyboardFocus`.
    grabbing: Vec<PopupSurface>,
    /// The app the user last pressed or touched in, until they key or the
    /// keyboard moves. It may open a menu before the shell gives it the
    /// keyboard.
    pressed_in: Option<ClientId>,
    /// Every subsurface of a window, a popup or another subsurface, which
    /// its parent's frames draw. See `crate::subsurfaces`.
    subsurfaces: Vec<Subsurface>,
    /// The number of the last subsurface, for its id.
    next_subsurface: u64,
    /// Popup moves of the commit transaction being applied, held so each
    /// names the frames it shows with. See `surface_commit`.
    synced_moves: crate::synced_moves::SyncedMoves,
    waiting_commits: crate::waiting_commits::WaitingCommits,
    /// Each agent session's own pointer and keyboard.
    agent_seats: agent_seats::AgentSeats,
    pinch: Option<pinch::ActivePinch>,
    swipe: Option<swipe::ActiveSwipe>,
    touches: Option<touch::ActiveTouches>,
    touch_clients: touch::TouchClients,
    /// InputCapture sessions, which take input once the pointer reaches a
    /// barrier. Set when the Wayland loop starts serving EIS. See
    /// [`domicile_eis`].
    captures: Option<domicile_eis::Captures>,
    /// For frame-callback timestamps.
    start: Instant,
    /// When the last buffer commit finished, to time the gap to the next. Not
    /// per app: it measures whether this thread was busy.
    last_commit: Option<Instant>,
    /// When the oldest unanswered keystroke was injected. Only the oldest is
    /// kept, matching the chrome: a burst answered by one frame feels as slow
    /// as its first key.
    pending_key: Option<Instant>,
    /// Temporary. The keystroke-to-pixel run. See [`crate::latency_run`].
    latency_run: latency_run::LatencyRun,
    /// The chrome's own toplevel, if it is our client.
    ///
    /// Kept apart from `toplevels` because it is the desktop, not an app: never
    /// announced, and the keyboard falls back to it.
    chrome_toplevel: Option<ToplevelSurface>,
    /// Clients whose shm frame could not be copied, already logged. Logged once
    /// per client, not per frame.
    shm_refused: OncePerWindow,
    /// Shm frames an engine on the GPU could not take, kept for when it falls
    /// back to the CPU. See [`frame_publishing::KeptFrame`].
    kept_frames: HashMap<String, frame_publishing::KeptFrame>,
    /// The buffers shm frames are copied into: GPU buffers, so the engine gets
    /// a dmabuf, or memfds for an engine on the CPU. See [`crate::uploads`].
    uploads: Uploads<Upload>,
    /// Whether the engine composites on the CPU, so shm frames go to it in
    /// memory: as the launcher said, then as the engine says. See
    /// [`crate::memory_frames`] and [`DomicileCompositor::engine_composites`].
    software_compositing: bool,
    /// Whether emulated input goes to the engine instead of the seat, as on
    /// a headless desk. See [`domicile_eis::Compositor::engine_takes_input`].
    engine_takes_input: bool,
    /// Each toplevel's numbered configures, so a commit is shown at the box
    /// it was drawn for. See [`crate::configure_answers`].
    configure_answers: HashMap<String, ConfigureAnswers<Serial>>,
    /// Each window's previous commit, if the engine shows it whole, so the
    /// next can carry only the client's damage. See [`crate::engine_damage`].
    shown: engine_damage::Shown,
    /// The size limits each window's chromes were last told, so a commit
    /// that keeps them does not lock the host.
    size_limits: HashMap<String, SizeLimits>,
    /// Each window's last buffer, for a commit that attaches none but changes
    /// how it maps. See `surface_commit`.
    last_buffers: HashMap<String, LastBuffer>,
    /// Windows that have not drawn yet, which the chromes have not heard of,
    /// each with what its client asked of it, for the shell to hear after the
    /// window. See `announce_a_new_window`.
    unannounced: HashMap<String, Vec<WindowRequest>>,
    /// Every announced surface's app id and role, kept in step with
    /// `toplevels`, `popups` and `subsurfaces`, so a commit finds its window
    /// without searching them.
    by_surface: HashMap<WlSurface, (String, Role)>,

    /// Apps whose first frame the engine accepted, logged once each.
    ///
    /// Mapping, getting a sink and being configured do not mean a window drew
    /// anything.
    first_frame_logged: OncePerWindow,

    /// Temporary. The spike probes. See [`crate::spike_probes`].
    probes: spike_probes::SpikeProbes,
    /// The chrome's last frame shape, so its log line is printed only on
    /// change.
    chrome_frame_shape: Option<((f64, f64), bool, bool)>,
    /// Which modifiers the chrome was last told are held.
    modifiers: Held,
    /// The keys held that a window heard go down, not an input method.
    keys_windows_heard: HashSet<Keycode>,
    /// The key the seat holds for each modifier pressed while no window had
    /// the keyboard, evdev codes by keysym. See `follow_the_modifiers`.
    modifiers_followed: HashMap<Keysym, u32>,
    /// Set when the user closes the desktop window. The event loop reads it and
    /// stops.
    stop: Arc<AtomicBool>,
    /// The forked engine, when `--engine-socket` is given.
    ///
    /// `None` leaves no way to show windows, which startup logs. `Some` submits
    /// client dmabufs to viz and holds `wl_buffer.release` until viz is done;
    /// see [`engine_session::EngineSession`].
    engine: Option<EngineSession>,
    /// The engine's fd watch and which browser serves it. See [`crate::engine_pump`].
    engine_link: engine_pump::EngineLink,
    /// Idle blanking, the screens' sleep and what holds the desktop awake. See
    /// [`crate::blanking`].
    blanking: blanking::Idling,
    /// A screen reader's keys, while `accessibility.screen_reader_keys` is set.
    screen_reader_keys: crate::screen_reader_keys::ScreenReaderKeys,
    /// `domicile mcp --relay`, while `agents.web` is set.
    web_agents: crate::web_agents::WebAgents,
    /// Sends reloads to the file index thread. `None` without a home to index.
    ///
    /// Only `files.omit` changes go here. See
    /// [`omit_from_the_index`](DomicileCompositor::omit_from_the_index).
    index: Option<mpsc::Sender<Heard>>,
    /// The screen lock and what it needs to rebuild its verifier. See
    /// [`crate::locking`].
    locking: locking::Locking,
    /// The theme change in progress. See [`crate::theme_turnover`].
    theme_turnover: theme_turnover::ThemeTurnover,
    /// The casts Wayland capture clients take. See [`crate::screencopy`].
    screencopy: screencopy::ScreenCopy,
    /// The windows, as capture tools list them.
    foreign_toplevels: foreign_toplevels::ForeignToplevels,
    /// When the soonest superseded engine hold expires, if one is held. See
    /// [`crate::engine_buffers`].
    hold_deadline: Option<RegistrationToken>,
    /// The casts the environment asked for, and the next paced cast frame. See
    /// [`crate::compositor_casts`].
    compositor_casts: compositor_casts::CompositorCasts,
    /// The event loop handle, for adding sources after startup.
    ///
    /// Only the idle timer needs it: a reload may add a timeout the startup
    /// config did not have.
    loop_handle: LoopHandle<'static, CalloopData>,
}

impl DomicileCompositor {
    fn now_ms(&self) -> u32 {
        self.start.elapsed().as_millis() as u32
    }

    /// Opens the GPU if nothing has needed it before. One that loaded at
    /// startup and does not now is a bug, so the person is told.
    fn need_the_gpu(&mut self) {
        let Some(Err(err)) = self
            .graphics
            .as_mut()
            .map(|graphics| graphics.need(Gpu::open))
        else {
            return;
        };
        error!(
            ?err,
            "the graphics driver loaded at startup but not now, so no app window can be shown"
        );
        self.hub
            .notifications
            .get()
            .expect("the notification server is handed to the hub before any client connects")
            .warn_that_the_renderer_failed();
    }
}

/// Advertise `zwp_linux_dmabuf_v1`, with feedback when the DRM node is known.
///
/// Feedback (v4) tells clients which device to allocate on. Without `wl_drm`,
/// Mesa has no other source and never allocates against a v3 global. v3 remains
/// for software rendering, which has no node.
fn advertise_dmabuf(
    state: &mut DmabufState,
    display: &DisplayHandle,
    abilities: &Abilities,
) -> DmabufGlobal {
    let formats = abilities.dmabufs();
    let feedback = abilities.main_device.and_then(|device| {
        match DmabufFeedbackBuilder::new(device, formats.clone()).build() {
            Ok(feedback) => Some(feedback),
            Err(err) => {
                tracing::error!(%err, "cannot build dmabuf feedback; falling back to v3");
                None
            }
        }
    });
    debug!(
        count = formats.len(),
        feedback = feedback.is_some(),
        "advertising zwp_linux_dmabuf_v1"
    );
    match feedback {
        Some(feedback) => {
            state.create_global_with_default_feedback::<DomicileCompositor>(display, &feedback)
        }
        None => state.create_global::<DomicileCompositor>(display, formats),
    }
}

/// Run the compositor, printing a readable error if it fails to start.
///
/// Not `main() -> Result`, because `Termination` prints errors with `Debug`,
/// which escapes newlines and wraps the variant name. Startup errors are what a
/// user reads when the desktop will not come up, so print them with `Display`,
/// as `bin/domicile.rs` does.
#[expect(
    clippy::print_stderr,
    reason = "why the compositor could not start, before its tracing is up"
)]
fn main() -> ExitCode {
    // Before logging starts: this process only answers the launcher.
    if let Some(asked) = console_check::asked_for(std::env::args_os().skip(1)) {
        return console_check::check(&asked);
    }
    // This process only answers the compositor, on its stdout.
    if graphics::asked_for(std::env::args_os().skip(1)) {
        return match start_logging(std::io::stderr) {
            Ok(_) => graphics::answer(),
            Err(why) => {
                eprintln!("domicile-compositor: {why}");
                ExitCode::FAILURE
            }
        };
    }
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("domicile-compositor: {why}");
            ExitCode::FAILURE
        }
    }
}

/// Starts tracing, at `RUST_LOG`'s levels or `INFO`, and returns the filter
/// `domicile set-log-level` reloads.
///
/// When `stream`, its stdout, is the journal, each event is an entry under
/// `domicile-compositor` with its level as the priority, so `journalctl -p err`
/// finds the compositor's errors. Otherwise events are formatted to stdout,
/// colored only on a terminal: in a file, escape codes break searches like
/// `grep pid=1234`.
fn start_logging<S>(
    stream: impl Fn() -> S + Send + Sync + 'static,
) -> Result<LogFilter, Box<dyn std::error::Error>>
where
    S: std::io::Write + std::io::IsTerminal + std::os::fd::AsFd + 'static,
{
    use tracing_subscriber::layer::SubscriberExt;
    use tracing_subscriber::util::SubscriberInitExt;

    let starting = std::env::var("RUST_LOG")
        .ok()
        .filter(|directives| tracing_subscriber::EnvFilter::try_new(directives).is_ok())
        .unwrap_or_else(|| "info".to_string());
    let (filter, handle) = tracing_subscriber::reload::Layer::new(log_levels::filter(
        &starting,
        &domicile_protocol::LogLevels::default(),
    )?);
    let journal = domicile_log::journal::is_the_journal(stream().as_fd());
    let colored = stream().is_terminal();
    tracing_subscriber::registry()
        .with(filter)
        .with(
            journal
                .then(tracing_journald::layer)
                .transpose()?
                .map(|layer| {
                    layer.with_syslog_identifier(
                        domicile_launch::component_log::COMPOSITOR.to_string(),
                    )
                }),
        )
        .with((!journal).then(|| {
            tracing_subscriber::fmt::layer()
                .with_ansi(colored)
                .with_writer(stream)
        }))
        .init();
    Ok(LogFilter::new(starting, handle))
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let log_filter = start_logging(std::io::stdout)?;
    // Before any client connects or any process starts.
    open_files::raise()?;

    // Read before any thread is raised, so the processes the desktop starts
    // run at the priority it was started at.
    let child_nice = priority::nice(priority::this_thread())?;

    // Parse arguments before binding anything. Another program writes them, so
    // an error is a bug and should not be buried in the startup log.
    let arguments = arguments(std::env::args_os().skip(1))?;
    if arguments.egl_vendor_for_itself {
        crate::spawning::keep_the_egl_vendor_from_apps();
    }
    // Before anything starts a process, which would inherit stdin.
    let kept_lock = match arguments.lock_on_stdin {
        true => Some(LockKeeper::on_stdin()?),
        false => None,
    };
    let abilities_asked = Asking::start();

    // The last config that worked stands in for one that will not load.
    // Without one, that is fatal unless the launcher takes it on itself to
    // tell the user. Only a file Settings has yet to create may be missing.
    let kept = arguments.kept_config.as_deref();
    let or_defaults = arguments.config_may_not_load;
    let written = match &arguments.config {
        Some(path) if arguments.config_may_come_later => {
            kept_config::or_kept(Written::load_if_there(path), kept, or_defaults)?
        }
        Some(path) => kept_config::or_kept(Written::load(path), kept, or_defaults)?,
        None => Written::default(),
    };
    let config = written.config().clone();
    // Every process started from here on is told it; see `desk_terminal`.
    domicile_xdg::desk_terminal::set(config.terminal.clone());
    // Before any client starts, so the launcher's first listing has them.
    if let Some(out) = &arguments.electron_entries {
        electron_apps::write_the_electron_entries(out, &config.electron.apps);
    }

    let mut event_loop: EventLoop<CalloopData> = EventLoop::try_new()?;
    let display: Display<DomicileCompositor> = Display::new()?;
    let dh = display.handle();
    // Delegated compositing: Chromium sends one subsurface per quad, but only
    // to a compositor that advertises these. `wl_subcompositor` comes with
    // `CompositorState`. See `docs/architecture/WINDOW-COMPOSITING.md`.
    //
    // Advertising `wp_viewporter` commits to honoring it: Chromium then sets
    // its logical size through `wp_viewport.set_destination` instead of a
    // buffer scale. If ignored, every surface on a dense display is twice its
    // size. See `viewport`.
    ViewporterState::new::<DomicileCompositor>(&dh);
    // Presentation times come from viz, on `CLOCK_MONOTONIC`. See
    // `crate::frame_callbacks`.
    PresentationState::new::<DomicileCompositor>(&dh, Clock::<Monotonic>::new().id() as u32);
    // A window's exact scale, which `wl_output.scale` rounds up. Clients that
    // use it draw through `wp_viewporter`. See `place_window`.
    FractionalScaleManagerState::new::<DomicileCompositor>(&dh);
    SinglePixelBufferState::new::<DomicileCompositor>(&dh);
    ContentTypeState::new::<DomicileCompositor>(&dh);
    // Always advertised, even without an idle timeout, so a reload never
    // removes a global a client has bound.
    IdleInhibitManagerState::new::<DomicileCompositor>(&dh);
    // Terminal bells, for the shell. See `bell`.
    smithay::wayland::xdg_system_bell::XdgSystemBellState::new::<DomicileCompositor>(&dh);
    // `parent_window` handles for portal dialogs.
    xdg_foreign::advertise(&dh);
    // Screenshot and recording tools such as `grim` and `wf-recorder`, and
    // the windows they may capture.
    screencopy::advertise(&dh);
    // Night-light tools such as gammastep and wl-gammarelay-rs.
    gamma_control::advertise(&dh);
    color_management::advertise(&dh);
    let foreign_toplevels = foreign_toplevels::ForeignToplevels::new(&dh);
    // Input methods compose text into native windows.
    let text_input = text_input::TextInput::advertise(&dh);
    // Windows laid out at a named place in the page.
    anchors::advertise(&dh);

    let mut seat_state = SeatState::new();
    let data_device_state = DataDeviceState::new::<DomicileCompositor>(&dh);
    let primary_selection_state = PrimarySelectionState::new::<DomicileCompositor>(&dh);
    // Every unsandboxed client sees both, as a clipboard manager is an
    // ordinary client.
    let ext_data_control_state = ExtDataControlState::new::<DomicileCompositor, _>(
        &dh,
        Some(&primary_selection_state),
        sees_privileged_globals,
    );
    let wlr_data_control_state = WlrDataControlState::new::<DomicileCompositor, _>(
        &dh,
        Some(&primary_selection_state),
        sees_privileged_globals,
    );
    // Sandbox engines such as Flatpak open a listener for their clients here.
    SecurityContextState::new::<DomicileCompositor, _>(&dh, sees_privileged_globals);
    // Advertise a keyboard and pointer.
    let mut seat: Seat<DomicileCompositor> = seat_state.new_wl_seat(&dh, "domicile");
    // The seat's keymap is what every client receives: the config's first. A
    // keymap xkb cannot compile is fatal at startup rather than silently
    // replaced, the ones the desktop can switch to as well. On reload,
    // `take_up_the_keymaps` refuses them instead, since windows are open.
    let keymaps = config.input.keyboard.keymaps();
    for keymap in &keymaps[1..] {
        compiled_keymap(keymap)?;
    }
    let keyboard = &keymaps[0];
    seat.add_keyboard(
        XkbConfig {
            rules: &keyboard.xkb_rules,
            model: &keyboard.xkb_model,
            layout: &keyboard.xkb_layout,
            variant: &keyboard.xkb_variant,
            options: Some(keyboard.xkb_options_string()),
        },
        config.input.keyboard.repeat.delay_ms.into(),
        config.input.keyboard.repeat.rate.into(),
    )?;
    // The same keymap as text, for the browser process, which has its own
    // layout engine and no fd. Compiled here because Smithay only exposes the
    // seat's keymap later, after the chrome socket accepts connections. See
    // `keymap`.
    let keymap = compiled_keymap(keyboard)?;
    // Resolve keybindings on it. Fatal at startup like the keymap, so no
    // binding silently does nothing. A reload refuses instead; see
    // `rebind_the_keys`.
    let keys = shell_config::keys(keyboard)?;
    // Kept only now that its keymaps have compiled.
    if let Some(kept) = kept {
        kept_config::keep(kept, &written);
    }
    seat.add_pointer();
    // Always, so a client with touch support finds it before the first
    // finger; a client without it gets the pointer (see `touch`).
    seat.add_touch();
    let _pointer_gestures =
        smithay::wayland::pointer_gestures::PointerGesturesState::new::<DomicileCompositor>(&dh);

    // Advertise an output per described display, or one following Domicile's
    // window. Some clients (e.g. weston-terminal) wait for a `wl_output` before
    // mapping, so do this before opening the socket.
    let output_manager_state = OutputManagerState::new_with_xdg_output::<DomicileCompositor>(&dh);
    let screens = screens_at_startup(&config);
    let cast_screens = screens.cast_screens();
    let outputs: Vec<LiveOutput> = screens
        .outputs()
        .map(|advertised| advertise_output(&dh, advertised))
        .collect();

    // Bind the Wayland socket before anything can spawn a client. A chrome may
    // send `spawn` as soon as it connects, and the client needs our display
    // name. The event loop source is added later.
    //
    // A compositor that replaces one that crashed binds the same name, so a
    // client that reconnects finds it, and launches again the clients the
    // crash took. See `launches`.
    let left = arguments
        .launches
        .as_deref()
        .map(|path| launches::left(path, launches::started))
        .unwrap_or_default();
    let source = match left
        .wayland_display
        .as_deref()
        .map(ListeningSocketSource::with_name)
    {
        Some(Ok(source)) => source,
        Some(Err(err)) => {
            tracing::error!(%err, "the last compositor's display would not bind; reconnecting clients will not find this one");
            ListeningSocketSource::new_auto()?
        }
        None => ListeningSocketSource::new_auto()?,
    };
    let socket_name = source.socket_name().to_os_string();
    let launched = arguments.launches.clone().map(|path| {
        Arc::new(launches::Launches::new(
            path,
            socket_name.to_string_lossy().into_owned(),
            left.startup_ran,
        ))
    });
    // A second socket for the chrome, which identifies it; see
    // `ClientState::is_chrome`.
    let chrome_socket_name = chrome_display(&socket_name);
    let chrome_source = ListeningSocketSource::with_name(&chrome_socket_name)?;
    // One line each, so scripts can match each display separately.
    info!(
        display = ?socket_name,
        "domicile-compositor: apps connect here (WAYLAND_DISPLAY)"
    );
    debug!(
        display = ?chrome_socket_name,
        "domicile-compositor: the chrome connects here (WAYLAND_DISPLAY)"
    );

    // Chrome requests to the Wayland thread.
    let (request_tx, request_rx) = channel::<ClientRequest>();
    // Cast and shot requests from any thread, such as the portals'.
    let (cast_requests, heard_cast_requests) = channel::<domicile_casting::Request>();
    // Passphrase verdicts from the checking thread.
    let (verdicts, heard_verdicts) = channel::<Verdict>();

    // Whether this desk queues behind its host's bus names. See `bus_names`.
    let in_a_window = bus_names::in_a_window(std::env::var_os("WAYLAND_DISPLAY").as_deref());
    // Notifications, from the bus and from the portal. Published once the hub
    // exists. See `notifications`.
    let notification_server = notifications::serve(
        data_dirs(&domicile_xdg::base_dirs::process_env),
        config.theme.icon_theme.clone(),
        {
            let display = socket_name.clone();
            let scoped = arguments.scope_clients;
            let launched = launched.clone();
            Box::new(move |command, token| {
                start_client(
                    command,
                    &display,
                    scoped,
                    child_nice,
                    Some(token),
                    launched.as_ref(),
                )
            })
        },
        in_a_window,
    );
    // State shared by the Wayland thread and chrome connections.
    let (hub, outbound_rx) = ChromeHub::new(
        request_tx,
        config.output.max_scale,
        socket_name.clone(),
        child_nice,
        // Start before any client is spawned: an app asking for a color scheme
        // before the bus name is taken would get another backend's answer and
        // never ask again.
        portals::serve(
            domicile_portal_settings::Settings::from(&config),
            config.lockdown.clone(),
            &socket_name.to_string_lossy(),
            in_a_window,
            notification_server.clone(),
            {
                let display = socket_name.clone();
                let scoped = arguments.scope_clients;
                let launched = launched.clone();
                move |command| {
                    start_client(
                        command,
                        &display,
                        scoped,
                        child_nice,
                        None,
                        launched.as_ref(),
                    )
                }
            },
            portals::ScreenCasting {
                casting: domicile_casting::Casting::new(cast_requests.clone()),
                grants: domicile_xdg::base_dirs::domicile_state(
                    &domicile_xdg::base_dirs::process_env,
                )
                .map(|directory| directory.join("screen-cast-grants.v2.json")),
            },
        ),
    );
    // Before any chrome connects, so a page that asks hears them at once and
    // there is none to tell.
    let _ = hub.keymaps.list(Listed {
        keymaps: listed_keymaps(&keymaps),
        active: keyboard.name.clone(),
    });
    // Before any chrome connects, so the handshake carries the desktop.
    {
        let mut host = hub.host.lock().unwrap();
        host.desktop
            .describe_displays(screens.outputs().map(Advertised::described).collect());
        host.desktop
            .describe_monitors(screens.outputs().map(Advertised::monitor).collect());
        hub.portals
            .displays(screens.outputs().map(Zone::from).collect());
        // The keymap, for the browser process to decode keys. Outside ChromeOS
        // nothing else gives Chromium's layout engine one. See `keymap`.
        host.desktop.set_keymap(keymap);
        // Keybindings and the shell's options, so a reloaded page gets them
        // again.
        hand_over_the_shell_config(&mut host, keys, shell_config::options(&config));
        // Extensions, which the browser process installs. See
        // `docs/architecture/EXTENSIONS.md`.
        hand_over_the_extensions(&mut host, &config.extensions);
        // Browser profiles, which the browser process opens pages in. See
        // `docs/architecture/BROWSER-PROFILES.md`.
        hand_over_the_browser_profiles(&mut host, &config.browser);
        // Sites the browser draws dark while the theme is dark.
        host.desktop.set_force_dark(config.theme.force_dark.clone());
        // Whether and in which languages the browser checks spelling.
        host.desktop.set_spellcheck(
            config.spellcheck.enabled,
            config.spellcheck.languages.clone(),
        );
        // The theme, so the page paints correctly the first time. Set, not
        // `take_up_the_theme`, since there is nobody to broadcast to yet.
        host.desktop.set_theme(config.theme.mode);
        host.desktop.set_windows_theme(config.theme.mode);
        // The rest of the config's look, which the shell follows as the
        // settings portal's clients do.
        host.desktop.set_appearance(shell_appearance(&config.theme));
    }
    // The system tray, published through the hub. Start with an empty tray so a
    // desktop without a session bus still reports one. See `tray`.
    hub.host.lock().unwrap().desktop.set_tray(Vec::new());
    let publishing = Arc::clone(&hub);
    if hub.log_filter.set(log_filter).is_err() {
        unreachable!("the log filter is set once, here");
    }
    let _ = hub.tray.set(tray::serve(
        data_dirs(&domicile_xdg::base_dirs::process_env),
        config.theme.icon_theme.clone(),
        in_a_window,
        move |items| {
            // Release the host before broadcasting.
            let told = publishing.host.lock().unwrap().desktop.set_tray(items);
            if let Some(message) = told {
                publishing.broadcast(message);
            }
        },
    ));
    // Notifications, published like the tray. Listening publishes the current
    // list. See `notifications`.
    let publishing = Arc::clone(&hub);
    notification_server.listen(move |items| {
        let told = publishing
            .host
            .lock()
            .unwrap()
            .desktop
            .set_notifications(items);
        if let Some(message) = told {
            publishing.broadcast(message);
        }
    });
    let _ = hub.notifications.set(notification_server);
    // Portal dialogs, published like notifications, starting empty. A dialog
    // asked for while no chrome is connected is refused; its `parent_window`
    // resolves through the `xdg_foreign` exports. See `portals`.
    hub.host
        .lock()
        .unwrap()
        .desktop
        .set_portal_requests(Vec::new(), Vec::new());
    // `domicile --agents-full-control`, from the command line that started
    // the desk: the shell is told before any chrome connects, so it is never
    // on unseen. The first stop of an agent ends it, for this compositor and
    // any that replaces it after a crash.
    match &arguments.agents_full_control {
        Some(ended) if ended.exists() => {
            info!(
                "agents ask again: an agent was stopped earlier this run (--agents-full-control)"
            );
        }
        Some(ended) => {
            warn!("agents have full control: every agent that asks is let in without the dialog (--agents-full-control)");
            let ended = ended.clone();
            hub.portals.agents().give_full_control(move || {
                if let Err(why) = std::fs::write(&ended, "") {
                    error!(path = %ended.display(), %why, "could not note that full control ended: a compositor that replaces this one will give it again");
                }
            });
            // No chrome is connected yet to tell.
            let _ = hub
                .host
                .lock()
                .unwrap()
                .desktop
                .set_agents_full_control(true);
        }
        None => {}
    }
    let publishing = Arc::clone(&hub);
    let asking = Arc::clone(&hub);
    let resolving = Arc::clone(&hub);
    hub.portals.listen(
        move |items, capturing| {
            // A stop that ends full control also ends the agent's session,
            // which is told here, so the bar drops its pill with it.
            let full_control = publishing.portals.agents().has_full_control();
            let mut host = publishing.host.lock().unwrap();
            let ended = host.desktop.set_agents_full_control(full_control);
            let told = host.desktop.set_portal_requests(items, capturing).or(ended);
            drop(host);
            if let Some(message) = told {
                publishing.broadcast(message);
            }
        },
        move || !asking.chromes.lock().unwrap().is_empty(),
        move |parent_window| {
            resolving
                .host
                .lock()
                .unwrap()
                .windows
                .exports()
                .parent_window_app(parent_window)
        },
    );
    // Portal idle inhibitors, to the Wayland thread's idle clock.
    let waking = Arc::clone(&hub);
    hub.portals.hold_idle_through(move |by| {
        waking.send_request(ClientRequest::HeldAwakeByThePortal { by });
    });
    // Each agent's seat ends with its session.
    let leaving = Arc::clone(&hub);
    hub.portals.when_agents_leave(move |session| {
        leaving.send_request(ClientRequest::AgentGone { session });
    });
    // Agents using the desktop hold it awake too.
    let using = Arc::clone(&hub);
    hub.portals.when_agents_are_in(move |any| {
        using.send_request(ClientRequest::AgentsAreIn { any });
    });
    // A screen reader's keys, which the engine reads. Served once the state is
    // whole, and only if the config says so.
    let telling = Arc::clone(&hub);
    let screen_reader_keys = screen_reader_keys::ScreenReaderKeys::new(in_a_window, move |grabs| {
        telling.broadcast(grabs)
    });
    // Browsers' screen wake locks, to the same clock.
    let waking = Arc::clone(&hub);
    screen_saver::serve(in_a_window, move |by, change| {
        waking.send_request(ClientRequest::HeldAwakeByTheScreenSaver { by, change });
    });
    // The chords applications hold, which ride on the portal requests.
    let publishing = Arc::clone(&hub);
    hub.portals.listen_for_shortcuts(move |shortcuts| {
        let told = publishing
            .host
            .lock()
            .unwrap()
            .desktop
            .set_global_shortcuts(shortcuts);
        if let Some(message) = told {
            publishing.broadcast(message);
        }
    });
    // The Wallpaper portal's pictures ride with the dialogs. See `portals`.
    let showing = Arc::clone(&hub);
    hub.portals.show_wallpaper(move |wallpaper| {
        let told = showing
            .host
            .lock()
            .unwrap()
            .desktop
            .set_portal_wallpaper(wallpaper);
        if let Some(message) = told {
            showing.broadcast(message);
        }
    });
    // A machine without libpam, or a uid with no user, is fatal: a desktop
    // that cannot lock fails open. A missing service is not; see
    // `pam::Pam::undeclared`.
    //
    // Verdicts come back to this loop; see `heard_the_verdict`.
    let pam_confdir = arguments
        .pam_confdir
        .clone()
        .unwrap_or_else(|| PathBuf::from(pam::SERVICES));
    let verifier = pam::for_the_desk(config.lock.service(), &pam_confdir)?;
    let checks_passphrases = verifier.checks_passphrases();
    let lock = Lock::held_by(Box::new(verifier), move |verdict| {
        verdicts
            .send(verdict)
            .expect("the loop that hears a verdict outlives the lock that asked for one")
    });
    let lock = match kept_lock {
        Some((keeper, starts)) => {
            if let Starts::Unknown(why) = &starts {
                error!(%why, "could not hear whether this desktop was locked, so it starts locked");
            }
            if starts.locked() {
                info!("this desktop starts locked, as the last compositor left it");
            }
            lock.kept_by(keeper, starts.locked())
        }
        None => lock,
    };
    // Such a desk does not lock (see `Lock::shut`), unless it already is. Tell the person, not
    // only the log.
    if !checks_passphrases && !lock.locked() {
        hub.notifications
            .get()
            .expect("the notification server is handed to the hub before the lock is made")
            .warn_that_the_desk_does_not_lock();
    }
    // Give chrome connections the lock state (see `answer_on_the_connection`).
    // Before any connects: a desk that starts locked refuses from the first.
    hub.lock
        .set(lock.seen())
        .expect("the lock is handed to the hub once, at startup");

    // Bind here so a failure ends the run. Nothing can connect yet: the shell
    // waits for the session document, published much later.
    let chrome_listener = bind_chrome_socket(&arguments.chrome_socket)?;
    // Warn if no page connects. Otherwise a desktop with no chrome is just a
    // blank window with healthy-looking logs. Only this side can tell "not yet"
    // from "never". See `domicile_launch::handshake`.
    //
    // Only when `--expect-a-page` is set. Engine spike harnesses use their own
    // `file://` page and never connect here.
    let handshake = Arc::new(Handshake::new());
    {
        let handshake = handshake.clone();
        let socket = arguments.chrome_socket.clone();
        let expected = arguments.expect_a_page;
        thread::spawn(move || {
            thread::sleep(WAIT_FOR_A_PAGE);
            if let Some(said) = silence(expected, handshake.heard(), &socket, WAIT_FOR_A_PAGE) {
                tracing::error!("{said}");
            }
        });
    }
    {
        let hub = hub.clone();
        let handshake = handshake.clone();
        thread::spawn(move || serve_chrome(hub, chrome_listener, handshake));
    }

    {
        let hub = hub.clone();
        thread::spawn(move || serve_outbound(hub, outbound_rx));
    }

    // The renderer imports client dmabufs and reads back shm buffers, which is
    // how client frames reach the engine. Without one no window shows: EGL or
    // the graphics driver did not load, as when the driver needs a newer glibc
    // than Domicile's. That is a bug, so it is an error and the person is told.
    // The dmabuf global is not advertised.
    let graphics = match abilities_asked.and_then(Asking::answer) {
        Ok(abilities) => Some(Graphics::new(abilities)),
        Err(err) => {
            tracing::error!(
                %err,
                "no EGL renderer, so no app window can be shown; the graphics driver's own \
                 error is above"
            );
            hub.notifications
                .get()
                .expect("the notification server is handed to the hub before the renderer starts")
                .warn_that_the_renderer_failed();
            None
        }
    };
    let abilities = graphics.as_ref().map(Graphics::abilities);

    // Casts allocate dmabufs on the render node, through their own libgbm.
    let casting_gpu = abilities
        .filter(|abilities| abilities.allocates)
        .and_then(|abilities| {
            let node = abilities.node.clone()?;
            let drawn = abilities.drawn();
            Some(casting::Gpu::new(node, |fourcc| {
                render_modifiers(&drawn, fourcc)
            }))
        });
    // News from the PipeWire thread.
    let (cast_news, heard_cast_news) = channel::<casting::ToWayland>();
    // Requests for the casts Wayland capture clients take.
    let (screen_copy_requests, heard_screen_copy_requests) = channel::<casting::ToPipewire>();

    // An engine on the CPU shows only 8-bit frames from memory.
    let shm_formats = abilities
        .filter(|_| !arguments.software_compositing)
        .map(Abilities::shm)
        .unwrap_or_default();

    let mut dmabuf_state = DmabufState::new();
    // An engine on the CPU shows no dmabuf, so clients are offered only
    // `wl_shm`. Mesa then draws GL clients in memory too.
    let dmabuf_global = abilities
        .filter(|_| !arguments.software_compositing)
        .map(|abilities| advertise_dmabuf(&mut dmabuf_state, &dh, abilities));

    // Load the engine if asked. Failure is fatal and names the library:
    // `dlopen` only keeps `cargo build` from needing Chromium, not a license to
    // run without it.
    //
    // Without `--engine-socket` no client window can be shown. That is valid
    // (the e2e checks drive the chrome, input and displays without a
    // Chromium build), but it is logged.
    let engine = match arguments.engine_socket.as_deref() {
        Some(socket) => {
            let session = EngineSession::load(socket)?;
            session.configure_input(&config.input);
            thread_priority::raise_the_engine_thread();
            Some(session)
        }
        None => {
            error!(
                "no --engine-socket, so no client window will be shown: the engine is what puts \
                 one on the page and the copy path that used to draw them here is gone. The \
                 chrome, input and the desktop all work as before"
            );
            None
        }
    };

    // Vendor names for monitors. Without the table, monitors use their EDID
    // codes (`DEL`), which works but is logged once so the short names are
    // explained.
    let vendors = match pnp_ids::read_the_table() {
        Ok(vendors) => vendors,
        Err(why) => {
            warn!(
                %why,
                "monitors will be named the way their EDID spells them — `DEL DELL U3219Q \
                 1234567` rather than `Dell Inc. DELL U3219Q 1234567`. An output.profiles \
                 entry matches either spelling, so a profile written against either one \
                 still applies; set DOMICILE_PNP_IDS to a copy of hwdata's table to get the \
                 longer one back"
            );
            pnp_ids::Vendors::none()
        }
    };

    let dialed = engine.as_ref().and_then(EngineSession::browser_pid);
    let state = DomicileCompositor {
        compositor_state: CompositorState::new::<DomicileCompositor>(&dh),
        xdg_shell_state: XdgShellState::new_with_capabilities::<DomicileCompositor>(
            &dh,
            // No window menu: nothing answers `show_window_menu`.
            [
                WmCapabilities::Maximize,
                WmCapabilities::Fullscreen,
                WmCapabilities::Minimize,
            ],
        ),
        xdg_activation_state: XdgActivationState::new::<DomicileCompositor>(&dh),
        _kept: KeptGlobals {
            _xdg_decoration: XdgDecorationState::new::<DomicileCompositor>(&dh),
            _output_manager: output_manager_state,
            _cursor_shape: CursorShapeManagerState::new::<DomicileCompositor>(&dh),
            _relative_pointer: RelativePointerManagerState::new::<DomicileCompositor>(&dh),
            _pointer_constraints: PointerConstraintsState::new::<DomicileCompositor>(&dh),
        },
        kde_decoration_state: KdeDecorationState::new::<DomicileCompositor>(
            &dh,
            KdeDefaultMode::Server,
        ),
        keyboard_shortcuts_inhibit_state: KeyboardShortcutsInhibitState::new::<DomicileCompositor>(
            &dh,
        ),
        shm_state: ShmState::new::<DomicileCompositor>(&dh, shm_formats),
        seat_state,
        selections: selections::Selections {
            data_device: data_device_state,
            primary: primary_selection_state,
            ext_data_control: ext_data_control_state,
            wlr_data_control: wlr_data_control_state,
            history: History::default(),
            copying: [Vec::new(), Vec::new()],
            holding: [None, None],
            replaced: [0, 0],
            transfers: Transfers::default(),
            copier: selections::Copier::default(),
            holder: [None, None],
            accepted: None,
            primary_is_secret: false,
            primary_offers: HashSet::new(),
            client_left: Arc::default(),
        },
        page_drag: page_drag::PageDrag::default(),
        window_drag: window_drag::WindowDrag::default(),
        display_handle: dh.clone(),
        seat,
        outputs,
        bound_outputs: Vec::new(),
        config: ConfigStore::new(written),
        keymaps,
        engine_displays: Vec::new(),
        display_overrides: Vec::new(),
        virtual_displays: Vec::new(),
        vendors,
        text_input,
        browser_ime: Default::default(),
        screen_keyboard: None,
        dmabuf_state,
        dmabuf_global,
        graphics,
        hub,
        scope_clients: arguments.scope_clients,
        launched: launched.clone(),
        electron_entries: arguments.electron_entries.clone(),
        toplevels: Vec::new(),
        app_bounds: HashMap::new(),
        app_zoom: HashMap::new(),
        gamma: Default::default(),
        display_colors: color_management::DisplayColors::default(),
        held_frames: HeldFrames::new(),
        first_boxes: FirstBoxes::new(),
        suspended: HashSet::new(),
        presentations: Presentations::new(),
        frame_pacing: frame_pacing::FramePacing {
            callbacks: FrameCallbacks::new(),
            deadline_armed: false,
            undrawn: Vec::new(),
            clock: Clock::new(),
        },
        popups: Vec::new(),
        grabbing: Vec::new(),
        pressed_in: None,
        subsurfaces: Vec::new(),
        next_subsurface: 0,
        synced_moves: Default::default(),
        waiting_commits: Default::default(),
        pointer: Default::default(),
        agent_seats: Default::default(),
        pinch: None,
        swipe: None,
        touches: None,
        touch_clients: touch::TouchClients::default(),
        captures: None,
        start: Instant::now(),
        last_commit: None,
        pending_key: None,
        latency_run: Default::default(),
        shm_refused: OncePerWindow::default(),
        kept_frames: HashMap::new(),
        uploads: Uploads::default(),
        software_compositing: arguments.software_compositing,
        engine_takes_input: arguments.engine_takes_input,
        configure_answers: HashMap::new(),
        shown: engine_damage::Shown::default(),
        size_limits: HashMap::new(),
        last_buffers: HashMap::new(),
        unannounced: HashMap::new(),
        by_surface: HashMap::new(),
        first_frame_logged: OncePerWindow::default(),
        probes: Default::default(),
        chrome_toplevel: None,
        chrome_frame_shape: None,
        screens,
        device_pixel_ratio: 1.0,
        modifiers: Held::default(),
        keys_windows_heard: HashSet::new(),
        modifiers_followed: HashMap::new(),
        stop: Arc::new(AtomicBool::new(false)),
        engine,
        // The watch is armed below, and re-armed by `rejoin_the_engine`. The
        // process is the browser dialed, so a page from any other one, after
        // this one died before its own page said hello, is a new engine.
        engine_link: engine_pump::EngineLink {
            process: dialed,
            ..Default::default()
        },
        blanking: blanking::Idling {
            idle: Idle::after(&config.idle, Instant::now()),
            display_sleep: crate::display_sleep::DisplaySleep::default(),
            held_by_portal_apps: Vec::new(),
            held_by_screen_saver: Vec::new(),
            agents_are_in: false,
            // Armed below by `arm_the_idle_clock`, the same path a reload
            // uses.
            clock: None,
            // Armed when a page watches.
            watch_clock: None,
        },
        screen_reader_keys,
        web_agents: crate::web_agents::WebAgents::new({
            let display = socket_name.clone();
            std::sync::Arc::new(move || {
                // Beside the compositor, or from the `PATH`.
                let domicile = std::env::current_exe()
                    .ok()
                    .and_then(|exe| Some(exe.parent()?.join("domicile")))
                    .filter(|binary| binary.exists())
                    .map_or_else(
                        || "domicile".to_string(),
                        |binary| binary.display().to_string(),
                    );
                // Its own name in the journal: what it says is how the relay
                // is going, not the compositor's errors.
                crate::spawning::client_command(
                    &[domicile, "mcp".into(), "--relay".into()],
                    &display,
                    std::env::var_os("LD_LIBRARY_PATH").as_deref(),
                    None,
                    0,
                    None,
                )
                .map(|mut relay| {
                    crate::spawning::own_stream(&mut relay, "domicile-relay");
                    relay
                })
            })
        }),
        // Started below, after the event loop's sources.
        index: None,
        locking: locking::Locking {
            // Built once, never on reload; see the field.
            lock,
            // Taken by `logind::listen`, below.
            sleep_inhibitor: None,
            pam_confdir,
            // Set as it locks, or below if it starts locked.
            keymaps: Vec::new(),
            keymaps_wait: false,
        },
        theme_turnover: Default::default(),
        casting: {
            let mut streams = casting::Streams::new(cast_news, screen_copy_requests, casting_gpu);
            streams.screens(cast_screens, None);
            streams
        },
        hold_deadline: None,
        screencopy: screencopy::ScreenCopy {
            casting: domicile_casting::Casting::new(cast_requests.clone()),
            copies: screencopy::Copies::default(),
        },
        foreign_toplevels,
        compositor_casts: compositor_casts::CompositorCasts {
            deadline: None,
            on_title: dev_switch(|| std::env::var("DOMICILE_CAST_WINDOW").ok())
                .map(|title| (title, domicile_casting::Casting::new(cast_requests.clone()))),
            on_monitor: dev_switch(|| std::env::var("DOMICILE_CAST_MONITOR").ok())
                .map(|name| (name, domicile_casting::Casting::new(cast_requests))),
            test_pattern: dev_switch(|| std::env::var_os("DOMICILE_CAST_TEST_PATTERN"))
                .map(|_| casting::TestPattern::default()),
        },
        loop_handle: event_loop.handle(),
    };

    let mut data = CalloopData { display, state };
    data.state.cast_the_monitor_if_asked();

    // Accept on the sockets bound above.
    let handle = event_loop.handle();
    handle.insert_source(
        Accepting::new(source, Maker::Compositor),
        move |stream, _, data: &mut CalloopData| {
            accept_app_client(
                data.display.handle(),
                stream,
                None,
                Arc::clone(&data.state.selections.client_left),
            );
        },
    )?;
    handle.insert_source(chrome_source, move |stream, _, data: &mut CalloopData| {
        data.display
            .handle()
            .insert_client(stream, Arc::new(ClientState::chrome()))
            .expect("failed to insert the chrome");
    })?;

    // Dispatch Wayland clients from the event loop, then flush.
    let poll_fd = data.display.backend().poll_fd().try_clone_to_owned()?;
    handle.insert_source(
        Generic::new(poll_fd, Interest::READ, Mode::Level),
        |_, _, data: &mut CalloopData| {
            data.display.dispatch_clients(&mut data.state).unwrap();
            data.state.apply_the_waiting_commits();
            // After the dispatch, when dead clients' objects stop being alive.
            // See `let_go_of_what_the_dead_were_holding`.
            data.state.let_go_of_what_the_dead_were_holding();
            data.display.flush_clients().unwrap();
            Ok(PostAction::Continue)
        },
    )?;

    // The engine's fd, in this loop: the library does its work when dispatched,
    // never on its own threads.
    if let Some(session) = data.state.engine.as_ref() {
        data.state.engine_link.source = Some(poll_the_engine(&handle, session.fd())?);
    }

    // Test pattern frames, ten a second. See `cast_the_test_pattern`.
    if data.state.compositor_casts.test_pattern.is_some() {
        handle.insert_source(Timer::immediate(), |_, _, data: &mut CalloopData| {
            data.state.cast_the_test_pattern();
            TimeoutAction::ToDuration(Duration::from_millis(100))
        })?;
    }

    // The latency run's timer.
    //
    // A loop source, not a loop in the commit callback, so clients get releases
    // and frame callbacks between steps. See `step_the_latency`. Only installed
    // when a run is configured.
    if spike_latency_point().is_some() {
        handle.insert_source(Timer::immediate(), |_, _, data: &mut CalloopData| {
            // Re-arm immediately while there is work; calloop still dispatches
            // the other ready sources each turn. Otherwise wait 1 ms to avoid
            // spinning.
            if data.state.step_the_latency() {
                TimeoutAction::ToInstant(Instant::now())
            } else {
                TimeoutAction::ToDuration(Duration::from_millis(1))
            }
        })?;
    }

    // Build the file index from the home directory on a thread at startup, then
    // keep it updated by a watch.
    //
    // Without `HOME`, `search_files` answers nothing.
    match home_directory() {
        Some(home) => {
            let hub = data.state.hub.clone();
            let omit = config.files.omit.clone();
            let (told, heard) = mpsc::channel();
            data.state.index = Some(told.clone());
            thread::spawn(move || {
                let kept = Kept {
                    at: kept_at(),
                    home,
                    mounts: Mounts::real(),
                };
                keep_the_index(kept, omit, (told, heard), |offered| {
                    // Published only for `search_files`; pages get query
                    // results, never the index.
                    *hub.offered.lock().unwrap() = Some(Arc::new(offered));
                });
            });
        }
        None => error!("no HOME in the environment, so there is no home to index"),
    }

    // The idle timer, only if a timeout is configured. The re-arm interval
    // comes from `Idle::next_check`. Shares `arm_the_idle_clock` with reloads,
    // but a failure here is fatal since nothing is running yet.
    data.state.arm_the_idle_clock()?;
    data.state.start_on_the_files_keymaps();
    // A desk that starts locked, before any application asks.
    data.state.tell_the_portal_about_the_screensaver();

    // Emulated input, served on this thread like the engine's, and handed to
    // the portals that take it.
    let (eis, captures) = domicile_eis::serve(&handle)?;
    data.state.captures = Some(captures);
    // The Clipboard portal's requests, handled where the seat lives.
    let (selections, heard_selections) = channel::<Selection>();
    handle.insert_source(heard_selections, |event, _, data: &mut CalloopData| {
        if let ChannelEvent::Msg(selection) = event {
            data.state.select_for_a_portal(selection);
        }
    })?;
    let selections = move |selection| {
        // Fails only once the loop has stopped.
        let _ = selections.send(selection);
    };
    data.state.hub.portals.attach(eis.clone(), selections);
    data.state
        .hub
        .eis
        .set(eis)
        .unwrap_or_else(|_| unreachable!("EIS is served once, at startup"));

    // Chrome requests, handled on the Wayland thread.
    handle.insert_source(request_rx, |event, _, data: &mut CalloopData| {
        if let ChannelEvent::Msg(input) = event {
            data.state.handle_client_request(input);
        }
    })?;

    // Casts, routed and filled on the thread that has the windows.
    handle.insert_source(heard_cast_requests, |event, _, data: &mut CalloopData| {
        if let ChannelEvent::Msg(request) = event {
            data.state.cast_requested(request);
        }
    })?;
    handle.insert_source(heard_cast_news, |event, _, data: &mut CalloopData| {
        if let ChannelEvent::Msg(news) = event {
            data.state.cast_news(news);
        }
    })?;
    handle.insert_source(
        heard_screen_copy_requests,
        |event, _, data: &mut CalloopData| {
            if let ChannelEvent::Msg(request) = event {
                data.state.screen_copy_requested(request);
            }
        },
    )?;

    // Passphrase verdicts, handled on the seat's thread where the lock can
    // open.
    handle.insert_source(heard_verdicts, |event, _, data: &mut CalloopData| {
        if let ChannelEvent::Msg(verdict) = event {
            data.state.heard_the_verdict(verdict);
        }
    })?;

    // Sleep and logind's session lock, which lock the desktop where its lock
    // lives.
    let (logind, heard_logind) = channel::<logind::Logind>();
    handle.insert_source(heard_logind, |event, _, data: &mut CalloopData| {
        if let ChannelEvent::Msg(heard) = event {
            data.state.heard_from_logind(heard);
        }
    })?;
    logind::listen(move |heard| {
        // Fails only once the loop has stopped.
        let _ = logind.send(heard);
    });

    let (system_keyboard, heard_keyboard) = channel::<domicile_config::SystemKeyboard>();
    handle.insert_source(heard_keyboard, |event, _, data: &mut CalloopData| {
        if let ChannelEvent::Msg(keyboard) = event {
            data.state.take_up_the_system_keyboard(keyboard);
        }
    })?;
    system_keyboard::read(move |keyboard| {
        // Fails only once the loop has stopped.
        let _ = system_keyboard.send(keyboard);
    });

    // Watch the config file for reloads.
    //
    // `domicile_config::watch` delivers on a std `mpsc` channel from its own
    // thread; a forwarding thread moves results onto a calloop channel, since
    // the desktop can only change on this thread.
    //
    // A watcher that fails to start is logged and the config stays fixed. No
    // config file means nothing to watch.
    match arguments.config.as_ref() {
        None => debug!("no config file, so the desktop is fixed for this run"),
        Some(path) => match domicile_config::watch(path) {
            Ok(watcher) => {
                let (reload_tx, reload_rx) = channel::<Result<Written, ConfigError>>();
                thread::spawn(move || {
                    // Bind the whole watcher so the closure captures it.
                    // Edition 2021 closures capture only the fields used, so
                    // naming just `watcher.rx` would drop the OS watcher, close
                    // the channel and silently stop reloads. Tested by
                    // `tests/desktop.rs` and `tests/outputs.rs`, among others.
                    let watcher = watcher;
                    // Ends when the watcher is dropped or the event loop is
                    // gone. `watch` sends one result per settled save, so each
                    // is forwarded as it comes.
                    while let Ok(parsed) = watcher.rx.recv() {
                        if reload_tx.send(parsed).is_err() {
                            return;
                        }
                    }
                });
                let kept_config = arguments.kept_config.clone();
                handle.insert_source(reload_rx, move |event, _, data: &mut CalloopData| {
                    let ChannelEvent::Msg(parsed) = event else {
                        return;
                    };
                    // The outgoing config, to compute what changed; see
                    // `Restatement`.
                    let was = data.state.config.current().clone();
                    if let (Some(kept), Ok(written)) = (&kept_config, &parsed) {
                        kept_config::keep_if_it_types(kept, written);
                    }
                    // A config that fails to parse keeps the live one and is
                    // recorded as the last error.
                    let told = data.state.config.last_error().cloned();
                    let applied = data.state.config.apply_watch(parsed);
                    data.state.tell_of_a_config_mistake(told.as_ref(), &applied);
                    if let Err(err) = applied {
                        tracing::error!(%err, "keeping the last config that parsed");
                        return;
                    }
                    let dh = data.display.handle();
                    data.state.take_up_the_changed_config(&dh, &was);
                })?;
            }
            Err(err) => {
                tracing::error!(%err, "not watching the config; its displays are fixed for this run");
            }
        },
    }

    // Publish the session document last. The shell waits for it and treats it
    // as "everything is live", so nothing that can fail may come after it.
    //
    // The sockets were bound earlier, so they are listening when the chrome
    // connects.
    publish(
        &Session {
            protocol: domicile_protocol::PROTOCOL_VERSION,
            chrome_socket: arguments.chrome_socket.clone(),
            wayland_display: socket_name.to_string_lossy().into_owned(),
            chrome_wayland_display: chrome_socket_name.clone(),
        },
        &arguments.session,
    )?;
    // Startup commands, once the desktop is live. Not run on reload, nor by a
    // compositor that replaces one that ran them; see `StartupConfig`.
    if !left.startup_ran {
        for command in &config.startup.commands {
            start_client(
                command,
                &socket_name,
                arguments.scope_clients,
                child_nice,
                None,
                launched.as_ref(),
            );
        }
        if let Some(launched) = &launched {
            launched.startup_ran();
        }
    }
    data.state
        .screen_reader_keys
        .set(config.accessibility.screen_reader_keys);
    data.state.web_agents.set(config.agents.web);
    data.state
        .hub
        .portals
        .agents()
        .allow_debugging(config.agents.debugging);
    for command in &left.lost {
        info!(
            ?command,
            "launching again a client the last compositor's crash took"
        );
        start_client(
            command,
            &socket_name,
            arguments.scope_clients,
            child_nice,
            None,
            launched.as_ref(),
        );
    }

    // Raised last, so the service threads started above stay at the nice
    // value they inherited. Threads this one starts later inherit -8.
    thread_priority::raise_and_say(priority::this_thread(), "wayland");

    // Flush after every loop iteration so events queued while handling input
    // reach clients promptly.
    let stop = data.state.stop.clone();
    let signal = event_loop.get_signal();
    event_loop.run(None, &mut data, move |data| {
        // Before the flush, which delivers the request to the copying client.
        // See `read_what_was_copied`.
        data.state.read_what_was_copied();
        data.state.outlive_the_copier();
        data.state.keep_the_browser_composing();
        let _ = data.display.flush_clients();
        if stop.load(Ordering::SeqCst) {
            signal.stop();
        }
    })?;
    Ok(())
}

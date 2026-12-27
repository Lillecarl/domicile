//! Files, watches, processes, D-Bus, screenshots, shell commands, links, idle
//! watches and holds, the lock's refusals, window states and keymaps for one
//! chrome connection.
//! The compositor takes the screenshots ([`System::screenshotting_with`]),
//! sets window states ([`System::setting_window_states_with`]), adds virtual
//! monitors ([`System::adding_virtual_monitors_with`]), shares the
//! shell commands ([`System::sharing_shell_commands`]), the pages that open
//! links ([`System::sharing_links`]), idle watches
//! ([`System::sharing_idle_watches`]), idle holds
//! ([`System::sharing_idle_holds`]), whether the monitors sleep
//! ([`System::sharing_displays_asleep`]) and window requests
//! ([`System::sharing_window_requests`]) between connections, sends the
//! refusals ([`System::sharing_unlock_refusals`]), lists the keymaps
//! ([`System::sharing_keymaps`]) and switches them
//! ([`System::selecting_keymaps_with`]).
//!
//! [`System::handle`] runs a `ChromeMessage::SystemRequest` and sends every
//! answer through the callback it was built with. Nothing here blocks the
//! caller: file calls run on a thread each, and a process has threads for its
//! output and its exit. The lock is the compositor's to check before calling;
//! [`reach`] tells it what a request touches. See
//! `docs/SHELL-SYSTEM-ACCESS.md`.

use std::collections::hash_map::Entry;
use std::collections::HashMap;
use std::ffi::OsString;
use std::fs::{File, Permissions};
use std::future::poll_fn;
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::os::fd::{AsFd, OwnedFd};
use std::os::unix::process::ExitStatusExt;
use std::path::{Component, Path, PathBuf};
use std::pin::Pin;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::task::{Poll, Waker};
use std::thread::{self, ThreadId};
use std::time::{Duration, UNIX_EPOCH};

use domicile_protocol::{
    named_window, AgentReach, Bus, DirEntry, FileType, FilledPassword, FilledUsername, HostMessage,
    InhibitorAction, KeymapChoice, KnownAgents, PointerInput, PreviewedWindow, Scale,
    ScriptedRecording, Signal, Stream, SystemEnd, SystemError, SystemErrorKind, SystemEvent,
    SystemReply, SystemRequest, TextField, WindowState,
};
use domicile_xdg::base_dirs::{domicile_state, process_env};
use domicile_xdg::opening::Places;
use notify::{EventKindMask, RecursiveMode, Watcher};
use serde::Deserialize;
use zbus::export::futures_core::Stream as _;
use zbus::export::ordered_stream::OrderedStreamExt;
use zbus::names::BusName;
use zbus::{
    message, Connection, DBusError, MatchRule, Message, MessageStream, OwnedMatchRule, Signature,
    Structure,
};

use crate::bells::Bells;
use crate::dbus_json::{self, NotABody};
use crate::desk_apps;
use crate::device_changes::{self, DeviceWatch};
use crate::displays_asleep::{self, DisplaysAsleep};
use crate::fanout::Listener;
use crate::idle_holds::{self, IdleHolds};
use crate::idle_watches::{IdleWatches, Mark};
use crate::keymaps::Keymaps;
use crate::links::{claimable, Links};
use crate::lock_screen_readouts::is_a_readout;
use crate::open_files;
use crate::priority;
use crate::screen_keyboard::{self, Claim, ScreenKeyboard, Type, Typed};
use crate::sessions;
use crate::shell_commands::{Heard, Sent, ShellCommands};
use crate::terminals;
use crate::unlock_refusals::UnlockRefusals;
use crate::white_point::{white_point, WhitePoint, NEUTRAL, WARMEST};
use crate::window_requests::WindowRequests;
use crate::AppId;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;

/// How much of a process's output one event carries at most.
const CHUNK: usize = 64 * 1024;

/// How long a D-Bus match waits before it tries again to join a bus that
/// closed, doubling each time up to the longest.
const FIRST_REJOIN: Duration = Duration::from_secs(1);
const LAST_REJOIN: Duration = Duration::from_secs(60);

/// Where answers go.
type Tell = Arc<dyn Fn(HostMessage) + Send + Sync>;

/// Variables to set, or with `None` to remove, in every process's environment.
pub type Environment = Vec<(OsString, Option<OsString>)>;

/// Variables read anew for each process, after the fixed [`Environment`]: a
/// setting a config reload can change.
type LiveEnvironment = Arc<dyn Fn() -> Environment + Send + Sync>;

/// The environment the desk's processes start in: this process's, changed by
/// a fixed [`Environment`] and then a [`LiveEnvironment`].
struct StartEnvironment {
    fixed: Environment,
    live: Option<LiveEnvironment>,
}

impl StartEnvironment {
    /// The changes to this process's environment, in order: the fixed ones,
    /// then the live ones as they are now.
    fn changes(&self) -> Environment {
        let live = self.live.as_ref().map(|live| live()).unwrap_or_default();
        self.fixed.iter().cloned().chain(live).collect()
    }
}

/// The calls one chrome connection has running.
///
/// Dropping it kills its processes and ends its watches, so a page that goes
/// away leaves nothing behind.
pub struct System {
    home: PathBuf,
    /// See [`System::with_live_environment`].
    environment: StartEnvironment,
    /// What processes start at, rather than the spawning thread's nice
    /// value; see [`crate::priority::starting_at`].
    nice: i32,
    tell: Tell,
    running: Arc<Mutex<HashMap<u32, Running>>>,
    connect: Connect,
    calls: Arc<Calls>,
    /// Takes screenshots; `None` on a system that takes none.
    screenshot: Option<Screenshot>,
    /// Records the screen; `None` on a system that records nothing.
    screen_record: Option<ScreenRecord>,
    /// Draws window previews; `None` on a system that draws none.
    preview: Option<Preview>,
    /// Finds and fills login forms; `None` on a system that reaches no apps.
    logins: Option<Arc<dyn Logins>>,
    /// The pages that hear a `SystemRequest::SendShell`.
    shell_commands: ShellCommands,
    /// The pages that open links, by scheme.
    links: Links,
    /// The pages watching for the desk to go idle.
    idle_watches: IdleWatches,
    /// What holds the desktop awake, and the pages that hear it change.
    idle_holds: IdleHolds,
    /// Whether every monitor sleeps on demand, and the pages that hear it
    /// change.
    displays_asleep: DisplaysAsleep,
    /// The pages that hear the lock refuse a passphrase.
    unlock_refusals: UnlockRefusals,
    /// Sets a window's states; `None` on a system that sets none.
    set_window_states: Option<SetWindowStates>,
    /// The pages that hear a client's window requests.
    window_requests: WindowRequests,
    bells: Bells,
    /// The keymaps, and the pages that hear them change.
    keymaps: Keymaps,
    /// Switches the keymap; `None` on a system that switches none.
    select_keymap: Option<SelectKeymap>,
    /// The pages that are the on-screen keyboard, and the editor they type
    /// into.
    screen_keyboard: ScreenKeyboard,
    /// Takes the seat's input method for the keyboard; `None` on a system
    /// that has no keyboard.
    claim_screen_keyboard: Option<Claim>,
    /// Types what the keyboard sends; `None` on a system that has no keyboard.
    type_on_screen: Option<Type>,
    /// Acts on the keyboard window's shortcuts inhibitor; `None` on a system
    /// that has none.
    shortcuts_inhibitor: Option<ShortcutsInhibitor>,
    /// Adds virtual monitors; `None` on a system that adds none.
    add_virtual_monitor: Option<AddVirtualMonitor>,
    /// Lends the user's pointer; `None` on a system that lends none.
    lend_pointer: Option<LendPointer>,
    /// Lets agents in; `None` on a system that lets none in.
    agents: Option<Arc<dyn Agents>>,
    /// Sets every monitor's white point; `None` on a system that sets none.
    set_white_point: Option<SetWhitePoint>,
    /// Turns the monitors off and on; `None` on a system that powers none.
    power_displays: Option<PowerDisplays>,
}

/// The most pixels a virtual monitor has across or down: past any real one,
/// and as many as a GPU draws. The desk's coordinates hold many this wide.
const WIDEST_MONITOR: u32 = 16_384;

/// The most a virtual monitor refreshes, in thousandths of a hertz: past any
/// real one.
const FASTEST_MONITOR: u32 = 1_000_000;

/// Whether a monitor can have `size` in pixels and refresh at `refresh_mhz`.
fn is_a_monitors(size: (u32, u32), refresh_mhz: u32) -> bool {
    let measures = 1..=WIDEST_MONITOR;
    measures.contains(&size.0) && measures.contains(&size.1) && refresh_mhz <= FASTEST_MONITOR
}

/// Adds a virtual monitor. See [`SystemRequest::VirtualMonitor`].
pub type AddVirtualMonitor =
    Arc<dyn Fn(VirtualMonitor) -> Result<AddedMonitor, SystemError> + Send + Sync>;

/// A virtual monitor a page asked for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VirtualMonitor {
    pub name: String,
    /// Its mode, in pixels.
    pub size: (u32, u32),
    pub refresh_mhz: u32,
    pub scale: Scale,
}

/// A virtual monitor that was added.
pub struct AddedMonitor {
    /// Its `wl_output` name.
    pub output: String,
    /// Removes the monitor when dropped.
    pub lease: Box<dyn MonitorLease>,
}

/// Lends the user's pointer to a page. See [`SystemRequest::ScreenPointer`].
pub type LendPointer = Arc<dyn Fn() -> Result<Box<dyn PointerLease>, SystemError> + Send + Sync>;

/// The user's pointer, lent to a page. Dropping it lets go of every button it
/// holds.
pub trait PointerLease: Send {
    /// Sends `input`, in order. See [`SystemRequest::ScreenPointerInput`].
    fn send(&self, input: &[PointerInput]);
}

/// A page's hold on its virtual monitor, which removes it when dropped.
pub trait MonitorLease: Send {
    /// Gives the monitor a new mode. See
    /// [`SystemRequest::ResizeVirtualMonitor`].
    fn resize(&self, size: (u32, u32), refresh_mhz: u32, scale: Scale);
}

/// Why a system with no [`Agents`] refuses one.
fn fills_no_logins() -> SystemError {
    SystemError {
        kind: SystemErrorKind::Other,
        message: "this desktop fills no logins".into(),
    }
}

fn no_agents() -> SystemError {
    SystemError {
        kind: SystemErrorKind::Other,
        message: "this desktop lets in no agents".into(),
    }
}

/// An agent asking to be let in, as [`SystemRequest::Agent`] says.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct AskingAgent {
    pub name: String,
    pub sign_in: Option<String>,
}

impl From<&str> for AskingAgent {
    /// One on this computer, which never signs in.
    fn from(name: &str) -> AskingAgent {
        AskingAgent {
            name: name.to_string(),
            sign_in: None,
        }
    }
}

/// The agents the desk lets in. See `docs/AGENTS.md`.
pub trait Agents: Send + Sync {
    /// Asks the user whether `agent` may see and use the desk, unless
    /// it is remembered, and lists it while it may. Blocks while the user
    /// decides. `debugging` lets it in to drive pages over DevTools. See
    /// [`SystemRequest::Agent`].
    fn let_in(
        &self,
        agent: AskingAgent,
        debugging: bool,
        told: AgentTold,
    ) -> Result<LetIn, SystemError>;
    /// The agents let in now and those remembered. See
    /// [`SystemRequest::Agents`].
    fn known(&self) -> KnownAgents;
    /// Ends agent session `session`, as the shell's stop does.
    fn stop(&self, session: u32) -> Result<(), SystemError>;
    /// Makes the remembered agent `agent` ask again next time.
    fn forget(&self, agent: &str) -> Result<(), SystemError>;
}

/// How an agent let in hears what the user does to it.
pub struct AgentTold {
    /// Runs once when the user stops it.
    pub stopped: AgentStopped,
    /// Runs each time the user changes what it may reach.
    pub changed: AgentChanged,
}

/// Runs once when the user stops an agent.
pub type AgentStopped = Box<dyn FnOnce() + Send>;

/// Runs each time the user changes what an agent may reach.
pub type AgentChanged = Box<dyn Fn(AgentReach) + Send + Sync>;

/// An agent the user let in.
pub struct LetIn {
    pub reach: AgentReach,
    /// Its session's id, which its input names to reach its own seat.
    pub session: u32,
    pub lease: Box<dyn AgentLease>,
}

/// A page's hold on the agent it let in, which takes it off the shell's list
/// when dropped.
pub trait AgentLease: Send {
    /// Lists `said` as what the agent did last. See
    /// [`SystemRequest::AgentDid`].
    fn did(&self, said: String);
}

/// Switches every keyboard to the keymap a page chose.
pub type SelectKeymap = Arc<dyn Fn(KeymapChoice) -> Result<(), SystemError> + Send + Sync>;

/// Activates, deactivates or toggles the shortcuts inhibitor of the window
/// with the keyboard.
pub type ShortcutsInhibitor = Arc<dyn Fn(InhibitorAction) -> Result<(), SystemError> + Send + Sync>;

/// Replaces the states the shell set on a window.
pub type SetWindowStates =
    Arc<dyn Fn(AppId, Vec<WindowState>) -> Result<(), SystemError> + Send + Sync>;

/// Sets the white point one display draws with, by name, or every display
/// with `None`.
pub type SetWhitePoint =
    Arc<dyn Fn(Option<String>, WhitePoint) -> Result<(), SystemError> + Send + Sync>;

/// Whether the monitors sleep or light. See [`SystemRequest::SleepDisplays`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DisplayPower {
    Asleep,
    Awake,
}

/// Turns one monitor, by name, or every monitor with `None`, off or on.
pub type PowerDisplays =
    Arc<dyn Fn(DisplayPower, Option<String>) -> Result<(), SystemError> + Send + Sync>;

/// Takes a screenshot, into the file if one is given, and returns where it
/// went. Blocks until it is kept, the dialog included.
pub type Screenshot = Arc<dyn Fn(Option<PathBuf>) -> Result<Kept, SystemError> + Send + Sync>;

/// Records what the user picks, or what `scripted` names with no picker,
/// until it is stopped or has recorded its time, and returns the file.
/// Blocks until then, the picker included.
pub type ScreenRecord =
    Arc<dyn Fn(Option<ScriptedRecording>) -> Result<PathBuf, SystemError> + Send + Sync>;

/// Draws a window as it last drew itself, as a `data:` URL of a PNG. Blocks
/// until it is drawn.
pub type Preview = Arc<dyn Fn(PreviewedWindow) -> Result<String, SystemError> + Send + Sync>;

/// Finds and fills the login forms of client windows. Each call blocks until
/// the app answers.
pub trait Logins: Send + Sync {
    /// Where a login goes in the window `app_id`.
    fn form(&self, app_id: &str) -> Result<LoginForm, SystemError>;
    /// Types a login in fields [`Logins::form`] named.
    fn fill(
        &self,
        app_id: &str,
        username: Option<FilledUsername>,
        password: Option<FilledPassword>,
    ) -> Result<(), SystemError>;
}

/// A window's login fields, by their refs. Neither in a window with no form.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LoginForm {
    pub username: Option<String>,
    pub password: Option<String>,
}

/// Where a screenshot went.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Kept {
    /// Saved as this file.
    Saved(PathBuf),
    /// Put on the clipboard (Ctrl+C in the dialog) and not saved.
    Copied,
}

/// How a [`System`] reaches a D-Bus bus.
type Connect = Arc<dyn Fn(Bus) -> zbus::Result<Connection> + Send + Sync>;

/// A call that outlives its reply.
enum Running {
    Process {
        /// The process group, which is the process's own pid.
        group: libc::pid_t,
        /// `None` when the process has no stdin or it was closed.
        stdin: Option<Sender<Vec<u8>>>,
        /// The near end of its terminal, when it runs on one. Dropping the
        /// last copy hangs the terminal up.
        terminal: Option<OwnedFd>,
    },
    Watch(notify::RecommendedWatcher),
    /// A watch of the kernel's device changes, which ends when it drops.
    Devices(DeviceWatch),
    Match(Box<Match>),
    /// The page hears shell commands, the lock's refusals, window requests,
    /// the keymaps, what holds the desktop awake or whether it is idle.
    Listening(Listener),
    /// The page's virtual monitor, removed when this drops.
    VirtualMonitor(Box<dyn MonitorLease>),
    /// The user's pointer, lent to the page; its buttons come up when this
    /// drops.
    Pointer(Box<dyn PointerLease>),
    /// The agent the page let in, taken off the shell's list when this drops.
    Agent(Box<dyn AgentLease>),
}

/// A D-Bus match, on a connection of its own so closing it ends the match.
struct Match {
    bus: Bus,
    connection: Connection,
    rule: OwnedMatchRule,
}

/// The connection each bus's calls share, once one was made.
#[derive(Default)]
struct Calls {
    connections: Mutex<HashMap<Bus, Connection>>,
    /// Ends the threads that hear what is sent to those connections.
    ended: AtomicBool,
    hearing: Mutex<HashMap<ThreadId, Waker>>,
}

/// What [`System::handle`] did with a request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Handled {
    /// Started, answered or applied.
    Done,
    /// It drives an id with nothing running under it: the call already ended,
    /// or never started. Usually a race with an exit, so nothing is sent.
    NothingRunning,
    /// It drives a running id but is malformed: bad base64, or stdin for a
    /// process started without it. Nothing is sent, since only events and the
    /// end may follow a start.
    Malformed,
}

/// What a request touches, for the lock to judge. See `docs/LOCK.md`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reach {
    /// It ends or quiets something already running.
    Stops,
    /// It only reads the kernel's state under `/sys`.
    ReadsTheKernel,
    /// A lock screen's battery, brightness, volume or Bluetooth readout. See
    /// `crate::lock_screen_readouts`.
    Readout,
    /// It only hears what the desktop sends it later.
    Listens,
    /// It arranges windows, as `setAppBounds` does.
    Arranges,
    /// It switches the keymap, as a lock screen's keymap item does.
    Retypes,
    /// It changes the colors every monitor draws, as a night light does.
    Tints,
    /// It turns the monitors off or on.
    Powers,
    /// Anything else.
    Acts,
}

/// What `request` touches.
///
/// A read reaches only the kernel when its path is absolute, under `/sys` and
/// free of `..`. Nothing under `/sys` can be changed by the user, so no symlink
/// can be swapped between this judgment and the read. Any other spelling, such
/// as a symlink in the home that points into `/sys`, is judged
/// [`Reach::Acts`].
///
/// A spawn or D-Bus call is a [`Reach::Readout`] only when it is one of the
/// calls `crate::lock_screen_readouts` lists.
pub fn reach(request: &SystemRequest) -> Reach {
    match request {
        SystemRequest::Unwatch
        | SystemRequest::CloseStdin
        | SystemRequest::Kill { .. }
        | SystemRequest::StopAgent { .. } => Reach::Stops,
        SystemRequest::ReadFile { path, .. }
        | SystemRequest::ReadDir { path }
        | SystemRequest::Stat { path }
        | SystemRequest::Watch { path } => {
            let path = Path::new(path);
            let kernel = path.starts_with("/sys")
                && path
                    .components()
                    .all(|part| !matches!(part, Component::ParentDir));
            match kernel {
                true => Reach::ReadsTheKernel,
                false => Reach::Acts,
            }
        }
        SystemRequest::WatchDevices { .. } => Reach::ReadsTheKernel,
        // They read files anywhere the data directories say.
        SystemRequest::Apps
        | SystemRequest::Openers { .. }
        | SystemRequest::DefaultApps { .. }
        | SystemRequest::AppNames { .. }
        | SystemRequest::Icons { .. }
        | SystemRequest::DeskTerminal => Reach::Acts,
        SystemRequest::Spawn { .. }
        | SystemRequest::DbusCall { .. }
        | SystemRequest::DbusMatch { .. } => match is_a_readout(request) {
            true => Reach::Readout,
            false => Reach::Acts,
        },
        // Answering a command is part of listening for it.
        SystemRequest::ShellCommands { .. }
        | SystemRequest::AnswerShellCommand { .. }
        | SystemRequest::ClaimLinks { .. }
        | SystemRequest::IdleAfter { .. }
        | SystemRequest::IdleBeforeBlanking { .. }
        | SystemRequest::IdleHolds
        | SystemRequest::DisplaysAsleep
        | SystemRequest::UnlockRefusals
        | SystemRequest::WindowRequests
        | SystemRequest::Bells
        | SystemRequest::Keymaps
        | SystemRequest::ScreenKeyboard => Reach::Listens,
        SystemRequest::SetWindowStates { .. } | SystemRequest::ResizeVirtualMonitor { .. } => {
            Reach::Arranges
        }
        // The passphrase is typed on the keyboard while the desk is locked.
        SystemRequest::SelectKeymap { .. }
        | SystemRequest::ScreenKeyboardInput { .. }
        | SystemRequest::ScreenKeyboardKey { .. } => Reach::Retypes,
        // Where keys go, as a focus change is.
        SystemRequest::ShortcutsInhibitor { .. } => Reach::Arranges,
        SystemRequest::SetColorTemperature { .. } => Reach::Tints,
        SystemRequest::SleepDisplays { .. } | SystemRequest::WakeDisplays { .. } => Reach::Powers,
        SystemRequest::WriteFile { .. }
        | SystemRequest::CreateDir { .. }
        | SystemRequest::Stdin { .. }
        | SystemRequest::ResizeTerminal { .. }
        | SystemRequest::Screenshot { .. }
        | SystemRequest::ScreenRecord { .. }
        | SystemRequest::PreviewWindow { .. }
        | SystemRequest::LoginForm { .. }
        | SystemRequest::FillLogin { .. }
        | SystemRequest::SendShell { .. }
        | SystemRequest::CompleteShell { .. }
        | SystemRequest::OpenLink { .. }
        | SystemRequest::VirtualMonitor { .. }
        | SystemRequest::ScreenPointer
        | SystemRequest::ScreenPointerInput { .. }
        | SystemRequest::Agent { .. }
        | SystemRequest::AgentDid { .. }
        | SystemRequest::Agents
        | SystemRequest::ForgetAgent { .. } => Reach::Acts,
    }
}

/// What the page is told when the lock refuses `request`.
///
/// A call that would start something fails with
/// [`SystemErrorKind::Locked`], so the page's promise settles. A call that
/// drives something running gets nothing, since only events and the end may
/// follow a start.
pub fn locked_out(id: u32, request: &SystemRequest) -> Option<HostMessage> {
    match request {
        SystemRequest::ReadFile { .. }
        | SystemRequest::WriteFile { .. }
        | SystemRequest::CreateDir { .. }
        | SystemRequest::ReadDir { .. }
        | SystemRequest::Stat { .. }
        | SystemRequest::Apps
        | SystemRequest::Openers { .. }
        | SystemRequest::DefaultApps { .. }
        | SystemRequest::AppNames { .. }
        | SystemRequest::Icons { .. }
        | SystemRequest::DeskTerminal
        | SystemRequest::Watch { .. }
        | SystemRequest::WatchDevices { .. }
        | SystemRequest::Spawn { .. }
        | SystemRequest::DbusCall { .. }
        | SystemRequest::DbusMatch { .. }
        | SystemRequest::Screenshot { .. }
        | SystemRequest::ScreenRecord { .. }
        | SystemRequest::PreviewWindow { .. }
        | SystemRequest::LoginForm { .. }
        | SystemRequest::FillLogin { .. }
        | SystemRequest::ShellCommands { .. }
        | SystemRequest::AnswerShellCommand { .. }
        | SystemRequest::ClaimLinks { .. }
        | SystemRequest::OpenLink { .. }
        | SystemRequest::IdleAfter { .. }
        | SystemRequest::IdleBeforeBlanking { .. }
        | SystemRequest::IdleHolds
        | SystemRequest::DisplaysAsleep
        | SystemRequest::UnlockRefusals
        | SystemRequest::SendShell { .. }
        | SystemRequest::CompleteShell { .. }
        | SystemRequest::SetWindowStates { .. }
        | SystemRequest::SetColorTemperature { .. }
        | SystemRequest::SleepDisplays { .. }
        | SystemRequest::WakeDisplays { .. }
        | SystemRequest::WindowRequests
        | SystemRequest::Bells
        | SystemRequest::VirtualMonitor { .. }
        | SystemRequest::ScreenPointer
        | SystemRequest::Agent { .. }
        | SystemRequest::Agents
        | SystemRequest::StopAgent { .. }
        | SystemRequest::ForgetAgent { .. }
        | SystemRequest::Keymaps
        | SystemRequest::SelectKeymap { .. }
        | SystemRequest::ScreenKeyboard
        | SystemRequest::ScreenKeyboardInput { .. }
        | SystemRequest::ScreenKeyboardKey { .. }
        | SystemRequest::ShortcutsInhibitor { .. } => Some(refusal(
            id,
            SystemErrorKind::Locked,
            "the desktop is locked",
        )),
        SystemRequest::Unwatch
        | SystemRequest::Stdin { .. }
        | SystemRequest::CloseStdin
        | SystemRequest::ResizeTerminal { .. }
        | SystemRequest::Kill { .. }
        | SystemRequest::ResizeVirtualMonitor { .. }
        | SystemRequest::ScreenPointerInput { .. }
        | SystemRequest::AgentDid { .. } => None,
    }
}

/// What an app connection is told when it asks for more than files,
/// processes and D-Bus, or nothing when it may ask.
///
/// The rest belongs to the window manager, which a Wayland client cannot reach
/// either. See `docs/architecture/APP-MODULES.md`.
pub fn refused_to_an_app(id: u32, request: &SystemRequest) -> Option<HostMessage> {
    match request {
        SystemRequest::ReadFile { .. }
        | SystemRequest::WriteFile { .. }
        | SystemRequest::CreateDir { .. }
        | SystemRequest::ReadDir { .. }
        | SystemRequest::Stat { .. }
        | SystemRequest::Watch { .. }
        | SystemRequest::WatchDevices { .. }
        | SystemRequest::Unwatch
        | SystemRequest::Spawn { .. }
        | SystemRequest::Stdin { .. }
        | SystemRequest::CloseStdin
        | SystemRequest::ResizeTerminal { .. }
        | SystemRequest::Kill { .. }
        | SystemRequest::DbusCall { .. }
        | SystemRequest::DbusMatch { .. } => None,
        // The on-screen keyboard is a shell's, which an app is not.
        SystemRequest::ScreenKeyboard
        | SystemRequest::ScreenKeyboardInput { .. }
        | SystemRequest::ScreenKeyboardKey { .. }
        // The desk's applications are the launcher's, which an app is not.
        | SystemRequest::Apps
        | SystemRequest::Openers { .. }
        | SystemRequest::DefaultApps { .. }
        | SystemRequest::AppNames { .. }
        | SystemRequest::Icons { .. }
        | SystemRequest::DeskTerminal
        | SystemRequest::Screenshot { .. }
        | SystemRequest::ScreenRecord { .. }
        | SystemRequest::PreviewWindow { .. }
        | SystemRequest::LoginForm { .. }
        | SystemRequest::FillLogin { .. }
        | SystemRequest::ShellCommands { .. }
        | SystemRequest::AnswerShellCommand { .. }
        | SystemRequest::SendShell { .. }
        | SystemRequest::CompleteShell { .. }
        | SystemRequest::ClaimLinks { .. }
        | SystemRequest::OpenLink { .. }
        | SystemRequest::IdleAfter { .. }
        | SystemRequest::IdleBeforeBlanking { .. }
        | SystemRequest::IdleHolds
        | SystemRequest::DisplaysAsleep
        | SystemRequest::UnlockRefusals
        | SystemRequest::SetWindowStates { .. }
        | SystemRequest::SetColorTemperature { .. }
        | SystemRequest::SleepDisplays { .. }
        | SystemRequest::WakeDisplays { .. }
        | SystemRequest::WindowRequests
        | SystemRequest::Bells
        | SystemRequest::VirtualMonitor { .. }
        | SystemRequest::ResizeVirtualMonitor { .. }
        | SystemRequest::ScreenPointer
        | SystemRequest::ScreenPointerInput { .. }
        | SystemRequest::Agent { .. }
        | SystemRequest::AgentDid { .. }
        | SystemRequest::Agents
        | SystemRequest::StopAgent { .. }
        | SystemRequest::ForgetAgent { .. }
        | SystemRequest::Keymaps
        | SystemRequest::SelectKeymap { .. }
        | SystemRequest::ShortcutsInhibitor { .. } => Some(refusal(
            id,
            SystemErrorKind::PermissionDenied,
            "an app may use files, processes and D-Bus only",
        )),
    }
}

impl System {
    /// A system for one connection. Relative paths and processes start from
    /// `home`. Processes inherit this process's environment changed by
    /// `environment`, then the page's `env`, at nice value `nice`. Answers go
    /// to `tell`, from any thread.
    pub fn new(
        home: PathBuf,
        environment: Environment,
        nice: i32,
        tell: impl Fn(HostMessage) + Send + Sync + 'static,
    ) -> System {
        System {
            home,
            environment: StartEnvironment {
                fixed: environment,
                live: None,
            },
            nice,
            tell: Arc::new(tell),
            running: Arc::new(Mutex::new(HashMap::new())),
            connect: Arc::new(|bus| match bus {
                Bus::Session => zbus::block_on(Connection::session()),
                Bus::System => zbus::block_on(Connection::system()),
            }),
            calls: Arc::default(),
            screenshot: None,
            screen_record: None,
            preview: None,
            logins: None,
            shell_commands: ShellCommands::default(),
            links: Links::default(),
            idle_watches: IdleWatches::new(|| {}),
            idle_holds: IdleHolds::default(),
            displays_asleep: DisplaysAsleep::default(),
            unlock_refusals: UnlockRefusals::default(),
            set_window_states: None,
            window_requests: WindowRequests::default(),
            bells: Bells::default(),
            add_virtual_monitor: None,
            lend_pointer: None,
            agents: None,
            keymaps: Keymaps::default(),
            select_keymap: None,
            screen_keyboard: ScreenKeyboard::default(),
            claim_screen_keyboard: None,
            type_on_screen: None,
            shortcuts_inhibitor: None,
            set_white_point: None,
            power_displays: None,
        }
    }

    /// This system, reaching D-Bus through `connect` instead of the session
    /// and system buses.
    pub fn connecting_with(
        mut self,
        connect: impl Fn(Bus) -> zbus::Result<Connection> + Send + Sync + 'static,
    ) -> System {
        self.connect = Arc::new(connect);
        self
    }

    /// This system, taking screenshots through `screenshot`.
    pub fn screenshotting_with(
        mut self,
        screenshot: impl Fn(Option<PathBuf>) -> Result<Kept, SystemError> + Send + Sync + 'static,
    ) -> System {
        self.screenshot = Some(Arc::new(screenshot));
        self
    }

    /// This system, recording the screen through `screen_record`.
    pub fn recording_with(
        mut self,
        screen_record: impl Fn(Option<ScriptedRecording>) -> Result<PathBuf, SystemError>
            + Send
            + Sync
            + 'static,
    ) -> System {
        self.screen_record = Some(Arc::new(screen_record));
        self
    }

    /// This system, drawing window previews through `preview`.
    pub fn previewing_with(
        mut self,
        preview: impl Fn(PreviewedWindow) -> Result<String, SystemError> + Send + Sync + 'static,
    ) -> System {
        self.preview = Some(Arc::new(preview));
        self
    }

    /// This system, finding and filling login forms through `logins`.
    pub fn filling_logins_with(mut self, logins: impl Logins + 'static) -> System {
        self.logins = Some(Arc::new(logins));
        self
    }

    /// This system, setting `live`'s variables, read as each process starts,
    /// after its fixed environment. The desk's terminal is one; see
    /// [`domicile_xdg::desk_terminal`].
    pub fn with_live_environment(
        mut self,
        live: impl Fn() -> Environment + Send + Sync + 'static,
    ) -> System {
        self.environment.live = Some(Arc::new(live));
        self
    }

    /// This system, sending and hearing shell commands through `commands`
    /// instead of only its own.
    pub fn sharing_shell_commands(mut self, commands: ShellCommands) -> System {
        self.shell_commands = commands;
        self
    }

    /// This system, claiming and handing over links through `links` instead
    /// of only its own.
    pub fn sharing_links(mut self, links: Links) -> System {
        self.links = links;
        self
    }

    /// This system, watching for idle through `watches` instead of its own,
    /// which no clock settles.
    pub fn sharing_idle_watches(mut self, watches: IdleWatches) -> System {
        self.idle_watches = watches;
        self
    }

    /// This system, telling a page that listens each refusal sent through
    /// `refusals`.
    pub fn sharing_unlock_refusals(mut self, refusals: UnlockRefusals) -> System {
        self.unlock_refusals = refusals;
        self
    }

    /// This system, setting window states through `set`.
    pub fn setting_window_states_with(
        mut self,
        set: impl Fn(AppId, Vec<WindowState>) -> Result<(), SystemError> + Send + Sync + 'static,
    ) -> System {
        self.set_window_states = Some(Arc::new(set));
        self
    }

    /// This system, telling a page that listens each window request sent
    /// through `requests`.
    pub fn sharing_window_requests(mut self, requests: WindowRequests) -> System {
        self.window_requests = requests;
        self
    }

    /// This system, telling a page that listens each bell `bells` hears.
    pub fn sharing_bells(mut self, bells: Bells) -> System {
        self.bells = bells;
        self
    }

    /// This system, adding virtual monitors through `add`.
    pub fn adding_virtual_monitors_with(
        mut self,
        add: impl Fn(VirtualMonitor) -> Result<AddedMonitor, SystemError> + Send + Sync + 'static,
    ) -> System {
        self.add_virtual_monitor = Some(Arc::new(add));
        self
    }

    /// This system, lending the user's pointer through `lend`.
    pub fn lending_the_pointer_with(
        mut self,
        lend: impl Fn() -> Result<Box<dyn PointerLease>, SystemError> + Send + Sync + 'static,
    ) -> System {
        self.lend_pointer = Some(Arc::new(lend));
        self
    }

    /// This system, letting agents in through `agents`.
    pub fn letting_agents_in(mut self, agents: impl Agents + 'static) -> System {
        self.agents = Some(Arc::new(agents));
        self
    }

    /// This system, telling a page that listens what `holds` lists as holding
    /// the desktop awake.
    pub fn sharing_idle_holds(mut self, holds: IdleHolds) -> System {
        self.idle_holds = holds;
        self
    }

    /// This system, telling a page that listens whether `displays` says every
    /// monitor sleeps.
    pub fn sharing_displays_asleep(mut self, displays: DisplaysAsleep) -> System {
        self.displays_asleep = displays;
        self
    }

    /// This system, telling a page that listens the keymaps `keymaps` lists.
    pub fn sharing_keymaps(mut self, keymaps: Keymaps) -> System {
        self.keymaps = keymaps;
        self
    }

    /// This system, an on-screen keyboard for the pages `keyboard` shares,
    /// taking the seat's input method through `claim` and typing through
    /// `type_on_screen`.
    pub fn being_the_screen_keyboard_with(
        mut self,
        keyboard: ScreenKeyboard,
        claim: impl Fn(bool) -> Result<(), SystemError> + Send + Sync + 'static,
        type_on_screen: impl Fn(Typed) -> Result<(), SystemError> + Send + Sync + 'static,
    ) -> System {
        self.screen_keyboard = keyboard;
        self.claim_screen_keyboard = Some(Arc::new(claim));
        self.type_on_screen = Some(Arc::new(type_on_screen));
        self
    }

    /// This system, switching the keymap through `select`.
    pub fn switching_shortcuts_inhibitors_with(
        mut self,
        switch: impl Fn(InhibitorAction) -> Result<(), SystemError> + Send + Sync + 'static,
    ) -> System {
        self.shortcuts_inhibitor = Some(Arc::new(switch));
        self
    }

    pub fn selecting_keymaps_with(
        mut self,
        select: impl Fn(KeymapChoice) -> Result<(), SystemError> + Send + Sync + 'static,
    ) -> System {
        self.select_keymap = Some(Arc::new(select));
        self
    }

    /// This system, setting a display's white point, or every display's,
    /// through `set`.
    pub fn setting_white_points_with(
        mut self,
        set: impl Fn(Option<String>, WhitePoint) -> Result<(), SystemError> + Send + Sync + 'static,
    ) -> System {
        self.set_white_point = Some(Arc::new(set));
        self
    }

    /// This system, turning the monitors off and on through `power`.
    pub fn powering_displays_with(
        mut self,
        power: impl Fn(DisplayPower, Option<String>) -> Result<(), SystemError> + Send + Sync + 'static,
    ) -> System {
        self.power_displays = Some(Arc::new(power));
        self
    }

    /// What to tell a page whose message `line` did not parse, for `why`: that
    /// its call failed, or nothing when the line is no call or drives one
    /// already running, which hears only events and its end.
    pub fn refuse_unreadable(&self, line: &str, why: &serde_json::Error) -> Option<HostMessage> {
        let SystemCall::SystemRequest { id } = serde_json::from_str(line).ok()?;
        (!self.running.lock().unwrap().contains_key(&id)).then(|| HostMessage::SystemReply {
            id,
            reply: failed(SystemError {
                kind: SystemErrorKind::InvalidInput,
                message: why.to_string(),
            }),
        })
    }

    /// Run `request` under the page's `id`.
    pub fn handle(&self, id: u32, request: SystemRequest) -> Handled {
        self.handle_after(id, request, || Ok(()))
    }

    /// [`System::handle`], but only once `first` returns, and not when it
    /// refuses: the page hears its error instead. A D-Bus call waits on its
    /// own thread, so this returns at once; any other request waits here.
    pub fn handle_after(
        &self,
        id: u32,
        request: SystemRequest,
        first: impl FnOnce() -> Result<(), SystemError> + Send + 'static,
    ) -> Handled {
        let first = match request {
            SystemRequest::DbusCall { .. } => Some(first),
            _ => match first() {
                Ok(()) => None,
                Err(error) => {
                    (self.tell)(HostMessage::SystemReply {
                        id,
                        reply: failed(error),
                    });
                    return Handled::Done;
                }
            },
        };
        match request {
            SystemRequest::ReadFile {
                path,
                offset,
                length,
            } => self.on_a_thread(id, move |home| {
                read_range(&home.join(path), offset, length).map(|bytes| SystemReply::Read {
                    data: STANDARD.encode(&bytes),
                })
            }),
            SystemRequest::WriteFile { path, data, atomic } => self.on_a_thread(id, move |home| {
                let bytes = STANDARD
                    .decode(&data)
                    .map_err(|err| io::Error::new(io::ErrorKind::InvalidInput, err))?;
                let path = home.join(path);
                match atomic {
                    true => written_atomically(&path, &bytes, id),
                    false => std::fs::write(&path, &bytes),
                }
                .map(|()| SystemReply::Written)
            }),
            SystemRequest::CreateDir { path } => self.on_a_thread(id, move |home| {
                std::fs::create_dir(home.join(path)).map(|()| SystemReply::Created)
            }),
            SystemRequest::ReadDir { path } => self.on_a_thread(id, move |home| {
                std::fs::read_dir(home.join(path))?
                    .map(|entry| {
                        let entry = entry?;
                        Ok(DirEntry {
                            name: entry.file_name().to_string_lossy().into_owned(),
                            file_type: file_type(entry.file_type()?),
                        })
                    })
                    .collect::<io::Result<_>>()
                    .map(|entries| SystemReply::Entries { entries })
            }),
            SystemRequest::Stat { path } => self.on_a_thread(id, move |home| -> io::Result<_> {
                let path = home.join(path);
                let metadata = std::fs::metadata(&path)?;
                Ok(SystemReply::Stat {
                    file_type: file_type(metadata.file_type()),
                    size: metadata.len(),
                    modified_ms: metadata
                        .modified()
                        .ok()
                        .and_then(|at| at.duration_since(UNIX_EPOCH).ok())
                        .map(|since| since.as_millis() as u64),
                    real_path: std::fs::canonicalize(&path)
                        .ok()
                        .map(|real| real.to_string_lossy().into_owned()),
                })
            }),
            SystemRequest::Apps => {
                let (places, state) = (self.places(), self.state());
                self.on_a_thread(id, move |_| {
                    Ok::<_, io::Error>(desk_apps::apps(&places, state.as_deref()))
                })
            }
            SystemRequest::Openers { path } => {
                let (places, state) = (self.places(), self.state());
                self.on_a_thread(id, move |home| {
                    desk_apps::opening(&home.join(path), &places, state.as_deref())
                })
            }
            SystemRequest::DefaultApps { content_type } => {
                let places = self.places();
                self.on_a_thread(id, move |_| {
                    Ok::<_, io::Error>(desk_apps::default_apps(&content_type, &places))
                })
            }
            SystemRequest::AppNames { ids } => {
                let places = self.places();
                self.on_a_thread(id, move |_| {
                    Ok::<_, io::Error>(desk_apps::app_names(&ids, &places))
                })
            }
            SystemRequest::Icons {
                names,
                contexts,
                size,
                theme,
            } => {
                let places = self.places();
                self.on_a_thread(id, move |_| {
                    Ok::<_, io::Error>(desk_apps::icons(&names, contexts, size, theme, &places))
                })
            }
            SystemRequest::DeskTerminal => {
                let places = self.places();
                self.on_a_thread(id, move |_| {
                    Ok::<_, io::Error>(desk_apps::desk_terminal(&places))
                })
            }
            SystemRequest::Watch { path } => {
                self.starting(id, |system| Ok(system.watched(id, &path)?))
            }
            SystemRequest::WatchDevices { subsystems } => {
                self.starting(id, |system| Ok(system.watched_devices(id, subsystems)?))
            }
            SystemRequest::Spawn {
                argv,
                cwd,
                env,
                stdin,
                terminal,
            } => self.starting(id, |system| {
                let (program, args) = argv
                    .split_first()
                    .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "an empty argv"))?;
                let mut command = Command::new(program);
                for (name, value) in system.environment.changes() {
                    match value {
                        Some(value) => command.env(name, value),
                        None => command.env_remove(name),
                    };
                }
                command
                    .args(args)
                    .current_dir(system.home.join(cwd.unwrap_or_default()))
                    .envs(env);
                let near = match terminal {
                    Some(size) => {
                        let (near, far) = terminals::open(size)?;
                        command
                            .stdin(Stdio::from(far.try_clone()?))
                            .stdout(Stdio::from(far.try_clone()?))
                            .stderr(Stdio::from(far));
                        Some(near)
                    }
                    None => {
                        command
                            .stdin(if stdin { Stdio::piped() } else { Stdio::null() })
                            .stdout(Stdio::piped())
                            .stderr(Stdio::piped());
                        None
                    }
                };
                // Its own session, so a kill reaches what it started too, and
                // a prompt on the compositor's tty can't stop the compositor.
                sessions::in_its_own_session(&mut command);
                if near.is_some() {
                    terminals::controlling(&mut command);
                }
                priority::starting_at(&mut command, system.nice);
                open_files::as_started_with(&mut command);
                let child = command.spawn()?;
                // The command holds the far end of the terminal; without this
                // drop the terminal never hangs up.
                drop(command);
                Ok(system.spawned(id, child, near)?)
            }),
            SystemRequest::DbusCall {
                bus,
                destination,
                path,
                interface,
                member,
                signature,
                body,
            } => {
                let (connect, calls) = (self.connect.clone(), self.calls.clone());
                let (tell, matches) = (self.tell.clone(), self.running.clone());
                self.on_a_thread(id, move |_| -> Result<SystemReply, Failure> {
                    if let Some(first) = first {
                        first()?;
                    }
                    let values = dbus_json::read(&signature, &body)?;
                    let connection = calls.connection(bus, &connect, &tell, &matches)?;
                    let returned = if values.is_empty() {
                        zbus::block_on(connection.call_method(
                            Some(destination.as_str()),
                            path.as_str(),
                            Some(interface.as_str()),
                            member.as_str(),
                            &(),
                        ))
                    } else {
                        let arguments = values
                            .into_iter()
                            .fold(
                                Structure::builder(),
                                zbus::wire::StructureBuilder::append_field,
                            )
                            .build()?;
                        zbus::block_on(connection.call_method(
                            Some(destination.as_str()),
                            path.as_str(),
                            Some(interface.as_str()),
                            member.as_str(),
                            &arguments,
                        ))
                    }?;
                    let (signature, body) = body_of(&returned)?;
                    Ok(SystemReply::Returned { signature, body })
                })
            }
            SystemRequest::DbusMatch {
                bus,
                sender,
                path,
                interface,
                member,
            } => self.starting(id, |system| {
                let rule = [
                    ("sender", sender),
                    ("path", path),
                    ("interface", interface),
                    ("member", member),
                ]
                .into_iter()
                .filter_map(|(field, value)| value.map(|value| format!(",{field}='{value}'")))
                .fold("type='signal'".to_string(), |rule, field| rule + &field);
                let rule = OwnedMatchRule::from(MatchRule::try_from(rule.as_str())?.to_owned());
                let connect = system.connect.clone();
                let matching = rule.clone();
                let join = move || -> zbus::Result<(Match, MessageStream)> {
                    let connection = connect(bus)?;
                    let signals = zbus::block_on(MessageStream::for_match_rule(
                        rule.clone(),
                        &connection,
                        None,
                    ))?;
                    let matching = Match {
                        bus,
                        connection,
                        rule: matching.clone(),
                    };
                    Ok((matching, signals))
                };
                let (matching, signals) = join()?;
                let (tell, running) = (system.tell.clone(), system.running.clone());
                let go = move || {
                    thread::spawn(move || {
                        matched(id, signals, &tell, &running);
                        while let Some(signals) = rejoined(id, &join, &tell, &running) {
                            matched(id, signals, &tell, &running);
                        }
                    });
                };
                Ok((Running::Match(Box::new(matching)), Box::new(go)))
            }),
            SystemRequest::Unwatch => {
                let mut running = self.running.lock().unwrap();
                match running.remove(&id) {
                    Some(Running::Watch(watcher)) => {
                        // Under the lock, so no change is told after the end.
                        (self.tell)(HostMessage::SystemEnd {
                            id,
                            end: SystemEnd::Stopped,
                        });
                        // Dropped outside the lock: dropping joins the
                        // watcher's thread, which may be waiting for the lock.
                        drop(running);
                        drop(watcher);
                        Handled::Done
                    }
                    Some(Running::Match(matching)) => {
                        (self.tell)(HostMessage::SystemEnd {
                            id,
                            end: SystemEnd::Stopped,
                        });
                        drop(running);
                        // Ends the match's iterator, and so its thread. An
                        // error here is a connection already gone.
                        let _ = zbus::block_on(matching.connection.close());
                        Handled::Done
                    }
                    Some(Running::Listening(listener)) => {
                        (self.tell)(HostMessage::SystemEnd {
                            id,
                            end: SystemEnd::Stopped,
                        });
                        // Dropped outside the lock, which a command being
                        // heard waits for.
                        drop(running);
                        drop(listener);
                        Handled::Done
                    }
                    Some(Running::VirtualMonitor(lease)) => {
                        (self.tell)(HostMessage::SystemEnd {
                            id,
                            end: SystemEnd::Stopped,
                        });
                        drop(running);
                        drop(lease);
                        Handled::Done
                    }
                    Some(Running::Pointer(lease)) => {
                        (self.tell)(HostMessage::SystemEnd {
                            id,
                            end: SystemEnd::Stopped,
                        });
                        drop(running);
                        drop(lease);
                        Handled::Done
                    }
                    Some(Running::Agent(lease)) => {
                        (self.tell)(HostMessage::SystemEnd {
                            id,
                            end: SystemEnd::Stopped,
                        });
                        drop(running);
                        drop(lease);
                        Handled::Done
                    }
                    Some(Running::Devices(watch)) => {
                        // Under the lock, so no change is told after the end.
                        (self.tell)(HostMessage::SystemEnd {
                            id,
                            end: SystemEnd::Stopped,
                        });
                        drop(watch);
                        Handled::Done
                    }
                    Some(process) => {
                        running.insert(id, process);
                        Handled::Malformed
                    }
                    None => Handled::NothingRunning,
                }
            }
            SystemRequest::ResizeVirtualMonitor {
                width,
                height,
                refresh_mhz,
                scale,
            } => match self.running.lock().unwrap().get(&id) {
                Some(Running::VirtualMonitor(_))
                    if !is_a_monitors((width, height), refresh_mhz) =>
                {
                    Handled::Malformed
                }
                Some(Running::VirtualMonitor(lease)) => {
                    lease.resize((width, height), refresh_mhz, scale);
                    Handled::Done
                }
                Some(_) => Handled::Malformed,
                None => Handled::NothingRunning,
            },
            SystemRequest::Stdin { data } => match self.running.lock().unwrap().get(&id) {
                Some(Running::Process {
                    stdin: Some(stdin), ..
                }) => match STANDARD.decode(&data) {
                    // The writer stops only after the process closed its end,
                    // and then nobody is reading.
                    Ok(bytes) => {
                        let _ = stdin.send(bytes);
                        Handled::Done
                    }
                    Err(_) => Handled::Malformed,
                },
                Some(_) => Handled::Malformed,
                None => Handled::NothingRunning,
            },
            SystemRequest::CloseStdin => match self.running.lock().unwrap().get_mut(&id) {
                Some(Running::Process { stdin, .. }) => {
                    // Dropping the sender ends the writer, which closes the pipe.
                    stdin.take();
                    Handled::Done
                }
                Some(_) => Handled::Malformed,
                None => Handled::NothingRunning,
            },
            SystemRequest::ResizeTerminal { size } => match self.running.lock().unwrap().get(&id) {
                Some(Running::Process {
                    terminal: Some(near),
                    ..
                }) => {
                    // It fails only for a terminal that is not one, which
                    // this one is; a hung-up terminal still takes a size.
                    let _ = terminals::resize(near.as_fd(), size);
                    Handled::Done
                }
                Some(_) => Handled::Malformed,
                None => Handled::NothingRunning,
            },
            SystemRequest::Kill { signal } => match self.running.lock().unwrap().get(&id) {
                Some(Running::Process { group, .. }) => {
                    // SAFETY: `kill` takes plain integers. The group is
                    // registered only until it exits, before it is reaped, so
                    // its pid has not been reused.
                    unsafe { libc::kill(-group, number(signal)) };
                    Handled::Done
                }
                Some(_) => Handled::Malformed,
                None => Handled::NothingRunning,
            },
            SystemRequest::Screenshot { file } => {
                let screenshot = self.screenshot.clone();
                self.on_a_thread(id, move |home| -> Result<SystemReply, SystemError> {
                    let screenshot = screenshot.ok_or_else(|| SystemError {
                        kind: SystemErrorKind::Other,
                        message: "this desktop takes no screenshots".into(),
                    })?;
                    Ok(match screenshot(file.map(|file| home.join(file)))? {
                        Kept::Saved(path) => SystemReply::Saved {
                            path: path.display().to_string(),
                        },
                        Kept::Copied => SystemReply::Copied,
                    })
                })
            }
            SystemRequest::ScreenRecord { scripted } => {
                let screen_record = self.screen_record.clone();
                self.on_a_thread(id, move |_| -> Result<SystemReply, SystemError> {
                    let screen_record = screen_record.ok_or_else(|| SystemError {
                        kind: SystemErrorKind::Other,
                        message: "this desktop records no screens".into(),
                    })?;
                    Ok(SystemReply::Saved {
                        path: screen_record(scripted)?.display().to_string(),
                    })
                })
            }
            SystemRequest::PreviewWindow { window } => {
                let preview = self.preview.clone();
                self.on_a_thread(id, move |_| -> Result<SystemReply, SystemError> {
                    let preview = preview.ok_or_else(|| SystemError {
                        kind: SystemErrorKind::Other,
                        message: "this desktop draws no previews".into(),
                    })?;
                    Ok(SystemReply::Preview {
                        frame: preview(window)?,
                    })
                })
            }
            SystemRequest::LoginForm { app_id } => {
                let logins = self.logins.clone();
                self.on_a_thread(id, move |_| -> Result<SystemReply, SystemError> {
                    let LoginForm { username, password } =
                        logins.ok_or_else(fills_no_logins)?.form(&app_id)?;
                    Ok(SystemReply::LoginForm { username, password })
                })
            }
            SystemRequest::FillLogin {
                app_id,
                username,
                password,
            } => {
                let logins = self.logins.clone();
                self.on_a_thread(id, move |_| -> Result<SystemReply, SystemError> {
                    logins
                        .ok_or_else(fills_no_logins)?
                        .fill(&app_id, username, password)?;
                    Ok(SystemReply::Set)
                })
            }
            SystemRequest::ShellCommands {
                commands,
                bindings,
                completes,
            } => self.starting(id, |system| {
                let (tell, running) = (system.tell.clone(), Arc::downgrade(&system.running));
                let listener = system.shell_commands.listen(
                    commands,
                    bindings,
                    completes,
                    Arc::new(move |(command, sent, sending): &Heard| {
                        let Some(running) = running.upgrade() else {
                            return;
                        };
                        // Under the lock, so no command is told before the reply
                        // or after `Unwatch` ends it.
                        let running = running.lock().unwrap();
                        if matches!(running.get(&id), Some(Running::Listening(_))) {
                            let (command, sent) = (command.clone(), *sent);
                            tell(HostMessage::SystemEvent {
                                id,
                                event: match sending {
                                    Sent::Run { window, agent } => SystemEvent::ShellCommand {
                                        command,
                                        sent,
                                        window: window.clone(),
                                        agent: agent.clone(),
                                    },
                                    Sent::Complete => {
                                        SystemEvent::CompleteShellCommand { command, sent }
                                    }
                                },
                            });
                        }
                    }),
                );
                Ok((Running::Listening(listener), Box::new(|| {})))
            }),
            SystemRequest::AnswerShellCommand {
                sent,
                refused,
                output,
            } => {
                self.shell_commands.answer(sent, refused, output);
                (self.tell)(HostMessage::SystemReply {
                    id,
                    reply: SystemReply::Set,
                });
                Handled::Done
            }
            SystemRequest::ClaimLinks { schemes } => self.starting(id, |system| {
                if let Some(scheme) = schemes.iter().find(|scheme| !claimable(scheme)) {
                    return Err(Failure::Io(io::Error::new(
                        io::ErrorKind::InvalidInput,
                        format!("no page can claim the links of scheme {scheme:?}"),
                    )));
                }
                let (tell, running) = (system.tell.clone(), Arc::downgrade(&system.running));
                let listener = system.links.listen(
                    schemes,
                    Arc::new(move |(url, app_id): &(String, Option<String>)| {
                        let Some(running) = running.upgrade() else {
                            return;
                        };
                        // Under the lock, as for shell commands.
                        let running = running.lock().unwrap();
                        if matches!(running.get(&id), Some(Running::Listening(_))) {
                            tell(HostMessage::SystemEvent {
                                id,
                                event: SystemEvent::Link {
                                    url: url.clone(),
                                    app_id: app_id.clone(),
                                },
                            });
                        }
                    }),
                );
                Ok((Running::Listening(listener), Box::new(|| {})))
            }),
            SystemRequest::OpenLink { url, app_id } => {
                let reply = match self.links.open(&url, app_id.as_deref()) {
                    true => SystemReply::Sent { output: None },
                    false => failed(SystemError {
                        kind: SystemErrorKind::NotFound,
                        message: format!("no page of this desktop opens {url}"),
                    }),
                };
                (self.tell)(HostMessage::SystemReply { id, reply });
                Handled::Done
            }
            SystemRequest::UnlockRefusals => self.starting(id, |system| {
                let (tell, running) = (system.tell.clone(), Arc::downgrade(&system.running));
                let listener = system.unlock_refusals.listen(Arc::new(move |refused| {
                    let Some(running) = running.upgrade() else {
                        return;
                    };
                    // Under the lock, as for shell commands.
                    let running = running.lock().unwrap();
                    if matches!(running.get(&id), Some(Running::Listening(_))) {
                        tell(HostMessage::SystemEvent {
                            id,
                            event: refused.event(),
                        });
                    }
                }));
                Ok((Running::Listening(listener), Box::new(|| {})))
            }),
            SystemRequest::IdleAfter { seconds } => {
                self.idle_watch(id, seconds, Mark::After(Duration::from_secs(seconds)))
            }
            SystemRequest::IdleBeforeBlanking { seconds } => self.idle_watch(
                id,
                seconds,
                Mark::BeforeBlanking(Duration::from_secs(seconds)),
            ),
            // The compositor checked `agent` holds the window named.
            SystemRequest::SendShell { command, agent } => match named_window(&command) {
                Ok((window, command)) => self.send_shell(
                    id,
                    &command,
                    Sent::Run {
                        window,
                        agent: agent.map(|session| format!("agent-{session}")),
                    },
                ),
                Err(message) => {
                    (self.tell)(HostMessage::SystemReply {
                        id,
                        reply: failed(SystemError {
                            kind: SystemErrorKind::Other,
                            message,
                        }),
                    });
                    Handled::Done
                }
            },
            SystemRequest::CompleteShell { command } => {
                self.send_shell(id, &command, Sent::Complete)
            }
            SystemRequest::SetWindowStates { app_id, states } => {
                let reply = match &self.set_window_states {
                    Some(set) => match set(app_id, states) {
                        Ok(()) => SystemReply::Set,
                        Err(error) => failed(error),
                    },
                    None => failed(SystemError {
                        kind: SystemErrorKind::Other,
                        message: "this desktop sets no window states".into(),
                    }),
                };
                (self.tell)(HostMessage::SystemReply { id, reply });
                Handled::Done
            }
            SystemRequest::VirtualMonitor {
                name,
                width,
                height,
                refresh_mhz,
                scale,
            } => {
                let mut running = self.running.lock().unwrap();
                let reply = match (running.entry(id), &self.add_virtual_monitor) {
                    (Entry::Occupied(_), _) => failed(error_of(io::Error::new(
                        io::ErrorKind::InvalidInput,
                        format!("{id} is already running"),
                    ))),
                    (Entry::Vacant(_), _) if name.contains('\0') => failed(SystemError {
                        kind: SystemErrorKind::InvalidInput,
                        message: "a monitor's name holds a NUL".into(),
                    }),
                    (Entry::Vacant(_), _) if !is_a_monitors((width, height), refresh_mhz) => {
                        failed(SystemError {
                            kind: SystemErrorKind::InvalidInput,
                            message: format!(
                                "a monitor is from 1 to {WIDEST_MONITOR} pixels across and \
                                 down and refreshes at {FASTEST_MONITOR} mHz at most, not \
                                 {width}x{height} at {refresh_mhz} mHz"
                            ),
                        })
                    }
                    (Entry::Vacant(_), None) => failed(SystemError {
                        kind: SystemErrorKind::Other,
                        message: "this desktop adds no virtual monitors".into(),
                    }),
                    (Entry::Vacant(vacant), Some(add)) => match add(VirtualMonitor {
                        name,
                        size: (width, height),
                        refresh_mhz,
                        scale,
                    }) {
                        Ok(added) => {
                            vacant.insert(Running::VirtualMonitor(added.lease));
                            SystemReply::VirtualMonitor {
                                output: added.output,
                            }
                        }
                        Err(error) => failed(error),
                    },
                };
                (self.tell)(HostMessage::SystemReply { id, reply });
                Handled::Done
            }
            SystemRequest::ScreenPointer => {
                let mut running = self.running.lock().unwrap();
                let reply = match (running.entry(id), &self.lend_pointer) {
                    (Entry::Occupied(_), _) => failed(error_of(io::Error::new(
                        io::ErrorKind::InvalidInput,
                        format!("{id} is already running"),
                    ))),
                    (Entry::Vacant(_), None) => failed(SystemError {
                        kind: SystemErrorKind::Other,
                        message: "this desktop lends no pointer".into(),
                    }),
                    (Entry::Vacant(vacant), Some(lend)) => match lend() {
                        Ok(lease) => {
                            vacant.insert(Running::Pointer(lease));
                            SystemReply::Started
                        }
                        Err(error) => failed(error),
                    },
                };
                (self.tell)(HostMessage::SystemReply { id, reply });
                Handled::Done
            }
            SystemRequest::ScreenPointerInput { input } => {
                match self.running.lock().unwrap().get(&id) {
                    Some(Running::Pointer(lease)) => {
                        lease.send(&input);
                        Handled::Done
                    }
                    Some(_) => Handled::Malformed,
                    None => Handled::NothingRunning,
                }
            }
            SystemRequest::Agent {
                agent,
                sign_in,
                debugging,
            } => self.letting_in(
                id,
                AskingAgent {
                    name: agent,
                    sign_in,
                },
                debugging,
            ),
            SystemRequest::Agents => {
                let reply = match &self.agents {
                    Some(agents) => SystemReply::Agents(agents.known()),
                    None => SystemReply::Agents(KnownAgents::default()),
                };
                (self.tell)(HostMessage::SystemReply { id, reply });
                Handled::Done
            }
            SystemRequest::StopAgent { session } => {
                let reply = match &self.agents {
                    Some(agents) => agents
                        .stop(session)
                        .map_or_else(failed, |()| SystemReply::Set),
                    None => failed(no_agents()),
                };
                (self.tell)(HostMessage::SystemReply { id, reply });
                Handled::Done
            }
            SystemRequest::ForgetAgent { agent } => {
                let reply = match &self.agents {
                    Some(agents) => agents
                        .forget(&agent)
                        .map_or_else(failed, |()| SystemReply::Set),
                    // Nothing is remembered where nothing is let in.
                    None => SystemReply::Set,
                };
                (self.tell)(HostMessage::SystemReply { id, reply });
                Handled::Done
            }
            SystemRequest::AgentDid { said } => match self.running.lock().unwrap().get(&id) {
                Some(Running::Agent(lease)) => {
                    lease.did(said);
                    Handled::Done
                }
                Some(_) => Handled::Malformed,
                None => Handled::NothingRunning,
            },
            SystemRequest::SetColorTemperature { kelvin, display } => {
                let reply = match (&self.set_white_point, (WARMEST..=NEUTRAL).contains(&kelvin)) {
                    (_, false) => failed(SystemError {
                        kind: SystemErrorKind::InvalidInput,
                        message: format!(
                            "a color temperature is {WARMEST} to {NEUTRAL} kelvin, not {kelvin}"
                        ),
                    }),
                    (None, true) => failed(SystemError {
                        kind: SystemErrorKind::Other,
                        message: "this desktop sets no color temperature".into(),
                    }),
                    (Some(set), true) => match set(display, white_point(kelvin)) {
                        Ok(()) => SystemReply::Set,
                        Err(error) => failed(error),
                    },
                };
                (self.tell)(HostMessage::SystemReply { id, reply });
                Handled::Done
            }
            SystemRequest::SleepDisplays { display } => {
                self.powering(id, DisplayPower::Asleep, display)
            }
            SystemRequest::WakeDisplays { display } => {
                self.powering(id, DisplayPower::Awake, display)
            }
            SystemRequest::Bells => self.starting(id, |system| {
                let (tell, running) = (system.tell.clone(), Arc::downgrade(&system.running));
                let listener = system.bells.listen(Arc::new(move |app_id| {
                    let Some(running) = running.upgrade() else {
                        return;
                    };
                    // Under the lock, as for shell commands.
                    let running = running.lock().unwrap();
                    if matches!(running.get(&id), Some(Running::Listening(_))) {
                        tell(HostMessage::SystemEvent {
                            id,
                            event: SystemEvent::Bell {
                                app_id: app_id.clone(),
                            },
                        });
                    }
                }));
                Ok((Running::Listening(listener), Box::new(|| {})))
            }),
            SystemRequest::WindowRequests => self.starting(id, |system| {
                let (tell, running) = (system.tell.clone(), Arc::downgrade(&system.running));
                let listener = system
                    .window_requests
                    .listen(Arc::new(move |(app_id, request)| {
                        let Some(running) = running.upgrade() else {
                            return;
                        };
                        // Under the lock, as for shell commands.
                        let running = running.lock().unwrap();
                        if matches!(running.get(&id), Some(Running::Listening(_))) {
                            tell(HostMessage::SystemEvent {
                                id,
                                event: SystemEvent::WindowRequest {
                                    app_id: app_id.clone(),
                                    request: request.clone(),
                                },
                            });
                        }
                    }));
                Ok((Running::Listening(listener), Box::new(|| {})))
            }),
            SystemRequest::Keymaps => self.starting(id, |system| {
                let hear = {
                    let (tell, running) = (system.tell.clone(), Arc::downgrade(&system.running));
                    move |listed: &crate::keymaps::Listed| {
                        let Some(running) = running.upgrade() else {
                            return;
                        };
                        // Under the lock, as for shell commands.
                        let running = running.lock().unwrap();
                        if matches!(running.get(&id), Some(Running::Listening(_))) {
                            tell(HostMessage::SystemEvent {
                                id,
                                event: listed.event(),
                            });
                        }
                    }
                };
                let listener = system.keymaps.listen(Arc::new(hear.clone()));
                // A page hears the keymaps at once, so it need not wait for a
                // switch.
                let keymaps = system.keymaps.clone();
                let already = move || {
                    if let Some(listed) = keymaps.listed() {
                        hear(&listed);
                    }
                };
                Ok((Running::Listening(listener), Box::new(already)))
            }),
            SystemRequest::ScreenKeyboard => self.starting(id, |system| {
                let Some(claim) = system.claim_screen_keyboard.clone() else {
                    return Err(Failure::Said(SystemError {
                        kind: SystemErrorKind::NotFound,
                        message: "this desktop has no on-screen keyboard".into(),
                    }));
                };
                let hear = {
                    let (tell, running) = (system.tell.clone(), Arc::downgrade(&system.running));
                    move |field: &TextField| {
                        let Some(running) = running.upgrade() else {
                            return;
                        };
                        // Under the lock, as for shell commands.
                        let running = running.lock().unwrap();
                        if matches!(running.get(&id), Some(Running::Listening(_))) {
                            tell(HostMessage::SystemEvent {
                                id,
                                event: screen_keyboard::event(field),
                            });
                        }
                    }
                };
                let end = {
                    let (tell, running) = (system.tell.clone(), Arc::downgrade(&system.running));
                    move |error: &SystemError| {
                        let Some(running) = running.upgrade() else {
                            return;
                        };
                        let mut running = running.lock().unwrap();
                        if !matches!(running.get(&id), Some(Running::Listening(_))) {
                            return;
                        }
                        // Dropped on another thread: dropping gives the seat
                        // back, which waits for the claim this break may race.
                        if let Some(listener) = running.remove(&id) {
                            thread::spawn(move || drop(listener));
                        }
                        tell(HostMessage::SystemEnd {
                            id,
                            end: SystemEnd::Failed {
                                error: error.clone(),
                            },
                        });
                    }
                };
                let listener = system
                    .screen_keyboard
                    .listen(Arc::new(hear.clone()), Arc::new(end), claim)
                    .map_err(Failure::Said)?;
                // A page hears the editor at once, even none, so it need not
                // wait for a change.
                let keyboard = system.screen_keyboard.clone();
                let already = move || hear(&keyboard.field());
                Ok((Running::Listening(listener), Box::new(already)))
            }),
            SystemRequest::ScreenKeyboardInput {
                preedit,
                commit,
                delete,
            } => self.typing(
                id,
                Typed::Compose {
                    preedit,
                    commit,
                    delete,
                },
            ),
            SystemRequest::ScreenKeyboardKey { key } => self.typing(id, Typed::Key { key }),
            SystemRequest::IdleHolds => self.starting(id, |system| {
                let hear = {
                    let (tell, running) = (system.tell.clone(), Arc::downgrade(&system.running));
                    move |holders: &Vec<String>| {
                        let Some(running) = running.upgrade() else {
                            return;
                        };
                        // Under the lock, as for shell commands.
                        let running = running.lock().unwrap();
                        if matches!(running.get(&id), Some(Running::Listening(_))) {
                            tell(HostMessage::SystemEvent {
                                id,
                                event: idle_holds::event(holders),
                            });
                        }
                    }
                };
                let listener = system.idle_holds.listen(Arc::new(hear.clone()));
                // A page hears the holders at once, even none, so it need not
                // wait for a change.
                let holds = system.idle_holds.clone();
                let already = move || hear(&holds.holders());
                Ok((Running::Listening(listener), Box::new(already)))
            }),
            SystemRequest::DisplaysAsleep => self.starting(id, |system| {
                let hear = {
                    let (tell, running) = (system.tell.clone(), Arc::downgrade(&system.running));
                    move |asleep: &bool| {
                        let Some(running) = running.upgrade() else {
                            return;
                        };
                        // Under the lock, as for shell commands.
                        let running = running.lock().unwrap();
                        if matches!(running.get(&id), Some(Running::Listening(_))) {
                            tell(HostMessage::SystemEvent {
                                id,
                                event: displays_asleep::event(*asleep),
                            });
                        }
                    }
                };
                let listener = system.displays_asleep.listen(Arc::new(hear.clone()));
                // The state, not a change, so a reloaded page is right.
                let displays = system.displays_asleep.clone();
                let already = move || hear(&displays.asleep());
                Ok((Running::Listening(listener), Box::new(already)))
            }),
            SystemRequest::SelectKeymap { keymap } => {
                let reply = match &self.select_keymap {
                    Some(select) => match select(keymap) {
                        Ok(()) => SystemReply::Set,
                        Err(error) => failed(error),
                    },
                    None => failed(SystemError {
                        kind: SystemErrorKind::Other,
                        message: "this desktop switches no keymaps".into(),
                    }),
                };
                (self.tell)(HostMessage::SystemReply { id, reply });
                Handled::Done
            }
            SystemRequest::ShortcutsInhibitor { action } => {
                let reply = match &self.shortcuts_inhibitor {
                    Some(switch) => match switch(action) {
                        Ok(()) => SystemReply::Set,
                        Err(error) => failed(error),
                    },
                    None => failed(SystemError {
                        kind: SystemErrorKind::Other,
                        message: "this desktop has no shortcuts inhibitors".into(),
                    }),
                };
                (self.tell)(HostMessage::SystemReply { id, reply });
                Handled::Done
            }
        }
    }

    /// Where the desk's applications, types and defaults are, from the
    /// environment its processes start in: this process's, changed by the
    /// fixed and then the live [`Environment`], as a spawn's is.
    fn places(&self) -> Places {
        Places::from_env(&self.desk_env())
    }

    /// Domicile's state directory, as a process the desk starts sees it.
    fn state(&self) -> Option<PathBuf> {
        domicile_state(&self.desk_env())
    }

    /// The environment a process the desk starts sees.
    fn desk_env(&self) -> impl Fn(&str) -> Option<String> {
        let changed = self.environment.changes();
        move |name| match changed.iter().rev().find(|(changed, _)| changed == name) {
            Some((_, value)) => value
                .as_ref()
                .map(|value| value.to_string_lossy().into_owned()),
            None => process_env(name),
        }
    }

    /// Answer a one-shot call from its own thread, so a slow disk does not hold
    /// the connection.
    fn on_a_thread<E>(
        &self,
        id: u32,
        call: impl FnOnce(&Path) -> Result<SystemReply, E> + Send + 'static,
    ) -> Handled
    where
        Failure: From<E>,
    {
        let home = self.home.clone();
        let tell = self.tell.clone();
        thread::spawn(move || {
            tell(HostMessage::SystemReply {
                id,
                reply: call(&home).unwrap_or_else(|failure| failed(Failure::from(failure).into())),
            })
        });
        Handled::Done
    }

    /// Turn the monitor named `display`, or every one, `power`, and reply
    /// under `id`.
    fn powering(&self, id: u32, power: DisplayPower, display: Option<String>) -> Handled {
        let reply = match &self.power_displays {
            None => failed(SystemError {
                kind: SystemErrorKind::Other,
                message: "this desktop turns no monitors off".into(),
            }),
            Some(set) => match set(power, display) {
                Ok(()) => SystemReply::Set,
                Err(error) => failed(error),
            },
        };
        (self.tell)(HostMessage::SystemReply { id, reply });
        Handled::Done
    }

    /// Send `command` to the pages listening for shell commands, to run or
    /// to complete as `sending` says, and reply under `id` with how it ended.
    fn send_shell(&self, id: u32, command: &[String], sending: Sent) -> Handled {
        let tell = self.tell.clone();
        let sent = self.shell_commands.send(
            command,
            sending,
            Box::new(move |outcome| {
                let reply = match outcome {
                    Ok(output) => SystemReply::Sent { output },
                    Err(message) => failed(SystemError {
                        kind: SystemErrorKind::Other,
                        message,
                    }),
                };
                tell(HostMessage::SystemReply { id, reply });
            }),
        );
        if !sent {
            (self.tell)(HostMessage::SystemReply {
                id,
                reply: failed(SystemError {
                    kind: SystemErrorKind::Other,
                    message: "no page of this desktop listens for commands; a shell \
                              hears them through bindKeys"
                        .into(),
                }),
            });
        }
        Handled::Done
    }

    /// Start a watch or process under `id`, unless one is already running
    /// there, and reply.
    ///
    /// `start` returns what to register and what to run once the reply is out.
    /// The lock is held from the start until the reply is sent, so a watch's
    /// first change, which takes the lock, cannot come before it.
    /// Starts the page's `id` watching for the desk to go idle at `mark`.
    /// See [`IdleWatches`].
    fn idle_watch(&self, id: u32, seconds: u64, mark: Mark) -> Handled {
        self.starting(id, |system| {
            if seconds == 0 {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "an idle watch needs at least 1 second",
                )
                .into());
            }
            let (tell, running) = (system.tell.clone(), Arc::downgrade(&system.running));
            let listener = system.idle_watches.watch(
                mark,
                Arc::new(move |idle| {
                    let Some(running) = running.upgrade() else {
                        return;
                    };
                    // Under the lock, so nothing is told before the reply or
                    // after `Unwatch` ends it.
                    let running = running.lock().unwrap();
                    if matches!(running.get(&id), Some(Running::Listening(_))) {
                        tell(HostMessage::SystemEvent {
                            id,
                            event: SystemEvent::Idle { idle },
                        });
                    }
                }),
            );
            // The desk may already have been still that long.
            let watches = system.idle_watches.clone();
            Ok((
                Running::Listening(listener),
                Box::new(move || watches.wake()),
            ))
        })
    }

    /// Ask the user to let agent `agent` in, on a thread, and hold it under
    /// `id` while it is in.
    fn letting_in(&self, id: u32, agent: AskingAgent, debugging: bool) -> Handled {
        let fail = |message: String, kind| {
            (self.tell)(HostMessage::SystemReply {
                id,
                reply: failed(SystemError { kind, message }),
            });
            Handled::Done
        };
        let Some(agents) = self.agents.clone() else {
            let error = no_agents();
            return fail(error.message, error.kind);
        };
        if self.running.lock().unwrap().contains_key(&id) {
            return fail(
                format!("{id} is already running"),
                SystemErrorKind::InvalidInput,
            );
        }
        let (tell, running) = (self.tell.clone(), Arc::downgrade(&self.running));
        thread::spawn(move || {
            // Set before the stop looks for the lease, so a stop that comes
            // before the lease is held still ends it.
            let stopped = Arc::new(AtomicBool::new(false));
            let stop: AgentStopped = {
                let (tell, running, stopped) = (tell.clone(), running.clone(), stopped.clone());
                Box::new(move || {
                    stopped.store(true, Ordering::SeqCst);
                    let Some(running) = running.upgrade() else {
                        return;
                    };
                    let mut running = running.lock().unwrap();
                    if let Some(Running::Agent(lease)) = running.remove(&id) {
                        tell(HostMessage::SystemEnd {
                            id,
                            end: SystemEnd::Stopped,
                        });
                        drop(running);
                        drop(lease);
                    }
                })
            };
            let changed: AgentChanged = {
                let (tell, running) = (tell.clone(), running.clone());
                Box::new(move |reach| {
                    let Some(running) = running.upgrade() else {
                        return;
                    };
                    // Held under the lock, so it comes after the reply.
                    let running = running.lock().unwrap();
                    if matches!(running.get(&id), Some(Running::Agent(_))) {
                        tell(HostMessage::SystemEvent {
                            id,
                            event: SystemEvent::AgentReach { reach },
                        });
                    }
                })
            };
            let let_in = match agents.let_in(
                agent,
                debugging,
                AgentTold {
                    stopped: stop,
                    changed,
                },
            ) {
                Ok(let_in) => let_in,
                Err(error) => {
                    tell(HostMessage::SystemReply {
                        id,
                        reply: failed(error),
                    });
                    return;
                }
            };
            // The page went away while the user decided; dropping the lease
            // takes the agent off the list.
            let Some(running) = running.upgrade() else {
                return;
            };
            let mut running = running.lock().unwrap();
            tell(HostMessage::SystemReply {
                id,
                reply: SystemReply::Agent {
                    reach: let_in.reach,
                    session: let_in.session,
                },
            });
            if stopped.load(Ordering::SeqCst) {
                tell(HostMessage::SystemEnd {
                    id,
                    end: SystemEnd::Stopped,
                });
                drop(running);
                drop(let_in.lease);
            } else {
                running.insert(id, Running::Agent(let_in.lease));
            }
        });
        Handled::Done
    }

    /// Types what the on-screen keyboard sent, answered with
    /// [`SystemReply::Set`].
    fn typing(&self, id: u32, typed: Typed) -> Handled {
        let reply = match &self.type_on_screen {
            Some(type_on_screen) => match type_on_screen(typed) {
                Ok(()) => SystemReply::Set,
                Err(error) => failed(error),
            },
            None => failed(SystemError {
                kind: SystemErrorKind::NotFound,
                message: "this desktop has no on-screen keyboard".into(),
            }),
        };
        (self.tell)(HostMessage::SystemReply { id, reply });
        Handled::Done
    }

    fn starting(
        &self,
        id: u32,
        start: impl FnOnce(&System) -> Result<(Running, Box<dyn FnOnce()>), Failure>,
    ) -> Handled {
        let mut running = self.running.lock().unwrap();
        let (reply, then) = match running.entry(id) {
            Entry::Occupied(_) => (
                failed(error_of(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    format!("{id} is already running"),
                ))),
                None,
            ),
            Entry::Vacant(vacant) => match start(self) {
                Ok((started, then)) => {
                    vacant.insert(started);
                    (SystemReply::Started, Some(then))
                }
                Err(failure) => (failed(failure.into()), None),
            },
        };
        (self.tell)(HostMessage::SystemReply { id, reply });
        drop(running);
        if let Some(then) = then {
            then();
        }
        Handled::Done
    }

    fn watched(&self, id: u32, path: &str) -> io::Result<(Running, Box<dyn FnOnce()>)> {
        let tell = self.tell.clone();
        let running = Arc::downgrade(&self.running);
        let watched = self.home.join(path);
        let all = watched.clone();
        let mut watcher = notify::RecommendedWatcher::new(
            move |heard: notify::Result<notify::Event>| {
                let Some(running) = running.upgrade() else {
                    return;
                };
                // Under the lock, so nothing is told after `Unwatch` ends it.
                let mut running = running.lock().unwrap();
                if !matches!(running.get(&id), Some(Running::Watch(_))) {
                    return;
                }
                match heard {
                    Ok(event) => {
                        // The kernel dropped changes, so any of it can have.
                        let dropped = event.need_rescan().then(|| all.clone());
                        event.paths.into_iter().chain(dropped).for_each(|path| {
                            tell(HostMessage::SystemEvent {
                                id,
                                event: SystemEvent::Changed {
                                    path: path.display().to_string(),
                                },
                            })
                        })
                    }
                    Err(err) => {
                        // Dropped on another thread: this is the watcher's own
                        // thread, which dropping joins.
                        if let Some(watch) = running.remove(&id) {
                            thread::spawn(move || drop(watch));
                        }
                        tell(HostMessage::SystemEnd {
                            id,
                            end: SystemEnd::Failed {
                                error: SystemError {
                                    kind: SystemErrorKind::Other,
                                    message: err.to_string(),
                                },
                            },
                        });
                    }
                }
            },
            // Opens and closes are left out: a page that reads a file it
            // watches would hear its own reads.
            notify::Config::default().with_event_kinds(EventKindMask::CORE),
        )
        .map_err(io::Error::other)?;
        watcher
            .watch(&watched, RecursiveMode::NonRecursive)
            .map_err(|err| match err.kind {
                notify::ErrorKind::PathNotFound => io::Error::from(io::ErrorKind::NotFound),
                notify::ErrorKind::Io(err) => err,
                _ => io::Error::other(err),
            })?;
        Ok((Running::Watch(watcher), Box::new(|| {})))
    }

    fn watched_devices(
        &self,
        id: u32,
        subsystems: Vec<String>,
    ) -> io::Result<(Running, Box<dyn FnOnce()>)> {
        let tell = self.tell.clone();
        let running = Arc::downgrade(&self.running);
        let watch = device_changes::watch(subsystems, move |heard| {
            let Some(running) = running.upgrade() else {
                return;
            };
            // Under the lock, so nothing is told after `Unwatch` ends it.
            let mut running = running.lock().unwrap();
            if !matches!(running.get(&id), Some(Running::Devices(_))) {
                return;
            }
            match heard {
                device_changes::Heard::Changed(subsystem) => tell(HostMessage::SystemEvent {
                    id,
                    event: SystemEvent::DeviceChanged {
                        subsystem: subsystem.into(),
                    },
                }),
                device_changes::Heard::Failed(error) => {
                    running.remove(&id);
                    tell(HostMessage::SystemEnd {
                        id,
                        end: SystemEnd::Failed {
                            error: error_of(error),
                        },
                    });
                }
            }
        })?;
        Ok((Running::Devices(watch), Box::new(|| {})))
    }

    /// Register `child`, and return what starts its output and its waiter.
    ///
    /// `terminal` is the near end of the child's terminal, when it has one:
    /// then its output and stdin go through it.
    fn spawned(
        &self,
        id: u32,
        mut child: Child,
        terminal: Option<OwnedFd>,
    ) -> io::Result<(Running, Box<dyn FnOnce()>)> {
        let group = libc::pid_t::try_from(child.id()).expect("a pid fits a pid_t");
        let (stdin, on_terminal) = match &terminal {
            Some(near) => (Some(writer(File::from(near.try_clone()?))), {
                let ended = terminals::Ended::new()?;
                let raise = ended.try_clone()?;
                Some((File::from(near.try_clone()?), ended, raise))
            }),
            None => (child.stdin.take().map(writer), None),
        };
        let (stdout, stderr) = (child.stdout.take(), child.stderr.take());
        let tell = self.tell.clone();
        let running = self.running.clone();
        let go = move || {
            let readers = [
                stdout.map(|out| reader(tell.clone(), id, Stream::Stdout, out)),
                stderr.map(|err| reader(tell.clone(), id, Stream::Stderr, err)),
            ];
            // Wait without reaping, and stop `Kill` from reaching the group
            // before reaping it, so a signal never reaches a reused pid.
            let exited = move || {
                // SAFETY: `siginfo_t` is plain data, `exited` is valid to
                // write to, and the pid is this process's own child.
                unsafe {
                    let mut exited: libc::siginfo_t = std::mem::zeroed();
                    libc::waitid(
                        libc::P_PID,
                        group as libc::id_t,
                        &mut exited,
                        libc::WEXITED | libc::WNOWAIT,
                    )
                };
            };
            let on_terminal = on_terminal.map(|(near, ended, raise)| {
                let tell = tell.clone();
                let reader = thread::spawn(move || {
                    terminals::read_until(near, &ended, |bytes| {
                        tell(HostMessage::SystemEvent {
                            id,
                            event: SystemEvent::Output {
                                stream: Stream::Stdout,
                                data: STANDARD.encode(bytes),
                            },
                        });
                    });
                });
                (reader, raise)
            });
            thread::spawn(move || {
                match on_terminal {
                    // A process it left behind may hold the terminal, so the
                    // exit, not the hang-up, ends its output.
                    Some((reader, raise)) => {
                        exited();
                        raise.raise();
                        reader.join().expect("a reader does not panic");
                    }
                    // All output goes out before the end.
                    None => {
                        readers.into_iter().flatten().for_each(|reader| {
                            reader.join().expect("a reader does not panic");
                        });
                        exited();
                    }
                }
                running.lock().unwrap().remove(&id);
                let end = match child.wait() {
                    Ok(status) => SystemEnd::Exited {
                        code: status.code(),
                        signal: status.signal(),
                    },
                    Err(err) => SystemEnd::Failed {
                        error: error_of(err),
                    },
                };
                tell(HostMessage::SystemEnd { id, end });
            });
        };
        Ok((
            Running::Process {
                group,
                stdin,
                terminal,
            },
            Box::new(go),
        ))
    }
}

impl Drop for System {
    /// Kill every process and end every watch and match. Each process's waiter
    /// still reaps it.
    ///
    /// A process on a terminal gets `SIGHUP`, as closing a terminal sends: a
    /// shell passes it on to its jobs, which `SIGKILL` would leave running in
    /// groups of their own.
    fn drop(&mut self) {
        self.calls.end();
        // Taken out first, so the watches drop outside the lock; see `Unwatch`.
        let ended: Vec<Running> = self
            .running
            .lock()
            .unwrap()
            .drain()
            .map(|(_, running)| running)
            .collect();
        for running in ended {
            match running {
                Running::Process {
                    group, terminal, ..
                } => {
                    let signal = match terminal {
                        Some(_) => libc::SIGHUP,
                        None => libc::SIGKILL,
                    };
                    // SAFETY: as in `handle`'s `Kill`.
                    unsafe { libc::kill(-group, signal) };
                }
                Running::Watch(watcher) => drop(watcher),
                Running::Devices(watch) => drop(watch),
                // The match's iterator holds the connection too, so it must be
                // closed rather than dropped. An error is a connection already
                // gone.
                Running::Match(matching) => {
                    let _ = zbus::block_on(matching.connection.close());
                }
                Running::Listening(listener) => drop(listener),
                Running::VirtualMonitor(lease) => drop(lease),
                Running::Pointer(lease) => drop(lease),
                Running::Agent(lease) => drop(lease),
            }
        }
    }
}

/// A thread that writes what it is sent to `stdin`, so a process that is not
/// reading cannot block the connection.
fn writer(mut stdin: impl Write + Send + 'static) -> Sender<Vec<u8>> {
    let (send, received) = channel::<Vec<u8>>();
    thread::spawn(move || {
        // Ends when the sender is dropped, which closes the pipe, or when the
        // process closes its end.
        for bytes in received {
            if stdin.write_all(&bytes).is_err() {
                break;
            }
        }
    });
    send
}

/// A thread that sends what `from` produces as `stream` output of `id`.
fn reader(
    tell: Tell,
    id: u32,
    stream: Stream,
    mut from: impl Read + Send + 'static,
) -> thread::JoinHandle<()> {
    thread::spawn(move || {
        let mut buffer = vec![0; CHUNK];
        // A read error ends the stream like an EOF; the exit status says what
        // happened to the process.
        while let Ok(read @ 1..) = from.read(&mut buffer) {
            tell(HostMessage::SystemEvent {
                id,
                event: SystemEvent::Output {
                    stream,
                    data: STANDARD.encode(&buffer[..read]),
                },
            });
        }
    })
}

/// Up to `length` bytes of `path` from `offset`, or the rest of it.
fn read_range(path: &Path, offset: u64, length: Option<u64>) -> io::Result<Vec<u8>> {
    let mut file = std::fs::File::open(path)?;
    file.seek(SeekFrom::Start(offset))?;
    let mut bytes = Vec::new();
    match length {
        Some(length) => file.take(length).read_to_end(&mut bytes),
        None => file.read_to_end(&mut bytes),
    }?;
    Ok(bytes)
}

/// Write through a temporary file beside `path`, renamed over it. The file
/// keeps its mode and any link to it.
fn written_atomically(path: &Path, bytes: &[u8], id: u32) -> io::Result<()> {
    let (path, held) = match path.canonicalize() {
        Ok(file) => {
            let held = std::fs::metadata(&file)?.permissions();
            (file, Some(held))
        }
        Err(why) if why.kind() == io::ErrorKind::NotFound => (path.to_path_buf(), None),
        Err(why) => return Err(why),
    };
    let name = path
        .file_name()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "no file name"))?;
    let mut temporary = name.to_owned();
    temporary.push(format!(".domicile-{}-{id}", std::process::id()));
    let temporary = path.with_file_name(temporary);
    written_with(&temporary, bytes, held)
        .and_then(|()| std::fs::rename(&temporary, &path))
        .inspect_err(|_| {
            // The write failed already; a leftover temporary is the lesser
            // problem, and the error reported is the write's.
            let _ = std::fs::remove_file(&temporary);
        })
}

/// Write a new file at `path` with the permissions `held`, or the default ones.
fn written_with(path: &Path, bytes: &[u8], held: Option<Permissions>) -> io::Result<()> {
    let mut file = std::fs::File::create(path)?;
    // Before the bytes go in, so a private file's are never readable by others.
    if let Some(held) = held {
        file.set_permissions(held)?;
    }
    file.write_all(bytes)
}

fn file_type(of: std::fs::FileType) -> FileType {
    if of.is_symlink() {
        FileType::Symlink
    } else if of.is_dir() {
        FileType::Directory
    } else if of.is_file() {
        FileType::File
    } else {
        FileType::Other
    }
}

fn number(signal: Signal) -> libc::c_int {
    match signal {
        Signal::Hup => libc::SIGHUP,
        Signal::Int => libc::SIGINT,
        Signal::Term => libc::SIGTERM,
        Signal::Kill => libc::SIGKILL,
        Signal::Usr1 => libc::SIGUSR1,
        Signal::Usr2 => libc::SIGUSR2,
    }
}

/// The reply refusing call `id` before it runs, for `locked_out` and
/// `refused_to_an_app`.
fn refusal(id: u32, kind: SystemErrorKind, message: &str) -> HostMessage {
    HostMessage::SystemReply {
        id,
        reply: failed(SystemError {
            kind,
            message: message.into(),
        }),
    }
}

fn failed(error: SystemError) -> SystemReply {
    SystemReply::Failed { error }
}

/// A system call's id, read from one whose request does not parse.
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum SystemCall {
    SystemRequest { id: u32 },
}

/// Why a call failed, before it is told to the page.
enum Failure {
    Io(io::Error),
    Dbus(zbus::Error),
    Body(NotABody),
    /// Already told as the page will be.
    Said(SystemError),
}

impl From<SystemError> for Failure {
    fn from(err: SystemError) -> Failure {
        Failure::Said(err)
    }
}

impl From<io::Error> for Failure {
    fn from(err: io::Error) -> Failure {
        Failure::Io(err)
    }
}

impl From<zbus::Error> for Failure {
    fn from(err: zbus::Error) -> Failure {
        Failure::Dbus(err)
    }
}

impl From<NotABody> for Failure {
    fn from(err: NotABody) -> Failure {
        Failure::Body(err)
    }
}

impl From<Failure> for SystemError {
    fn from(failure: Failure) -> SystemError {
        match failure {
            Failure::Io(err) => error_of(err),
            Failure::Dbus(zbus::Error::MethodError(name, text, _)) => SystemError {
                kind: SystemErrorKind::Dbus,
                message: match text {
                    Some(text) => format!("{name}: {text}"),
                    None => name.to_string(),
                },
            },
            // A method error whose name the D-Bus spec defines.
            Failure::Dbus(zbus::Error::FDO(err)) => SystemError {
                kind: SystemErrorKind::Dbus,
                message: match err.description() {
                    Some(text) => format!("{}: {text}", err.name()),
                    None => err.name().to_string(),
                },
            },
            // A name that is not a bus, object or member name.
            Failure::Dbus(
                err @ (zbus::Error::InvalidName(_)
                | zbus::Error::InvalidNameConversion { .. }
                | zbus::Error::InvalidObjectPath
                | zbus::Error::IncorrectType
                | zbus::Error::SignatureMismatch(..)
                | zbus::Error::SignatureParse(_)),
            ) => SystemError {
                kind: SystemErrorKind::InvalidInput,
                message: err.to_string(),
            },
            Failure::Dbus(err) => SystemError {
                kind: SystemErrorKind::Other,
                message: err.to_string(),
            },
            Failure::Body(err) => SystemError {
                kind: SystemErrorKind::InvalidInput,
                message: err.to_string(),
            },
            Failure::Said(err) => err,
        }
    }
}

impl Calls {
    /// The connection `bus`'s calls share, made on the first call and again
    /// after the bus closed it.
    ///
    /// The `running` matches hear what is sent to it alone, as a service does
    /// that answers a call with signals to its caller: iio-sensor-proxy, to a
    /// client that claimed a sensor. Their own connections never get it.
    fn connection(
        self: &Arc<Self>,
        bus: Bus,
        connect: &Connect,
        tell: &Tell,
        running: &Arc<Mutex<HashMap<u32, Running>>>,
    ) -> zbus::Result<Connection> {
        let mut connections = self.connections.lock().unwrap();
        match connections.get(&bus) {
            Some(connection) if !connection.is_closed() => Ok(connection.clone()),
            _ => {
                let connection = connect(bus)?;
                connections.insert(bus, connection.clone());
                let mut messages = MessageStream::from(&connection);
                let (calls, tell, running) = (self.clone(), tell.clone(), running.clone());
                thread::spawn(move || {
                    while let Some(message) = calls.next(&mut messages) {
                        addressed(bus, &message, &tell, &running);
                    }
                });
                Ok(connection)
            }
        }
    }

    /// The next of `messages`; `None` once their connection breaks or the
    /// system ends.
    fn next(&self, messages: &mut MessageStream) -> Option<Message> {
        let thread = thread::current().id();
        let next = zbus::block_on(poll_fn(|context| {
            // Before the flag is read, so an end between the two wakes it.
            self.hearing
                .lock()
                .unwrap()
                .insert(thread, context.waker().clone());
            if self.ended.load(Ordering::SeqCst) {
                Poll::Ready(None)
            } else {
                Pin::new(&mut *messages)
                    .poll_next(context)
                    .map(|next| next.and_then(Result::ok))
            }
        }));
        self.hearing.lock().unwrap().remove(&thread);
        next
    }

    fn end(&self) {
        self.ended.store(true, Ordering::SeqCst);
        for (_, waker) in self.hearing.lock().unwrap().drain() {
            waker.wake();
        }
    }
}

/// Tell a signal sent to the calls' connection alone to each match on `bus`
/// that it fits.
fn addressed(bus: Bus, message: &Message, tell: &Tell, running: &Mutex<HashMap<u32, Running>>) {
    if message.message_type() != message::Type::Signal || message.header().destination().is_none() {
        return;
    }
    let fitting: Vec<(u32, OwnedMatchRule, Connection)> = running
        .lock()
        .unwrap()
        .iter()
        .filter_map(|(id, running)| match running {
            Running::Match(matching)
                if matching.bus == bus && matching.rule.matches(message).unwrap_or(false) =>
            {
                Some((*id, matching.rule.clone(), matching.connection.clone()))
            }
            _ => None,
        })
        .collect();
    for (id, rule, connection) in fitting {
        if is_from_its_sender(message, &rule, &connection) {
            told(id, message, tell, running);
        }
    }
}

/// Whether the sender `rule` names has sent `message`. A message says who sent
/// it by a unique name, so the bus is asked who has a well-known one, over the
/// match's `connection`: the calls' one reads nothing meanwhile.
fn is_from_its_sender(message: &Message, rule: &OwnedMatchRule, connection: &Connection) -> bool {
    match rule.sender() {
        Some(BusName::WellKnown(name)) => zbus::block_on(connection.call_method(
            Some("org.freedesktop.DBus"),
            "/org/freedesktop/DBus",
            Some("org.freedesktop.DBus"),
            "GetNameOwner",
            &(name.as_str(),),
        ))
        .and_then(|owner| owner.body().deserialize::<String>())
        .is_ok_and(|owner| {
            message
                .header()
                .sender()
                .is_some_and(|sender| sender.as_str() == owner)
        }),
        // `MatchRule::matches` has compared a unique one.
        Some(BusName::Unique(_)) | None => true,
    }
}

/// A message's body as JSON text, and the signature it is read by.
///
/// A body of one structure has the same signature as a body of its fields, so
/// it is written as its fields.
fn body_of(message: &zbus::Message) -> zbus::Result<(String, String)> {
    let body = message.body();
    let signature = body.signature();
    let values = match signature {
        Signature::Unit => Vec::new(),
        _ => body.deserialize::<Structure>()?.into_fields(),
    };
    Ok((signature.to_string_no_parens(), dbus_json::written(&values)))
}

/// Tell each signal `signals` yields as an event of match `id`, until the
/// match is stopped or its connection breaks.
fn matched(
    id: u32,
    mut signals: MessageStream,
    tell: &Tell,
    running: &Mutex<HashMap<u32, Running>>,
) {
    // An error is the connection breaking.
    while let Some(Ok(signal)) = zbus::block_on(signals.next()) {
        if !told(id, &signal, tell, running) {
            return;
        }
    }
}

/// Tell `signal` as an event of match `id`, and whether the match goes on: a
/// signal nobody can read ends it.
fn told(id: u32, signal: &Message, tell: &Tell, running: &Mutex<HashMap<u32, Running>>) -> bool {
    let event = body_of(signal).map(|(signature, body)| {
        let header = signal.header();
        SystemEvent::Signal {
            sender: header
                .sender()
                .map(|name| name.to_string())
                .unwrap_or_default(),
            path: header
                .path()
                .map(|path| path.to_string())
                .unwrap_or_default(),
            interface: header
                .interface()
                .map(|name| name.to_string())
                .unwrap_or_default(),
            member: header
                .member()
                .map(|name| name.to_string())
                .unwrap_or_default(),
            signature,
            body,
        }
    });
    // Under the lock, so nothing is told after `Unwatch` ends it.
    let mut running = running.lock().unwrap();
    if !matches!(running.get(&id), Some(Running::Match(_))) {
        return false;
    }
    match event {
        Ok(event) => {
            tell(HostMessage::SystemEvent { id, event });
            true
        }
        Err(failure) => {
            running.remove(&id);
            tell(HostMessage::SystemEnd {
                id,
                end: SystemEnd::Failed {
                    error: Failure::from(failure).into(),
                },
            });
            false
        }
    }
}

/// Joins match `id` to its bus again once the bus closed its connection,
/// waiting between tries, and says what it missed. `None` once the match has
/// ended.
fn rejoined(
    id: u32,
    join: &dyn Fn() -> zbus::Result<(Match, MessageStream)>,
    tell: &Tell,
    running: &Mutex<HashMap<u32, Running>>,
) -> Option<MessageStream> {
    let mut wait = FIRST_REJOIN;
    loop {
        if !running.lock().unwrap().contains_key(&id) {
            return None;
        }
        match join() {
            Ok((joined, signals)) => {
                // Under the lock, so nothing is told after `Unwatch` ends it.
                let mut running = running.lock().unwrap();
                let matching = running.get_mut(&id)?;
                *matching = Running::Match(Box::new(joined));
                tell(HostMessage::SystemEvent {
                    id,
                    event: SystemEvent::Missed,
                });
                return Some(signals);
            }
            // The bus has not come back yet.
            Err(_) => {
                thread::sleep(wait);
                wait = (wait * 2).min(LAST_REJOIN);
            }
        }
    }
}

fn error_of(err: io::Error) -> SystemError {
    let kind = match err.kind() {
        io::ErrorKind::NotFound => SystemErrorKind::NotFound,
        io::ErrorKind::PermissionDenied => SystemErrorKind::PermissionDenied,
        io::ErrorKind::AlreadyExists => SystemErrorKind::AlreadyExists,
        io::ErrorKind::NotADirectory => SystemErrorKind::NotADirectory,
        io::ErrorKind::IsADirectory => SystemErrorKind::IsADirectory,
        io::ErrorKind::InvalidInput | io::ErrorKind::InvalidData => SystemErrorKind::InvalidInput,
        _ => SystemErrorKind::Other,
    };
    SystemError {
        kind,
        message: err.to_string(),
    }
}

//! The requests a running desktop answers on its control socket, and its
//! responses: one JSON object a line, each way. The desktop answers them in
//! `domicile_launch::control`; [`crate::socket`] asks them.

use std::path::PathBuf;

use domicile_protocol::{
    AgentReach, ConfigKey, ConfigOverride, DeskRect, DeskShot, DesktopStatus, DisplayChange,
    EmulatedInput, HostMessage, KnownAgents, ListedDisplay, ListedInput, ListedWindow, LockReadout,
    LogLevel, LogLevels, MonitorInfo, Scale, ScriptedRecording, ShellBinding, ShellCommandHelp,
    Subsystem, Theme, WatchTopic, WindowAct,
};
use serde::{Deserialize, Serialize};

use crate::browser_profiles::BrowserProfileList;
use crate::desk_keys::DeskKeys;
use crate::engine_flags::{EngineFlags, FlagChoice};
use crate::extensions::{ExtensionSettings, InstalledExtension};
use crate::history::{BrowsingData, HistoryItem, HistoryQuery, ImportedVisit};
use crate::media_devices::{MediaDevices, MediaKind};
use crate::shell_origin::ShellOrigin;
use crate::site_data::SiteData;
use crate::site_permissions::{SitePermission, SiteSettings};
use crate::site_privacy::{SitePrivacy, SitePrivacyChange};

/// A request to a running desktop.
///
/// Each variant needs a matching CLI verb in `domicile_launch::cli`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Request {
    /// Report the shell this desktop is running.
    WhichShell,
    /// Serve this shell instead.
    ///
    /// The client resolves the paths (see `domicile_launch::shell_path::Shell`)
    /// because the desktop does not share its working directory. With
    /// `dev_server`, `root` is `domicile dev`'s socket. `origins` are those
    /// the shell's `package.json` names.
    LoadShell {
        root: PathBuf,
        module: PathBuf,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        dev_server: bool,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        origins: Vec<ShellOrigin>,
    },
    /// Open this URL in a browser window: in browser profile `profile`, or
    /// with none in the one its site opens in. The client converts paths
    /// with `domicile_launch::address`.
    ///
    /// With `agent`, it opens for that agent session: the shell opens it
    /// without the user's focus, and the agent's seat holds it (`domicile
    /// open --agent`).
    OpenUrl {
        url: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        profile: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        agent: Option<u32>,
    },
    /// Open this URL in an app window: a browser window the shell draws
    /// without an address bar. See `docs/architecture/WEB-APPS.md`.
    ///
    /// With an `id`, `reuse` says what to do when an app window with that id
    /// is open.
    OpenApp {
        url: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        id: Option<String>,
        #[serde(default)]
        reuse: AppReuse,
        /// The browser profile a new window opens in, or with none the one
        /// its site opens in.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        profile: Option<String>,
    },
    /// Run the app module `module` under `root` in an app window. The client
    /// resolves both (`domicile_launch::app_entry`). See
    /// `docs/architecture/APP-MODULES.md`. With `fragment`, the window opens
    /// at `#<fragment>`, which the app reads as `location.hash`.
    RunApp {
        root: PathBuf,
        module: PathBuf,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fragment: Option<String>,
    },
    /// Start `command` as the compositor starts an app from the launcher,
    /// with the desktop's environment, in its own scope. `domicile open`
    /// asks this for the handler it picks, so a link the engine opens starts
    /// its app as one the user started. With `agent`, it is started for
    /// that agent session, whose seat holds its windows (`domicile exec
    /// --agent`).
    Launch {
        command: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        agent: Option<u32>,
    },
    /// Hand `url` to the shell page that claims its scheme, such as
    /// `mailto`. Answered [`Response::Opened`], or [`Response::Unclaimed`]
    /// when no page claims it. `domicile open` asks this before it picks
    /// an application. See `SystemRequest::OpenLink`.
    OpenLink { url: String },
    /// Write a PNG of the whole desk to this absolute path, or, with no
    /// `file`, take the shell's interactive screenshot.
    ///
    /// The client makes the path absolute, as for `LoadShell`. See
    /// `SystemRequest::Screenshot` for where the interactive one is saved.
    Screenshot { file: Option<PathBuf> },
    /// Record the screen: the shell's picker, or what `scripted` names with
    /// no picker, until the recording is stopped. See
    /// `SystemRequest::ScreenRecord`.
    ScreenRecord {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        scripted: Option<ScriptedRecording>,
    },
    /// Send this command to the shell, as a `send-shell` keybinding would,
    /// for agent session `agent` if given. See `SystemRequest::SendShell`.
    SendShell {
        command: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        agent: Option<u32>,
    },
    /// Report the files the Settings app edits. Asked by
    /// `domicile-app-host`, which reads and writes them itself.
    SettingsFiles,
    /// Report every permission's default and every site's own setting. The
    /// engine keeps them.
    SitePermissions,
    /// Store one site's setting in the engine.
    SetSitePermission { site: SitePermission },
    /// Report every browser profile's sites with their own ad blocking. The
    /// engine keeps them.
    SitePrivacy,
    /// Set one site's ad blocking in a browser profile, or go back to the
    /// profile's.
    SetSitePrivacy { change: SitePrivacyChange },
    /// Load the unpacked extension in this absolute directory into every
    /// browser profile. It stays until uninstalled.
    LoadUnpacked { directory: PathBuf },
    /// Uninstall an extension the config did not install.
    UninstallExtension { id: String },
    /// Report the ids of the extensions the config installed, which only the
    /// config uninstalls.
    ConfigExtensions,
    /// Report the engine's cameras and microphones, most preferred first.
    MediaDevices,
    /// Give this device to sites that ask for a `kind` without naming one.
    SetMediaDevice { kind: MediaKind, id: String },
    /// Report every extension installed in the engine's profile.
    Extensions,
    /// Enable or disable an extension, in browser profile `profile` or the
    /// shell's own.
    SetExtensionEnabled {
        id: String,
        enabled: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        profile: Option<String>,
    },
    /// Report the desk's browser profiles and the sites that open outside the
    /// default one.
    BrowserProfiles,
    /// Open `site` in browser profile `profile` from now on. The default
    /// profile unpins it.
    PinBrowserSite { site: String, profile: String },
    /// Change each of `settings` that is set on an extension.
    ConfigureExtension {
        id: String,
        settings: ExtensionSettings,
    },
    /// Search the engine's history.
    History(HistoryQuery),
    /// Report when a page was visited.
    Visits { url: String },
    /// Delete the visits made at these times.
    DeleteHistory { visits: Vec<f64> },
    /// Add visits made in another browser, but for those already there.
    ImportVisits { visits: Vec<ImportedVisit> },
    /// Delete every visit `import_visits` added.
    RemoveImportedVisits,
    /// Clear the engine's browsing data.
    ClearBrowsingData(BrowsingData),
    /// Report every host that stores data in the engine's profile.
    SiteData,
    /// Clear everything one host stores.
    ClearSiteData { host: String },
    /// Report every one of Chromium's flags the engine was built with.
    EngineFlags,
    /// Set one of Chromium's flags, for the engine's next start.
    SetEngineFlag(FlagChoice),
    /// Set every one of Chromium's flags to its default, for the engine's
    /// next start.
    ResetEngineFlags,
    /// Start the engine again. Apps keep their windows; browser windows close.
    RestartEngine,
    /// Turn the touchpads' disable-while-typing on, off or over, or with no
    /// `to`, report it. See `docs/RUNNING-A-DESKTOP.md#disable-while-typing`.
    DisableWhileTyping {
        #[serde(default)]
        to: Option<Switch>,
    },
    /// Set the desktop's light or dark theme, or with no `to`, report it. The
    /// compositor owns the theme, so this works with any shell.
    Theme {
        #[serde(default)]
        to: Option<ThemeChange>,
    },
    /// Report each lit monitor under the names a display profile can call it
    /// by. Asked by `domicile-app-host`, so Settings offers HDR only where a
    /// monitor takes it.
    Monitors,
    /// Lay `value`, JSON text, over the config at `path` until the desktop
    /// stops. Answered with the temporary changes. Asked by
    /// `domicile-app-host` for Settings. See `docs/SETTINGS.md`.
    SetConfigOverride { path: Vec<ConfigKey>, value: String },
    /// End the temporary changes at or under each of `paths`.
    ResetConfigOverrides { paths: Vec<Vec<ConfigKey>> },
    /// Report the temporary changes to the config.
    ConfigOverrides,
    /// Report every display: its names, mode, layout and whether it is lit.
    /// The compositor owns the displays, so this works with any shell.
    Displays,
    /// Report every window, native and browser.
    Windows,
    /// Report the shell, the theme, the lock, the keymap, whether the screens
    /// are off, and what holds them on or captures the desktop.
    Status,
    /// Report the commands the shell runs for [`Request::SendShell`], as its
    /// pages described them.
    ShellCommands,
    /// Report what the shell says can follow `command`, the `send-shell`
    /// words typed so far. See `SystemRequest::CompleteShell`.
    CompleteShell { command: Vec<String> },
    /// Report the keys and gestures the shell binds, in each binding mode.
    ShellBindings,
    /// Report every shortcut the shell and applications hold, each with what
    /// it does. Asked by `domicile-app-host` for Settings › Keyboard.
    DeskKeys,
    /// Report the keyboards, pointers and touch devices the engine reads.
    Inputs,
    /// Report how long nobody has used the desktop, in whole seconds. Asked
    /// by Electron apps' `powerMonitor.getSystemIdleTime`.
    IdleTime,
    /// Report the calls a locked desktop still runs for its lock screen, so
    /// the user can audit them.
    LockReadouts,
    /// Report the agents let in now and those remembered. Asked by
    /// `domicile-app-host` for Settings › Agents.
    Agents,
    /// End agent session `session`, as the bar's Stop does.
    StopAgent { session: u32 },
    /// Make the remembered agent `agent` ask again next time.
    ForgetAgent { agent: String },
    /// Turn every monitor off until input or [`Request::WakeDisplays`], or
    /// only `display`, by any name a profile matches it by, until it is woken. The
    /// compositor owns the monitors, so this works with any shell. See
    /// `docs/IDLE.md#sleeping-on-demand`.
    SleepDisplays {
        #[serde(default)]
        display: Option<String>,
    },
    /// Light the monitors again, after [`Request::SleepDisplays`] or idle
    /// blanking, or only `display`.
    WakeDisplays {
        #[serde(default)]
        display: Option<String>,
    },
    /// Add a virtual monitor for as long as the connection is open. Answered
    /// with [`Response::VirtualMonitor`]; each later line is a
    /// [`Request::ResizeVirtualMonitor`]. See `domicile monitor`.
    VirtualMonitor {
        name: String,
        width: u32,
        height: u32,
        refresh_mhz: u32,
        #[serde(default)]
        scale: Scale,
    },
    /// Lock the desktop. The compositor owns the lock, so this works with
    /// any shell that draws a lock screen.
    Lock,
    /// Focus, close or kill the window `id`, as `domicile list-windows`
    /// prints it, or the window agent session `agent`'s keyboard is in, or
    /// the user's when neither is given. With `agent`, only a window its seat
    /// holds.
    ActOnWindow {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        id: Option<String>,
        act: WindowAct,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        agent: Option<u32>,
    },
    /// Write a PNG of the desk, or of its `area`, to `file`, its longer
    /// side at most `fit` pixels, with private windows blacked out when
    /// `hide_private`. See `domicile screenshot --fit`.
    ShootDesk {
        file: PathBuf,
        fit: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        area: Option<DeskRect>,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        hide_private: bool,
    },
    /// Send `input` to the desk, or to agent session `agent`'s own seat,
    /// focusing `window` with that keyboard first when given. See `domicile
    /// pointer`, `key` and `type`.
    Emulate {
        input: Vec<EmulatedInput>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        agent: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        window: Option<String>,
    },
    /// Ask the user to hand agent session `agent` window `window`, as
    /// `list-windows` prints it, which they are using or took from it,
    /// saying `why`. Answers once the user does, or after
    /// `domicile_protocol::ASKING_FOR_A_WINDOW`. See `domicile
    /// ask-for-window`.
    AskForWindow {
        agent: u32,
        window: String,
        why: String,
    },
    /// Send DevTools Protocol `method` with `params` to browser window
    /// `window`, as `domicile list-windows` prints it, or to its view
    /// `view`, for agent session `agent` when given. Without `window`, to
    /// the window `agent`'s keyboard is in, or the user's. See `domicile
    /// agent-pipe`.
    #[serde(rename = "devtools")]
    DevTools {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        window: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        agent: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        view: Option<String>,
        method: String,
        params: serde_json::Value,
    },
    /// Open Chrome DevTools, for the user, on browser window `window`, as
    /// `domicile list-windows` prints it, or on its view `view`. Without
    /// `window`, on the window the user's keyboard is in. See `domicile
    /// devtools`.
    #[serde(rename = "open_devtools")]
    OpenDevTools {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        window: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        view: Option<String>,
    },
    /// Change how the monitor `display` is set up until the desktop
    /// restarts. See `domicile configure-display`.
    ConfigureDisplay {
        display: String,
        change: DisplayChange,
    },
    /// Log at `level`, for `subsystems` or, with none, for everything, until
    /// the desktop restarts. Answered with [`Response::LogLevels`]. See
    /// `domicile set-log-level`.
    SetLogLevel {
        level: LogLevel,
        #[serde(default)]
        subsystems: Vec<Subsystem>,
    },
    /// Go back to the levels the desktop started at. Answered with
    /// [`Response::LogLevels`].
    ResetLogLevels,
    /// The levels set since the desktop started.
    LogLevels,
    /// The lines the desktop kept, when they did not go to the journal.
    /// Answered with [`Response::RecentLogs`]. See `domicile logs`.
    RecentLogs,
    /// Write the desktop's logs, and what it is running on, where `to` says,
    /// with URLs and window titles hidden if `redact`. Answered with
    /// [`Response::ExportedLogs`] within [`EXPORT_WITHIN`]. See `domicile
    /// export-logs`.
    ExportLogs { to: ExportTo, redact: bool },
    /// Hear about `topics` for as long as the connection is open: each
    /// topic's answer at once, then again whenever it changes, each as a
    /// [`Response::Heard`]. See `domicile subscribe`.
    Subscribe { topics: Vec<WatchTopic> },
    /// Let agent `agent` see and use the desk for as long as the connection
    /// is open, as the user allows in the shell's dialog. Answered with
    /// [`Response::Agent`]; each later line is a [`Request::AgentDid`]. The
    /// desktop answers [`Response::Refused`] and hangs up when the user refuses
    /// or stops it, and [`Response::NotAsked`] when it could not ask them. It
    /// only hangs up when the compositor goes away. See `domicile agent`.
    /// `sign_in` is as in [`domicile_protocol::SystemRequest::Agent`].
    Agent {
        agent: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        sign_in: Option<String>,
    },
    /// Let the script `agent` in as [`Request::Agent`] does, to drive the
    /// desktop's browser windows. Answered with [`Response::Agent`]; every
    /// later line, both ways, is a DevTools Protocol message. `shell` adds
    /// the shell's page. Refused unless the config's `agents.debugging` is on
    /// and the user lets it reach the whole desk; the desktop hangs up once
    /// either stops being so. See `domicile debug-pipe`.
    DebugPipe {
        agent: String,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        shell: bool,
    },
    /// Note what the agent this connection holds did, for the shell to list.
    /// Not answered.
    AgentDid { said: String },
    /// Resize the monitor this connection holds. Not answered.
    ResizeVirtualMonitor {
        width: u32,
        height: u32,
        refresh_mhz: u32,
        #[serde(default)]
        scale: Scale,
    },
}

/// How long [`Request::ExportLogs`] may take: the desktop asks the
/// compositor three things and reads the journal.
pub const EXPORT_WITHIN: std::time::Duration = std::time::Duration::from_secs(30);

/// Where [`Request::ExportLogs`] writes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExportTo {
    /// This file.
    File(PathBuf),
    /// A file in this folder, which the desktop names for when it wrote it:
    /// `domicile-logs-2026-11-27-091203.txt`, in local time.
    Folder(PathBuf),
}

/// What [`Request::OpenApp`] does when an app window with its id is open.
#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema,
)]
#[serde(rename_all = "snake_case")]
pub enum AppReuse {
    /// Open another window.
    #[default]
    New,
    /// Bring the open one to the front.
    Focus,
    /// Load the address in the open one and bring it to the front.
    Navigate,
}

/// How [`Request::DisableWhileTyping`] changes the setting.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Switch {
    On,
    Off,
    Toggle,
}

/// How [`Request::Theme`] changes the theme.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ThemeChange {
    Light,
    Dark,
    Toggle,
}

/// The files the Settings app edits, as the desktop found them at startup.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SettingsFiles {
    /// The config file, which is missing until Settings creates it when the
    /// desktop found none. None when there is nowhere to create one.
    pub config: Option<PathBuf>,
    /// The JSON a module config evaluated to, which the compositor reads.
    pub evaluated: Option<PathBuf>,
    /// The shell's source file: an entry the desktop builds, or a module it
    /// serves as is. None for a package, which has no file to edit.
    pub shell: Option<PathBuf>,
    /// Where the served shell's declared options are: `options.json` beside
    /// its module. The file is missing for a shell that declares none.
    pub options: Option<PathBuf>,
}

/// A desktop's response.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Response {
    /// The absolute path of the module the desktop is serving, the directory
    /// it is served from, whether that is `domicile dev`'s socket instead, and
    /// the origins the shell may load from.
    ///
    /// Answers both `which-shell` and a successful `load-shell`. `domicile
    /// dev` loads the shell it replaced again from these.
    Shell {
        module: PathBuf,
        root: PathBuf,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        dev_server: bool,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        origins: Vec<ShellOrigin>,
    },

    /// The engine passed the address to the shell.
    ///
    /// The shell decides whether and where to open it, and does not report
    /// back.
    Opened,

    /// The compositor wrote the screenshot or the recording to this file.
    Captured { file: PathBuf },

    /// Answers `shoot_desk`: what the PNG shows.
    DeskShot { shot: DeskShot },

    /// Answers `devtools`: the method's result.
    #[serde(rename = "devtools")]
    DevTools { result: serde_json::Value },

    /// The user dismissed the shell's screenshot or recording dialog, or
    /// discarded the recording.
    Canceled,

    /// The user copied the screenshot to the clipboard from the shell's
    /// dialog, so no file was saved.
    Copied,

    /// No page of the shell claims the link's scheme.
    Unclaimed,

    /// A page of the shell ran the command, and printed `output` if it said
    /// anything, such as a query's JSON.
    Sent {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        output: Option<String>,
    },

    /// Answers `settings_files`.
    SettingsFiles { files: SettingsFiles },

    /// Answers `site_permissions`.
    SitePermissions(SiteSettings),

    /// Answers `site_privacy`.
    SitePrivacy { sites: Vec<SitePrivacy> },

    /// The engine stored the site's setting, the preferred media device or
    /// whether the extension is enabled.
    Stored,

    /// The engine loaded the unpacked extension, which has this id.
    LoadedUnpacked { id: String },

    /// The engine uninstalled the extension.
    Uninstalled,

    /// Answers `config_extensions`.
    ConfigExtensions { ids: Vec<String> },

    /// Answers `media_devices`.
    MediaDevices(MediaDevices),

    /// Answers `extensions`.
    Extensions { extensions: Vec<InstalledExtension> },

    /// Answers `browser_profiles`.
    BrowserProfiles(BrowserProfileList),

    /// Answers `history`.
    History { items: Vec<HistoryItem> },

    /// Answers `visits`.
    Visits { times: Vec<f64> },

    /// The engine deleted the visits.
    Deleted,

    /// The engine added this many visits.
    ImportedVisits { added: u32 },

    /// The engine cleared the browsing data or the host's site data.
    Cleared,

    /// Answers `site_data`.
    SiteData { sites: Vec<SiteData> },

    /// Answers `engine_flags`.
    EngineFlags(EngineFlags),

    /// Whether the touchpads rest while a keyboard types, after the request.
    DisableWhileTyping { enabled: bool },

    /// The desktop's theme, after the request.
    Theme { theme: Theme },
    /// The levels set since the desktop started.
    LogLevels { levels: LogLevels },
    /// Answers `recent_logs`: on the journal, nothing, since `journalctl`
    /// reads them; else the lines kept, oldest first.
    RecentLogs { journal: bool, lines: Vec<String> },
    /// The logs were written to `file`. `unhidden` says what redaction could
    /// not hide, and why.
    ExportedLogs {
        file: PathBuf,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        unhidden: Option<String>,
    },

    /// Answers `monitors`.
    Monitors { monitors: Vec<MonitorInfo> },

    /// Answers `set_config_override`, `reset_config_overrides` and
    /// `config_overrides`: the temporary changes after the request.
    ConfigOverrides { overrides: Vec<ConfigOverride> },

    /// Answers `displays`.
    Displays { displays: Vec<ListedDisplay> },

    /// Answers `windows`.
    Windows { windows: Vec<ListedWindow> },

    /// Answers `status`: the module being served, and what the compositor
    /// said.
    Status {
        shell: PathBuf,
        status: DesktopStatus,
    },

    /// Answers `shell_commands`.
    ShellCommands { commands: Vec<ShellCommandHelp> },

    /// Answers `complete_shell`.
    ShellValues { values: Vec<String> },

    /// Answers `shell_bindings`.
    ShellBindings { bindings: Vec<ShellBinding> },

    /// Answers `desk_keys`.
    DeskKeys(DeskKeys),

    /// Answers `inputs`.
    Inputs { inputs: Vec<ListedInput> },

    /// Answers `idle_time`. See [`HostMessage::IdleTime`](domicile_protocol::HostMessage::IdleTime).
    IdleTime { seconds: u64, local_seconds: u64 },

    /// Answers `lock_readouts`. See [`HostMessage::LockReadouts`](domicile_protocol::HostMessage::LockReadouts).
    LockReadouts { readouts: Vec<LockReadout> },

    /// Answers `agents`.
    Agents { agents: KnownAgents },

    /// The compositor turned the monitors off or on.
    Powered,

    /// The compositor did what was asked: locked the desktop, acted on a
    /// window, or stopped or forgot an agent.
    Done,

    /// What a [`Request::Subscribe`] heard: the compositor's answer for one
    /// of its topics, such as a `window_list`.
    Heard { message: HostMessage },

    /// The compositor added the virtual monitor, on this output.
    VirtualMonitor { output: String },

    /// The user let the agent reach this, as agent session `session`: the
    /// number `--agent` and `stop-agent` take.
    Agent { reach: AgentReach, session: u32 },

    /// The user was not asked about the agent, for example because the desktop
    /// is locked. Asked again later, they may be.
    NotAsked { why: String },

    /// The engine is starting, frozen, or being restarted after a crash, so it
    /// did not say it took `load-shell`'s shell. Asked again later, it may.
    EngineStarting { why: String },

    /// The request was unknown or could not be carried out.
    ///
    /// The protocol has no version number. A client from a different build
    /// gets this refusal, naming the request. For engine failures, `why` is the
    /// engine's message, shown in the user's terminal.
    Refused { why: String },
}

/// Encodes a message as one newline-terminated JSON line.
pub fn to_line<T: Serialize>(message: &T) -> String {
    let mut line = serde_json::to_string(message).expect("control messages always serialize");
    line.push('\n');
    line
}

/// Parses one response line, without its trailing newline.
pub fn parse_response(line: &str) -> Result<Response, serde_json::Error> {
    serde_json::from_str(line)
}

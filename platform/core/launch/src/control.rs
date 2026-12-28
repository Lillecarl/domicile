//! The protocol between `domicile <command>` and a running desktop.
//!
//! One JSON request line in, one response line out, per connection. This uses
//! the same newline-delimited JSON framing as the host protocol. The one
//! exceptions are [`Request::VirtualMonitor`], [`Request::Subscribe`] and
//! [`Request::Agent`], whose connections are held: see
//! [`crate::monitor_lending`], [`crate::subscription`] and
//! [`crate::agent_lending`].
//!
//! Lines come from a socket, so [`answer`] parses them strictly and refuses
//! anything else.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use domicile_control::desk_keys::DeskKeys;
use domicile_control::engine_flags::{EngineFlags, FlagChoice};
use domicile_control::{
    to_line, AppReuse, ExportTo, Request, Response, SettingsFiles, Switch, ThemeChange,
};
use domicile_host::system::DisplayPower;
use domicile_protocol::{
    focused_window, AgentReach, ChromeMessage, ConfigOverride, DeskRect, DeskShot, DesktopStatus,
    DisplayChange, EmulatedInput, KnownAgents, ListedDisplay, ListedInput, ListedWindow, LogLevels,
    MonitorInfo, ScriptedRecording, ShellBinding, ShellCommandHelp, Theme, WatchTopic, WindowAct,
    WindowKind, SHELL_WINDOW,
};
use serde::{Deserialize, Serialize};

use crate::command::{BrowserWindowLayout, PrivateArea};
use crate::command_socket::CommandError;
use crate::log_export::{file_name, report, Report};
use crate::log_levels::changed;
use crate::paint::Paint;
use crate::private_shots;
use crate::recent_log::{local_offset, Said};
use crate::shell_path::{Shell, ShellFiles};
use domicile_control::{
    browser_profiles::BrowserProfileList,
    extensions::{ExtensionSettings, InstalledExtension},
    history::{BrowsingData, HistoryItem, HistoryQuery, ImportedVisit},
    media_devices::{MediaDevices, MediaKind},
    site_data::SiteData,
    site_permissions::{SitePermission, SiteSettings},
    site_privacy::{SitePrivacy, SitePrivacyChange},
};

/// The file a built shell's declared options are written to, beside its
/// module. See `docs/WRITING-A-SHELL.md#options`.
pub const OPTIONS: &str = "options.json";

/// Tells the engine to serve a shell.
///
/// [`crate::command_socket::load_shell`] in a desktop; a closure in tests.
pub type LoadShell<'a> = &'a dyn Fn(&Shell) -> Result<(), CommandError>;

/// Tells the engine to open an address in the shell, in a browser profile or
/// with none in the one its site opens in, for an agent session if one is
/// named. Returns the window it opened, which an engine that predates agents'
/// browser windows doesn't name.
///
/// [`crate::command_socket::open_url`] in a desktop; a closure in tests.
pub type OpenUrl<'a> =
    &'a dyn Fn(&str, Option<&str>, Option<u32>) -> Result<Option<String>, String>;

/// Tells the engine to open an address in an app window with an id, or to
/// reuse the open one as [`AppReuse`] says, a new one in a browser profile or
/// with none in the one its site opens in.
///
/// [`crate::command_socket::open_app`] in a desktop; a closure in tests.
pub type OpenApp<'a> = &'a dyn Fn(&str, Option<&str>, AppReuse, Option<&str>) -> Result<(), String>;

/// Tells the engine to run an app module, at a fragment if one is named.
///
/// [`crate::command_socket::run_app`] in a desktop; a closure in tests.
pub type RunApp<'a> = &'a dyn Fn(&Path, &Path, Option<&str>) -> Result<(), String>;

/// Tells the compositor to start a program as an app, for an agent session
/// if one is named.
///
/// [`crate::compositor_socket::launch`] in a desktop; a closure in tests.
pub type Launch<'a> = &'a dyn Fn(&[String], Option<u32>) -> Result<(), String>;

/// Hands a link to the shell page that claims its scheme: true when one took
/// it, false when none claims it.
///
/// [`crate::compositor_socket::open_link`] in a desktop; a closure in tests.
pub type OpenLink<'a> = &'a dyn Fn(&str) -> Result<bool, String>;

/// Asks the engine where private pages are drawn.
///
/// [`crate::command_socket::private_areas`] in a desktop; a closure in tests.
pub type FindingPrivateAreas<'a> = &'a dyn Fn() -> Result<Vec<PrivateArea>, String>;

/// Tells the compositor to take a screenshot, into the file if one is given.
///
/// [`crate::compositor_socket::screenshot`] in a desktop; a closure in tests.
pub type Screenshot<'a> = &'a dyn Fn(Option<&Path>) -> Result<Shot, String>;

/// Tells the compositor to record the screen, and waits for the file, or
/// `None` when the user dismissed the picker or discarded the recording.
///
/// [`crate::compositor_socket::screen_record`] in a desktop; a closure in
/// tests.
/// It is given what to record with no picker, if anything.
pub type ScreenRecord<'a> =
    &'a dyn Fn(Option<ScriptedRecording>) -> Result<Option<PathBuf>, String>;

/// Tells the compositor to send the shell a command, for an agent session if
/// given.
///
/// [`crate::compositor_socket::send_shell`] in a desktop; a closure in tests.
pub type SendShell<'a> = &'a dyn Fn(&[String], Option<u32>) -> Result<Option<String>, String>;

/// Asks the engine for every permission's default and every site's own
/// setting.
///
/// [`crate::command_socket::site_permissions`] in a desktop; a closure in
/// tests.
pub type SitePermissions<'a> = &'a dyn Fn() -> Result<SiteSettings, String>;

/// Tells the engine to store a site's setting.
///
/// [`crate::command_socket::set_site_permission`] in a desktop; a closure in
/// tests.
pub type SetSitePermission<'a> = &'a dyn Fn(&SitePermission) -> Result<(), String>;

/// Asks the engine for every browser profile's sites with their own ad
/// blocking.
///
/// [`crate::command_socket::site_privacy`] in a desktop; a closure in tests.
pub type ListSitePrivacy<'a> = &'a dyn Fn() -> Result<Vec<SitePrivacy>, String>;

/// Tells the engine to set a site's ad blocking in a browser profile.
///
/// [`crate::command_socket::set_site_privacy`] in a desktop; a closure in
/// tests.
pub type SetSitePrivacy<'a> = &'a dyn Fn(&SitePrivacyChange) -> Result<(), String>;

/// Tells the engine to load an unpacked extension, returning its id.
///
/// [`crate::command_socket::load_unpacked`] in a desktop; a closure in tests.
pub type LoadUnpacked<'a> = &'a dyn Fn(&Path) -> Result<String, String>;

/// Tells the engine to uninstall an extension.
///
/// [`crate::command_socket::uninstall_extension`] in a desktop; a closure in
/// tests.
pub type UninstallExtension<'a> = &'a dyn Fn(&str) -> Result<(), String>;

/// Asks the engine for the ids of the extensions the config installed.
///
/// [`crate::command_socket::config_extensions`] in a desktop; a closure in
/// tests.
pub type ConfigExtensions<'a> = &'a dyn Fn() -> Result<Vec<String>, String>;

/// Asks the engine for its cameras and microphones.
///
/// [`crate::command_socket::media_devices`] in a desktop; a closure in tests.
pub type ListMediaDevices<'a> = &'a dyn Fn() -> Result<MediaDevices, String>;

/// Tells the engine which device sites get when they name none.
///
/// [`crate::command_socket::set_media_device`] in a desktop; a closure in
/// tests.
pub type SetMediaDevice<'a> = &'a dyn Fn(MediaKind, &str) -> Result<(), String>;

/// Asks the engine for every extension installed in its profile.
///
/// [`crate::command_socket::extensions`] in a desktop; a closure in tests.
pub type ListExtensions<'a> = &'a dyn Fn() -> Result<Vec<InstalledExtension>, String>;

/// Tells the engine to enable or disable an extension.
///
/// [`crate::command_socket::set_extension_enabled`] in a desktop; a closure in
/// tests.
pub type SetExtensionEnabled<'a> = &'a dyn Fn(&str, bool, Option<&str>) -> Result<(), String>;

/// Asks the engine for the desk's browser profiles.
///
/// [`crate::command_socket::browser_profiles`] in a desktop; a closure in
/// tests.
pub type ListBrowserProfiles<'a> = &'a dyn Fn() -> Result<BrowserProfileList, String>;

/// Tells the engine to open a site in a browser profile from now on.
///
/// [`crate::command_socket::pin_browser_site`] in a desktop; a closure in
/// tests.
pub type PinBrowserSite<'a> = &'a dyn Fn(&str, &str) -> Result<(), String>;

/// Tells the engine to change an extension's settings.
///
/// [`crate::command_socket::configure_extension`] in a desktop; a closure in
/// tests.
pub type ConfigureExtension<'a> = &'a dyn Fn(&str, &ExtensionSettings) -> Result<(), String>;

/// Asks the engine for the history rows a search finds.
///
/// [`crate::command_socket::history`] in a desktop; a closure in tests.
pub type SearchHistory<'a> = &'a dyn Fn(&HistoryQuery) -> Result<Vec<HistoryItem>, String>;

/// Asks the engine when a page was visited.
///
/// [`crate::command_socket::visits`] in a desktop; a closure in tests.
pub type ListVisits<'a> = &'a dyn Fn(&str) -> Result<Vec<f64>, String>;

/// Tells the engine to delete visits.
///
/// [`crate::command_socket::delete_history`] in a desktop; a closure in tests.
pub type DeleteHistory<'a> = &'a dyn Fn(&[f64]) -> Result<(), String>;

/// Tells the engine to add another browser's visits, and gives how many it
/// did not have.
///
/// [`crate::command_socket::import_visits`] in a desktop; a closure in tests.
pub type ImportVisits<'a> = &'a dyn Fn(&[ImportedVisit]) -> Result<u32, String>;

/// Tells the engine to delete every imported visit.
///
/// [`crate::command_socket::remove_imported_visits`] in a desktop; a closure
/// in tests.
pub type RemoveImportedVisits<'a> = &'a dyn Fn() -> Result<(), String>;

/// Tells the engine to clear browsing data.
///
/// [`crate::command_socket::clear_browsing_data`] in a desktop; a closure in
/// tests.
pub type ClearBrowsingData<'a> = &'a dyn Fn(&BrowsingData) -> Result<(), String>;

/// Asks the engine for every host that stores data.
///
/// [`crate::command_socket::site_data`] in a desktop; a closure in tests.
pub type ListSiteData<'a> = &'a dyn Fn() -> Result<Vec<SiteData>, String>;

/// Tells the engine to clear everything a host stores.
///
/// [`crate::command_socket::clear_site_data`] in a desktop; a closure in tests.
pub type ClearSiteData<'a> = &'a dyn Fn(&str) -> Result<(), String>;

/// Asks the engine for every one of Chromium's flags.
///
/// [`crate::command_socket::engine_flags`] in a desktop; a closure in tests.
pub type ListEngineFlags<'a> = &'a dyn Fn() -> Result<EngineFlags, String>;

/// Tells the engine to set one of Chromium's flags.
///
/// [`crate::command_socket::set_engine_flag`] in a desktop; a closure in tests.
pub type SetEngineFlag<'a> = &'a dyn Fn(&FlagChoice) -> Result<(), String>;

/// Tells the engine to set every flag to its default.
///
/// [`crate::command_socket::reset_engine_flags`] in a desktop; a closure in
/// tests.
pub type ResetEngineFlags<'a> = &'a dyn Fn() -> Result<(), String>;

/// Has the supervisor start the engine again.
///
/// [`crate::engine_starts::EngineStarts::restart`] in a desktop; a closure in
/// tests.
pub type RestartEngine<'a> = &'a dyn Fn() -> Result<(), String>;

/// Tells the engine whether the touchpads rest while a keyboard types, or with
/// none only asks, and returns whether they do.
///
/// [`crate::command_socket::disable_while_typing`] in a desktop; a closure in
/// tests.
pub type DisableWhileTyping<'a> = &'a dyn Fn(Option<bool>) -> Result<bool, String>;

/// Tells the compositor the theme, or with none only asks, and returns the
/// theme.
///
/// [`crate::compositor_socket::theme`] in a desktop; a closure in tests.
pub type Theming<'a> = &'a dyn Fn(Option<Theme>) -> Result<Theme, String>;

/// Tells the compositor to turn the monitors off or on.
///
/// [`crate::compositor_socket::power_displays`] in a desktop; a closure in
/// tests.
pub type PowerDisplays<'a> = &'a dyn Fn(DisplayPower, Option<&str>) -> Result<(), String>;

/// Asks the compositor to lock the desktop.
///
/// [`crate::compositor_socket::lock`] in a desktop; a closure in tests.
pub type Locking<'a> = &'a dyn Fn() -> Result<(), String>;

/// Asks the compositor to focus, close or kill a native window, by its
/// `ext-foreign-toplevel-list-v1` identifier.
///
/// [`crate::compositor_socket::act_on_window`] in a desktop; a closure in
/// tests.
pub type ActingOnWindows<'a> = &'a dyn Fn(&str, WindowAct) -> Result<(), String>;

/// Asks the compositor for a PNG of the desk, or an area of it, shrunk to
/// fit.
///
/// [`crate::compositor_socket::shoot_desk`] in a desktop; a closure in tests.
pub type ShootingTheDesk<'a> = &'a dyn Fn(&Path, u32, Option<DeskRect>) -> Result<DeskShot, String>;

/// A line `domicile agent` prints: what the user let it reach, with the
/// session `--agent` takes, e.g. `{"session":12,"type":"desk"}`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AgentLetIn {
    pub session: u32,
    #[serde(flatten)]
    pub reach: AgentReach,
}

/// Asks the compositor to send input to the desk.
///
/// [`crate::compositor_socket::emulate`] in a desktop; a closure in tests.
/// The second argument is the agent session whose seat takes it, or `None`
/// for the user's.
pub type Emulating<'a> = &'a dyn Fn(&[EmulatedInput], Option<u32>) -> Result<(), String>;

/// Asks the user to hand an agent session a window, saying why, and waits
/// for their answer: `Err` says why they did not.
pub type AskingForAWindow<'a> = &'a dyn Fn(u32, &str, &str) -> Result<(), String>;

/// Sends a DevTools Protocol method to a browser window, by its id in the
/// engine, and returns its result. The second argument is the agent session
/// it is sent for, if any: a page it drives copies to that seat's clipboard.
///
/// [`crate::command_socket::devtools`] in a desktop; a closure in tests.
pub type SendDevTools<'a> =
    &'a dyn Fn(&str, Option<u32>, &str, &serde_json::Value) -> Result<serde_json::Value, String>;

/// Opens Chrome DevTools for the user on a browser window's page, by its id in
/// the engine, or the shell's page.
///
/// [`crate::command_socket::open_devtools`] in a desktop; a closure in tests.
pub type OpenDevTools<'a> = &'a dyn Fn(&str) -> Result<(), String>;

/// Asks the compositor to change how a monitor is set up.
///
/// [`crate::compositor_socket::configure_display`] in a desktop; a closure in
/// tests.
pub type ConfiguringDisplays<'a> = &'a dyn Fn(&str, &DisplayChange) -> Result<(), String>;

/// The log levels set since the desktop started.
pub type ReadingLogLevels<'a> = &'a dyn Fn() -> LogLevels;

/// Sets the desktop's log levels, replacing those set before.
pub type SettingLogLevels<'a> = &'a dyn Fn(&LogLevels) -> Result<(), String>;

/// The desktop's lines this boot, oldest first: from the journal, or those
/// [`crate::recent_log`] kept.
pub type ReadingLogs<'a> = &'a dyn Fn() -> Result<Vec<Said>, String>;

/// Asks the compositor for the lit monitors.
///
/// [`crate::compositor_socket::monitors`] in a desktop; a closure in tests.
pub type ListMonitors<'a> = &'a dyn Fn() -> Result<Vec<MonitorInfo>, String>;

/// Sends the compositor a request of the temporary changes to the config, and
/// returns them after it.
///
/// [`crate::compositor_socket::config_overrides`] in a desktop; a closure in
/// tests.
pub type ChangingTheConfig<'a> = &'a dyn Fn(ChromeMessage) -> Result<Vec<ConfigOverride>, String>;

/// Asks the compositor for every display.
///
/// [`crate::compositor_socket::displays`] in a desktop; a closure in tests.
pub type ListDisplays<'a> = &'a dyn Fn() -> Result<Vec<ListedDisplay>, String>;

/// Asks the compositor for every window.
///
/// [`crate::compositor_socket::windows`] in a desktop; a closure in tests.
pub type ListWindows<'a> = &'a dyn Fn() -> Result<Vec<ListedWindow>, String>;

/// Asks the engine for each browser window's focus and size, which the
/// compositor's list lacks.
///
/// [`crate::command_socket::browser_windows`] in a desktop; a closure in
/// tests.
pub type ListBrowserLayouts<'a> = &'a dyn Fn() -> Result<Vec<BrowserWindowLayout>, String>;

/// Asks the compositor how the desktop is.
///
/// [`crate::compositor_socket::status`] in a desktop; a closure in tests.
pub type AskStatus<'a> = &'a dyn Fn() -> Result<DesktopStatus, String>;

/// Asks the compositor which commands the shell runs.
///
/// [`crate::compositor_socket::shell_commands`] in a desktop; a closure in
/// tests.
pub type ListShellCommands<'a> = &'a dyn Fn() -> Result<Vec<ShellCommandHelp>, String>;

/// Asks the shell what can follow the `send-shell` words typed.
///
/// [`crate::compositor_socket::complete_shell`] in a desktop; a closure in
/// tests.
pub type CompleteShell<'a> = &'a dyn Fn(&[String]) -> Result<Vec<String>, String>;

/// Asks the compositor which keys and gestures the shell binds.
///
/// [`crate::compositor_socket::shell_bindings`] in a desktop; a closure in
/// tests.
pub type ListShellBindings<'a> = &'a dyn Fn() -> Result<Vec<ShellBinding>, String>;

/// Asks the compositor which shortcuts the shell and applications hold.
///
/// [`crate::desk_keys::desk_keys`] in a desktop; a closure in tests.
pub type ListDeskKeys<'a> = &'a dyn Fn() -> Result<DeskKeys, String>;

/// Asks the compositor which input devices the engine reads.
///
/// [`crate::compositor_socket::inputs`] in a desktop; a closure in tests.
pub type ListInputs<'a> = &'a dyn Fn() -> Result<Vec<ListedInput>, String>;

/// Whole seconds nobody has used the desktop: with any input, and with this
/// computer's own devices. See [`HostMessage::IdleTime`](domicile_protocol::HostMessage::IdleTime).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct IdleTimes {
    pub seconds: u64,
    pub local_seconds: u64,
}

/// Asks the compositor how many whole seconds nobody has used the desktop.
///
/// [`crate::compositor_socket::idle_time`] in a desktop; a closure in tests.
pub type AskIdleTime<'a> = &'a dyn Fn() -> Result<IdleTimes, String>;

/// Asks the compositor for the agents it knows.
///
/// [`crate::compositor_socket::agents`] in a desktop; a closure in tests.
pub type ListAgents<'a> = &'a dyn Fn() -> Result<KnownAgents, String>;

/// Asks the compositor to end an agent's session.
///
/// [`crate::compositor_socket::stop_agent`] in a desktop; a closure in tests.
pub type StoppingAgents<'a> = &'a dyn Fn(u32) -> Result<(), String>;

/// Asks the compositor to forget a remembered agent.
///
/// [`crate::compositor_socket::forget_agent`] in a desktop; a closure in
/// tests.
pub type ForgettingAgents<'a> = &'a dyn Fn(&str) -> Result<(), String>;

/// What a request can learn about or do to the running desktop.
///
/// The dials reach the engine and the compositor; they are injected so
/// [`answer`] can be tested without sockets.
pub struct Desktop<'a> {
    /// The shell being served.
    pub shell: &'a Shell,
    pub files: &'a SettingsFiles,
    pub load: LoadShell<'a>,
    pub open: OpenUrl<'a>,
    pub open_app: OpenApp<'a>,
    pub run_app: RunApp<'a>,
    pub launch: Launch<'a>,
    pub open_link: OpenLink<'a>,
    pub capture: Screenshot<'a>,
    pub record: ScreenRecord<'a>,
    pub send: SendShell<'a>,
    pub permissions: SitePermissions<'a>,
    pub set_permission: SetSitePermission<'a>,
    pub site_privacy: ListSitePrivacy<'a>,
    pub set_site_privacy: SetSitePrivacy<'a>,
    pub load_unpacked: LoadUnpacked<'a>,
    pub uninstall_extension: UninstallExtension<'a>,
    pub config_extensions: ConfigExtensions<'a>,
    pub media_devices: ListMediaDevices<'a>,
    pub set_media_device: SetMediaDevice<'a>,
    pub extensions: ListExtensions<'a>,
    pub set_extension_enabled: SetExtensionEnabled<'a>,
    pub configure_extension: ConfigureExtension<'a>,
    pub browser_profiles: ListBrowserProfiles<'a>,
    pub pin_browser_site: PinBrowserSite<'a>,
    pub history: SearchHistory<'a>,
    pub visits: ListVisits<'a>,
    pub delete_history: DeleteHistory<'a>,
    pub import_visits: ImportVisits<'a>,
    pub remove_imported_visits: RemoveImportedVisits<'a>,
    pub clear_browsing_data: ClearBrowsingData<'a>,
    pub site_data: ListSiteData<'a>,
    pub clear_site_data: ClearSiteData<'a>,
    pub engine_flags: ListEngineFlags<'a>,
    pub set_engine_flag: SetEngineFlag<'a>,
    pub reset_engine_flags: ResetEngineFlags<'a>,
    pub restart_engine: RestartEngine<'a>,
    pub disable_while_typing: DisableWhileTyping<'a>,
    pub theme: Theming<'a>,
    pub power_displays: PowerDisplays<'a>,
    pub lock: Locking<'a>,
    pub act_on_window: ActingOnWindows<'a>,
    pub shoot_desk: ShootingTheDesk<'a>,
    pub private_areas: FindingPrivateAreas<'a>,
    pub emulate: Emulating<'a>,
    pub ask_for_window: AskingForAWindow<'a>,
    pub devtools: SendDevTools<'a>,
    pub open_devtools: OpenDevTools<'a>,
    pub configure_display: ConfiguringDisplays<'a>,
    pub log_levels: ReadingLogLevels<'a>,
    pub set_log_levels: SettingLogLevels<'a>,
    /// The line the desktop said when it came up.
    pub up: &'a str,
    /// Whether the desktop's lines go to the journal.
    pub logs_in_the_journal: bool,
    pub logs: ReadingLogs<'a>,
    pub monitors: ListMonitors<'a>,
    pub config_overrides: ChangingTheConfig<'a>,
    pub displays: ListDisplays<'a>,
    pub windows: ListWindows<'a>,
    pub browser_layouts: ListBrowserLayouts<'a>,
    pub status: AskStatus<'a>,
    pub shell_commands: ListShellCommands<'a>,
    pub complete_shell: CompleteShell<'a>,
    pub shell_bindings: ListShellBindings<'a>,
    pub desk_keys: ListDeskKeys<'a>,
    pub inputs: ListInputs<'a>,
    pub idle_time: AskIdleTime<'a>,
    pub agents: ListAgents<'a>,
    pub stop_agent: StoppingAgents<'a>,
    pub forget_agent: ForgettingAgents<'a>,
    /// How long the shell has to move the user's keyboard into a browser window,
    /// or out of one.
    pub focus_within: Duration,
}

/// A [`Request::VirtualMonitor`] and the connection it came on, which
/// [`crate::control_socket::serve_one`] lends to
/// [`crate::monitor_lending::lend`].
pub struct Lent {
    pub name: String,
    pub mode: crate::cli::MonitorMode,
    /// The client's lines after the request.
    pub lines: std::io::BufReader<std::os::unix::net::UnixStream>,
    /// Where the client hears back.
    pub client: std::os::unix::net::UnixStream,
}

/// A [`Request::Agent`] and the connection it came on, which
/// [`crate::control_socket::serve_one`] lends to
/// [`crate::agent_lending::admit`].
pub struct Admission {
    pub agent: String,
    /// The sign-in it comes by, if it signed in.
    pub sign_in: Option<String>,
    /// The client's lines after the request.
    pub lines: std::io::BufReader<std::os::unix::net::UnixStream>,
    /// Where the client hears back.
    pub client: std::os::unix::net::UnixStream,
}

/// A [`Request::DebugPipe`] and the connection it came on, which
/// [`crate::control_socket::serve_one`] lends to
/// [`crate::debug_lending::drive`].
pub struct Driving {
    pub agent: String,
    /// Whether it drives the shell's page too.
    pub shell: bool,
    /// The client's DevTools Protocol messages, after the request.
    pub lines: std::io::BufReader<std::os::unix::net::UnixStream>,
    /// Where the client hears back.
    pub client: std::os::unix::net::UnixStream,
}

/// A [`Request::Subscribe`] and the connection it came on, which
/// [`crate::control_socket::serve_one`] lends to
/// [`crate::subscription::follow`].
pub struct Subscription {
    pub topics: Vec<WatchTopic>,
    /// Where the client hears back. Its end is the subscription's.
    pub client: std::os::unix::net::UnixStream,
}

/// How a screenshot the compositor took ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Shot {
    /// Saved as this file.
    Saved(PathBuf),
    /// Put on the clipboard from the shell's dialog, and not saved.
    Copied,
    /// The user dismissed the shell's screenshot dialog.
    Canceled,
}

/// The answer naming `shell` as the one served.
fn serving(shell: &Shell) -> Response {
    Response::Shell {
        module: shell.root.join(&shell.module),
        root: shell.root.clone(),
        dev_server: shell.files == ShellFiles::DevServer,
        origins: shell.origins.clone(),
    }
}

/// Answers one request line to `desktop`.
pub fn answer(line: &str, desktop: &Desktop) -> String {
    match parse_request(line.trim()) {
        Ok(Request::WhichShell) => to_line(&serving(desktop.shell)),
        // Reply with the resolved path so the user can see which file was
        // loaded.
        Ok(Request::LoadShell {
            root,
            module,
            dev_server,
            origins,
        }) => {
            let shell = Shell {
                files: if dev_server {
                    ShellFiles::DevServer
                } else {
                    ShellFiles::Directory
                },
                module,
                origins,
                root,
            };
            to_line(&match (desktop.load)(&shell) {
                Ok(()) => serving(&shell),
                // One that took the shell and never answered may be frozen or
                // dying, so the engine that replaces it is starting too.
                Err(why)
                    if why.engine_is_starting() || matches!(why, CommandError::NoAnswer { .. }) =>
                {
                    Response::EngineStarting {
                        why: why.to_string(),
                    }
                }
                Err(why) => Response::Refused {
                    why: why.to_string(),
                },
            })
        }
        Ok(Request::OpenUrl {
            url,
            profile,
            agent,
        }) => to_line(&match opened(desktop, &url, profile.as_deref(), agent) {
            Ok(()) => Response::Opened,
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::OpenApp {
            url,
            id,
            reuse,
            profile,
        }) => to_line(
            &match (desktop.open_app)(&url, id.as_deref(), reuse, profile.as_deref()) {
                Ok(()) => Response::Opened,
                Err(why) => Response::Refused { why },
            },
        ),
        Ok(Request::RunApp {
            root,
            module,
            fragment,
        }) => to_line(
            &match (desktop.run_app)(&root, &module, fragment.as_deref()) {
                Ok(()) => Response::Opened,
                Err(why) => Response::Refused { why },
            },
        ),
        Ok(Request::Launch { command, agent }) => {
            to_line(&match (desktop.launch)(&command, agent) {
                Ok(()) => Response::Opened,
                Err(why) => Response::Refused { why },
            })
        }
        Ok(Request::OpenLink { url }) => to_line(&match (desktop.open_link)(&url) {
            Ok(true) => Response::Opened,
            Ok(false) => Response::Unclaimed,
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::Screenshot { file }) => to_line(&match (desktop.capture)(file.as_deref()) {
            Ok(Shot::Saved(file)) => Response::Captured { file },
            Ok(Shot::Copied) => Response::Copied,
            Ok(Shot::Canceled) => Response::Canceled,
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::ScreenRecord { scripted }) => to_line(&match (desktop.record)(scripted) {
            Ok(Some(file)) => Response::Captured { file },
            Ok(None) => Response::Canceled,
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::SendShell { command, agent }) => {
            to_line(&match (desktop.send)(&command, agent) {
                Ok(output) => Response::Sent { output },
                Err(why) => Response::Refused { why },
            })
        }
        Ok(Request::SettingsFiles) => to_line(&Response::SettingsFiles {
            files: SettingsFiles {
                options: Some(
                    desktop
                        .shell
                        .root
                        .join(&desktop.shell.module)
                        .with_file_name(OPTIONS),
                ),
                ..desktop.files.clone()
            },
        }),
        Ok(Request::SitePermissions) => to_line(&match (desktop.permissions)() {
            Ok(settings) => Response::SitePermissions(settings),
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::SetSitePermission { site }) => {
            to_line(&match (desktop.set_permission)(&site) {
                Ok(()) => Response::Stored,
                Err(why) => Response::Refused { why },
            })
        }
        Ok(Request::SitePrivacy) => to_line(&match (desktop.site_privacy)() {
            Ok(sites) => Response::SitePrivacy { sites },
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::SetSitePrivacy { change }) => {
            to_line(&match (desktop.set_site_privacy)(&change) {
                Ok(()) => Response::Stored,
                Err(why) => Response::Refused { why },
            })
        }
        Ok(Request::LoadUnpacked { directory }) => {
            to_line(&match (desktop.load_unpacked)(&directory) {
                Ok(id) => Response::LoadedUnpacked { id },
                Err(why) => Response::Refused { why },
            })
        }
        Ok(Request::UninstallExtension { id }) => {
            to_line(&match (desktop.uninstall_extension)(&id) {
                Ok(()) => Response::Uninstalled,
                Err(why) => Response::Refused { why },
            })
        }
        Ok(Request::ConfigExtensions) => to_line(&match (desktop.config_extensions)() {
            Ok(ids) => Response::ConfigExtensions { ids },
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::MediaDevices) => to_line(&match (desktop.media_devices)() {
            Ok(devices) => Response::MediaDevices(devices),
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::SetMediaDevice { kind, id }) => {
            to_line(&match (desktop.set_media_device)(kind, &id) {
                Ok(()) => Response::Stored,
                Err(why) => Response::Refused { why },
            })
        }
        Ok(Request::Extensions) => to_line(&match (desktop.extensions)() {
            Ok(extensions) => Response::Extensions { extensions },
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::SetExtensionEnabled {
            id,
            enabled,
            profile,
        }) => to_line(
            &match (desktop.set_extension_enabled)(&id, enabled, profile.as_deref()) {
                Ok(()) => Response::Stored,
                Err(why) => Response::Refused { why },
            },
        ),
        Ok(Request::BrowserProfiles) => to_line(&match (desktop.browser_profiles)() {
            Ok(list) => Response::BrowserProfiles(list),
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::PinBrowserSite { site, profile }) => {
            to_line(&match (desktop.pin_browser_site)(&site, &profile) {
                Ok(()) => Response::Stored,
                Err(why) => Response::Refused { why },
            })
        }
        Ok(Request::ConfigureExtension { id, settings }) => {
            to_line(&match (desktop.configure_extension)(&id, &settings) {
                Ok(()) => Response::Stored,
                Err(why) => Response::Refused { why },
            })
        }
        Ok(Request::History(query)) => to_line(&match (desktop.history)(&query) {
            Ok(items) => Response::History { items },
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::Visits { url }) => to_line(&match (desktop.visits)(&url) {
            Ok(times) => Response::Visits { times },
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::DeleteHistory { visits }) => {
            to_line(&match (desktop.delete_history)(&visits) {
                Ok(()) => Response::Deleted,
                Err(why) => Response::Refused { why },
            })
        }
        Ok(Request::ImportVisits { visits }) => to_line(&match (desktop.import_visits)(&visits) {
            Ok(added) => Response::ImportedVisits { added },
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::RemoveImportedVisits) => to_line(&match (desktop.remove_imported_visits)() {
            Ok(()) => Response::Deleted,
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::ClearBrowsingData(data)) => {
            to_line(&match (desktop.clear_browsing_data)(&data) {
                Ok(()) => Response::Cleared,
                Err(why) => Response::Refused { why },
            })
        }
        Ok(Request::SiteData) => to_line(&match (desktop.site_data)() {
            Ok(sites) => Response::SiteData { sites },
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::EngineFlags) => to_line(&match (desktop.engine_flags)() {
            Ok(flags) => Response::EngineFlags(flags),
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::SetEngineFlag(choice)) => to_line(&match (desktop.set_engine_flag)(&choice) {
            Ok(()) => Response::Stored,
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::ResetEngineFlags) => to_line(&match (desktop.reset_engine_flags)() {
            Ok(()) => Response::Stored,
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::RestartEngine) => to_line(&match (desktop.restart_engine)() {
            Ok(()) => Response::Done,
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::ClearSiteData { host }) => to_line(&match (desktop.clear_site_data)(&host) {
            Ok(()) => Response::Cleared,
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::DisableWhileTyping { to }) => {
            to_line(&match switched(to, desktop.disable_while_typing) {
                Ok(enabled) => Response::DisableWhileTyping { enabled },
                Err(why) => Response::Refused { why },
            })
        }
        Ok(Request::Theme { to }) => to_line(&match themed(to, desktop.theme) {
            Ok(theme) => Response::Theme { theme },
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::Monitors) => to_line(&match (desktop.monitors)() {
            Ok(monitors) => Response::Monitors { monitors },
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::SetConfigOverride { path, value }) => to_line(&overridden(
            desktop,
            ChromeMessage::SetConfigOverride { path, value },
        )),
        Ok(Request::ResetConfigOverrides { paths }) => to_line(&overridden(
            desktop,
            ChromeMessage::ResetConfigOverrides { paths },
        )),
        Ok(Request::ConfigOverrides) => {
            to_line(&overridden(desktop, ChromeMessage::WhichConfigOverrides))
        }
        Ok(Request::Displays) => to_line(&match (desktop.displays)() {
            Ok(displays) => Response::Displays { displays },
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::Windows) => to_line(&match laid_out_windows(desktop) {
            Ok(windows) => Response::Windows { windows },
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::Status) => to_line(&match (desktop.status)() {
            Ok(status) => Response::Status {
                shell: desktop.shell.root.join(&desktop.shell.module),
                status,
            },
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::ShellCommands) => to_line(&match (desktop.shell_commands)() {
            Ok(commands) => Response::ShellCommands { commands },
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::CompleteShell { command }) => {
            to_line(&match (desktop.complete_shell)(&command) {
                Ok(values) => Response::ShellValues { values },
                Err(why) => Response::Refused { why },
            })
        }
        Ok(Request::ShellBindings) => to_line(&match (desktop.shell_bindings)() {
            Ok(bindings) => Response::ShellBindings { bindings },
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::DeskKeys) => to_line(&match (desktop.desk_keys)() {
            Ok(keys) => Response::DeskKeys(keys),
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::Inputs) => to_line(&match (desktop.inputs)() {
            Ok(inputs) => Response::Inputs { inputs },
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::IdleTime) => to_line(&match (desktop.idle_time)() {
            Ok(IdleTimes {
                seconds,
                local_seconds,
            }) => Response::IdleTime {
                seconds,
                local_seconds,
            },
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::Agents) => to_line(&match (desktop.agents)() {
            Ok(agents) => Response::Agents { agents },
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::StopAgent { session }) => to_line(&match (desktop.stop_agent)(session) {
            Ok(()) => Response::Done,
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::ForgetAgent { agent }) => to_line(&match (desktop.forget_agent)(&agent) {
            Ok(()) => Response::Done,
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::Lock) => to_line(&match (desktop.lock)() {
            Ok(()) => Response::Done,
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::ActOnWindow { id, act, agent }) => {
            to_line(&match acted_on_window(desktop, id.as_deref(), act, agent) {
                Ok(()) => Response::Done,
                Err(why) => Response::Refused { why },
            })
        }
        Ok(Request::ShootDesk {
            file,
            fit,
            area,
            hide_private,
        }) => to_line(
            &match shot_of_the_desk(desktop, &file, fit, area, hide_private) {
                Ok(shot) => Response::DeskShot { shot },
                Err(why) => Response::Refused { why },
            },
        ),
        Ok(Request::Emulate {
            input,
            agent,
            window,
        }) => to_line(&match emulated_in(desktop, input, agent, window) {
            Ok(()) => Response::Done,
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::AskForWindow { agent, window, why }) => {
            to_line(&match (desktop.ask_for_window)(agent, &window, &why) {
                Ok(()) => Response::Done,
                Err(why) => Response::Refused { why },
            })
        }
        Ok(Request::DevTools {
            window,
            agent,
            view,
            method,
            params,
        }) => to_line(&match driven(
            desktop,
            window.as_deref(),
            agent,
            view.as_deref(),
            &method,
            &params,
        ) {
            Ok(result) => Response::DevTools { result },
            Err(why) => Response::Refused { why },
        }),
        Ok(Request::OpenDevTools { window, view }) => {
            to_line(
                &match inspected(desktop, window.as_deref(), view.as_deref()) {
                    Ok(()) => Response::Done,
                    Err(why) => Response::Refused { why },
                },
            )
        }
        Ok(Request::ConfigureDisplay { display, change }) => {
            to_line(&match (desktop.configure_display)(&display, &change) {
                Ok(()) => Response::Done,
                Err(why) => Response::Refused { why },
            })
        }
        Ok(Request::SetLogLevel { level, subsystems }) => leveled(
            changed(&(desktop.log_levels)(), level, &subsystems),
            desktop.set_log_levels,
        ),
        Ok(Request::ResetLogLevels) => leveled(LogLevels::default(), desktop.set_log_levels),
        Ok(Request::LogLevels) => to_line(&Response::LogLevels {
            levels: (desktop.log_levels)(),
        }),
        Ok(Request::RecentLogs) => to_line(&match desktop.logs_in_the_journal {
            true => Response::RecentLogs {
                journal: true,
                lines: Vec::new(),
            },
            false => match (desktop.logs)() {
                Ok(logs) => Response::RecentLogs {
                    journal: false,
                    lines: logs
                        .iter()
                        .map(|said| said.line(local_offset(said.at)))
                        .collect(),
                },
                Err(why) => Response::Refused { why },
            },
        }),
        Ok(Request::ExportLogs { to, redact }) => {
            let file = match to {
                ExportTo::File(file) => file,
                ExportTo::Folder(folder) => folder.join(file_name(crate::recent_log::now())),
            };
            to_line(&match exported(desktop, &file, redact) {
                Ok(unhidden) => Response::ExportedLogs { file, unhidden },
                Err(why) => Response::Refused { why },
            })
        }
        Ok(Request::SleepDisplays { display }) => {
            powered(DisplayPower::Asleep, display, desktop.power_displays)
        }
        Ok(Request::WakeDisplays { display }) => {
            powered(DisplayPower::Awake, display, desktop.power_displays)
        }
        // Lent the connection by `serve_one` instead; a lone line would
        // remove the monitor as it answered.
        Ok(Request::VirtualMonitor { .. }) => to_line(&Response::Refused {
            why: "a virtual monitor lasts as long as its connection, which this \
                  desktop was not lent"
                .to_string(),
        }),
        // Lent the connection by `serve_one` too.
        Ok(Request::Subscribe { .. }) => to_line(&Response::Refused {
            why: "a subscription lasts as long as its connection, which this desktop \
                  was not lent"
                .to_string(),
        }),
        // Lent the connection by `serve_one` too.
        Ok(Request::Agent { .. }) => to_line(&Response::Refused {
            why: "an agent is let in for as long as its connection lasts, which this \
                  desktop was not lent"
                .to_string(),
        }),
        // Lent the connection by `serve_one` too.
        Ok(Request::DebugPipe { .. }) => to_line(&Response::Refused {
            why: "a script drives pages for as long as its connection lasts, which \
                  this desktop was not lent"
                .to_string(),
        }),
        Ok(Request::AgentDid { .. }) => to_line(&Response::Refused {
            why: "this connection holds no agent".to_string(),
        }),
        Ok(Request::ResizeVirtualMonitor { .. }) => to_line(&Response::Refused {
            why: "this connection holds no virtual monitor to resize".to_string(),
        }),
        Err(why) => to_line(&Response::Refused {
            why: format!(
                "'{}' is not a request this desktop knows: {why}",
                line.trim()
            ),
        }),
    }
}

/// Opens `url` as [`Request::OpenUrl`] asks. For agent session `agent`, its
/// seat's keyboard then goes in the window, so the seat holds it from the
/// start. An agent opens nothing while the desktop is locked.
///
/// A seat that can't take the window is refused, saying the window is open
/// all the same, so the agent doesn't open the address again.
fn opened(
    desktop: &Desktop,
    url: &str,
    profile: Option<&str>,
    agent: Option<u32>,
) -> Result<(), String> {
    let Some(session) = agent else {
        return (desktop.open)(url, profile, None).map(|_| ());
    };
    unlocked(desktop)?;
    let window = (desktop.open)(url, profile, agent)?;
    let window = window.ok_or(
        "the address opened, but the engine didn't name its window, so your seat can't \
         hold it. Don't open it again",
    )?;
    (desktop.emulate)(
        &[EmulatedInput::Focus {
            window: window.clone(),
        }],
        Some(session),
    )
    .map_err(|why| {
        format!(
            "the address opened in browser window {window}, but your seat can't hold it \
                 yet: {why}. Don't open it again; act in window {window} once you can"
        )
    })
}

/// Does `act` to the window `said` names, or the focused one, as
/// [`aimed_window`] finds it. The engine closes and focuses a browser window
/// through the shell: closing asks its page first, as the shell's close does.
/// The compositor acts on the rest.
fn acted_on_window(
    desktop: &Desktop,
    said: Option<&str>,
    act: WindowAct,
    agent: Option<u32>,
) -> Result<(), String> {
    let window = aimed_window(desktop, said, agent)?;
    let method = match act {
        WindowAct::Close => CLOSE_METHOD,
        WindowAct::Focus => {
            no_agent_uses(desktop, &window)?;
            FOCUS_METHOD
        }
        // A browser window's process holds others; the compositor says so.
        WindowAct::Kill => return (desktop.act_on_window)(&window, act),
    };
    match browser_window(desktop, &window)? {
        Some(engine_id) => told_of_a_browser_window(desktop, &engine_id, method),
        None => (desktop.act_on_window)(&window, act),
    }
}

/// Refuses a window an agent's pointer or keyboard is in. The shell leaves the
/// user's keyboard where it is when such a window asks for it.
fn no_agent_uses(desktop: &Desktop, window: &str) -> Result<(), String> {
    let held_by = (desktop.windows)()?
        .into_iter()
        .find(|listed| listed.id == window)
        .and_then(|listed| listed.held_by);
    match held_by {
        Some(seat) => Err(format!(
            "{seat} is using window {window}: take it over on the window, or stop the agent \
             with domicile stop-agent {}",
            seat.trim_start_matches("agent-")
        )),
        None => Ok(()),
    }
}

/// The engine's own `devtools` method that closes a browser window as the
/// shell's close does: `Domicile.close` in its `command_protocol.h`.
const CLOSE_METHOD: &str = "Domicile.close";

/// The engine's own `devtools` method that asks the shell to show a browser
/// window and give it the user's keyboard: `Domicile.focus` in its
/// `command_protocol.h`.
const FOCUS_METHOD: &str = "Domicile.focus";

/// The engine's id for `window`, or `None` when it is no browser window.
fn browser_window(desktop: &Desktop, window: &str) -> Result<Option<String>, String> {
    let listed = (desktop.windows)()?
        .into_iter()
        .find(|listed| listed.id == window && listed.kind == WindowKind::Browser);
    listed
        .map(|listed| {
            listed.engine_id.ok_or_else(|| {
                format!(
                    "the compositor listed browser window {window} without its id in the engine"
                )
            })
        })
        .transpose()
}

/// Sends `method`, one of the engine's own, to the browser window `engine_id`
/// for the user, while the desktop is unlocked, as the compositor acts on its
/// own windows.
fn told_of_a_browser_window(
    desktop: &Desktop,
    engine_id: &str,
    method: &str,
) -> Result<(), String> {
    unlocked(desktop)?;
    (desktop.devtools)(engine_id, None, method, &serde_json::json!({})).map(|_| ())
}

/// Refuses while the desktop is locked.
fn unlocked(desktop: &Desktop) -> Result<(), String> {
    match (desktop.status)()?.locked {
        true => Err("the desktop is locked".to_string()),
        false => Ok(()),
    }
}

/// The window `said` names, or the focused one as [`focused_window`] finds
/// it. With `agent`, only a window that agent's seat holds, so an agent acts
/// on its own windows.
/// Shoots the desk into `file` with `shoot_desk`. With `hide_private`, asks
/// where private windows are before and after, and blacks out both, so one
/// that moves meanwhile stays hidden. Refused when nobody can say where they
/// are. The shot is made in a directory of its own beside `file`, and moves
/// there once they are hidden.
fn shot_of_the_desk(
    desktop: &Desktop,
    file: &Path,
    fit: u32,
    area: Option<DeskRect>,
    hide_private: bool,
) -> Result<DeskShot, String> {
    if !hide_private {
        return (desktop.shoot_desk)(file, fit, area);
    }
    let unknown = |why: String| {
        format!("no screenshot: where private windows are drawn is unknown, so they can't be hidden: {why}")
    };
    let unwritten =
        |why: std::io::Error| format!("cannot write the shot {}: {why}", file.display());
    let before = (desktop.private_areas)().map_err(unknown)?;
    let beside =
        tempfile::tempdir_in(file.parent().unwrap_or(Path::new("/"))).map_err(unwritten)?;
    let unhidden = beside.path().join("desk.png");
    let shot = (desktop.shoot_desk)(&unhidden, fit, area)?;
    let after = (desktop.private_areas)().map_err(unknown)?;
    let areas = [before, after].concat();
    if !areas.is_empty() {
        private_shots::hide_private(&unhidden, &shot, &areas)?;
    }
    std::fs::rename(&unhidden, file).map_err(unwritten)?;
    Ok(shot)
}

fn aimed_window(
    desktop: &Desktop,
    said: Option<&str>,
    agent: Option<u32>,
) -> Result<String, String> {
    // The compositor says when there is no such window.
    if let (Some(said), None) = (said, agent) {
        return Ok(said.to_string());
    }
    let windows = laid_out_windows(desktop)?;
    let window = match said {
        None => focused_window(&windows, agent)?,
        Some(said) => windows
            .iter()
            .find(|window| window.id == said)
            .ok_or_else(|| format!("there is no window {said}; list-windows lists them"))?,
    };
    if let Some(session) = agent {
        if window.held_by.as_deref() != Some(format!("agent-{session}").as_str()) {
            return Err(format!(
                "your seat doesn't hold window {}: focus it first",
                window.id
            ));
        }
    }
    Ok(window.id.clone())
}

/// Sends `input` as [`Request::Emulate`] asks: into `window` when given,
/// once agent session `agent`'s keyboard is in it, or the user's. The
/// compositor moves an agent's keyboard, and the user's into a native window;
/// only the engine knows when the user's is in a browser window, or has left
/// one.
fn emulated_in(
    desktop: &Desktop,
    input: Vec<EmulatedInput>,
    agent: Option<u32>,
    window: Option<String>,
) -> Result<(), String> {
    match (window, agent) {
        (Some(window), None) => {
            match browser_window(desktop, &window)? {
                Some(engine_id) => {
                    told_of_a_browser_window(desktop, &engine_id, FOCUS_METHOD)?;
                    keyboard_reaches(desktop, &window, || {
                        Ok(laid_out_windows(desktop)?
                            .iter()
                            .any(|listed| listed.id == window && listed.focused))
                    })?;
                }
                None => {
                    let focus = EmulatedInput::Focus {
                        window: window.clone(),
                    };
                    (desktop.emulate)(&[focus], None)?;
                    // Until the page it leaves lets go, a key goes there.
                    keyboard_reaches(desktop, &window, || {
                        Ok(!(desktop.browser_layouts)()?
                            .iter()
                            .any(|layout| layout.focused))
                    })?;
                }
            }
            (desktop.emulate)(&input, None)
        }
        (window, agent) => {
            let focus = window.map(|window| EmulatedInput::Focus { window });
            (desktop.emulate)(&focus.into_iter().chain(input).collect::<Vec<_>>(), agent)
        }
    }
}

/// How often [`keyboard_reaches`] looks.
const LOOK_EVERY: Duration = Duration::from_millis(50);

/// Waits until the user's keyboard is in `window`, which `there` says. The
/// engine knows its focused page and the compositor whether a native window
/// has the keyboard, so neither can say when both are so.
fn keyboard_reaches(
    desktop: &Desktop,
    window: &str,
    there: impl Fn() -> Result<bool, String>,
) -> Result<(), String> {
    let deadline = Instant::now() + desktop.focus_within;
    loop {
        if there()? {
            return Ok(());
        } else if Instant::now() >= deadline {
            return Err(format!(
                "the shell didn't give window {window} the keyboard"
            ));
        }
        std::thread::sleep(LOOK_EVERY);
    }
}

/// The compositor's windows, each browser window with the engine's focus,
/// size and process for it. The shell's focused page has the user's keyboard only
/// while no native window has it.
fn laid_out_windows(desktop: &Desktop) -> Result<Vec<ListedWindow>, String> {
    let windows = (desktop.windows)()?;
    let layouts = (desktop.browser_layouts)()?;
    let native_focused = windows
        .iter()
        .any(|window| window.kind == WindowKind::Native && window.focused);
    Ok(windows
        .into_iter()
        .map(|window| {
            let Some(layout) = window
                .engine_id
                .as_ref()
                .and_then(|id| layouts.iter().find(|layout| layout.id == *id))
            else {
                return window;
            };
            ListedWindow {
                focused: layout.focused && !native_focused,
                pid: layout.pid,
                size: layout
                    .width
                    .zip(layout.height)
                    .map(|(width, height)| [f64::from(width), f64::from(height)]),
                ..window
            }
        })
        .collect())
}

/// Writes the desktop's logs to `file` for `Request::ExportLogs`, answering
/// what redaction could not hide. Read failures besides the logs' own are
/// said in the file: the logs matter most when part of the desktop is down.
fn exported(desktop: &Desktop, file: &Path, redact: bool) -> Result<Option<String>, String> {
    let logs = (desktop.logs)().map_err(|why| format!("cannot read the logs: {why}"))?;
    let (titles, unhidden) = match redact {
        false => (Vec::new(), None),
        true => match (desktop.windows)() {
            Ok(windows) => (
                windows.into_iter().map(|window| window.title).collect(),
                None,
            ),
            Err(why) => (
                Vec::new(),
                Some(format!(
                    "the window titles were not read, so they may show: {why}"
                )),
            ),
        },
    };
    let now = crate::recent_log::now();
    let offset = local_offset(now);
    let text = report(&Report {
        at: &crate::recent_log::civil((now / 1_000_000) as i64 + offset, " ", ":"),
        up: desktop.up,
        levels: (desktop.log_levels)(),
        displays: (desktop.displays)()
            .map(|displays| crate::listing::displays_table(Paint::PLAIN, &displays)),
        inputs: (desktop.inputs)()
            .map(|inputs| crate::listing::inputs_table(Paint::PLAIN, &inputs)),
        from: match desktop.logs_in_the_journal {
            true => "the journal",
            false => "the desktop's last lines",
        },
        logs: &logs,
        offset,
        titles: &titles,
        redact,
    });
    std::fs::write(file, text).map_err(|why| format!("cannot write {}: {why}", file.display()))?;
    Ok(unhidden)
}

/// Sets the desktop's log levels to `levels` with `set`, answering them, or
/// why the desktop refused, as a response line.
fn leveled(levels: LogLevels, set: SettingLogLevels) -> String {
    match set(&levels) {
        Ok(()) => to_line(&Response::LogLevels { levels }),
        Err(why) => to_line(&Response::Refused { why }),
    }
}

/// Turns the monitor named `display`, or every one, `power` with `set`, as a
/// response line.
fn powered(power: DisplayPower, display: Option<String>, set: PowerDisplays) -> String {
    to_line(&match set(power, display.as_deref()) {
        Ok(()) => Response::Powered,
        Err(why) => Response::Refused { why },
    })
}

/// Sends `method` to the browser window `domicile list-windows` lists as
/// `window`, or to its view `view`, or to the shell's own page as window
/// [`SHELL_WINDOW`], while the desktop is unlocked. A listed window must not be
/// private.
fn driven(
    desktop: &Desktop,
    window: Option<&str>,
    agent: Option<u32>,
    view: Option<&str>,
    method: &str,
    params: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    let page = engine_page(desktop, window, agent, view)?;
    if page.private {
        return Err(format!(
            "window {} is private, and agents do not drive private windows",
            page.window
        ));
    }
    (desktop.devtools)(&page.id, agent, method, params)
}

/// Opens Chrome DevTools for the user on the page [`engine_page`] finds for
/// `window` and `view`, while the desktop is unlocked.
fn inspected(desktop: &Desktop, window: Option<&str>, view: Option<&str>) -> Result<(), String> {
    (desktop.open_devtools)(&engine_page(desktop, window, None, view)?.id)
}

/// A page DevTools reaches: a browser window's, a view's or the shell's.
struct EnginePage {
    /// The window as `list-windows` lists it, or [`SHELL_WINDOW`].
    window: String,
    /// Its id in the engine, or [`SHELL_WINDOW`].
    id: String,
    private: bool,
}

/// The page of the browser window `domicile list-windows` lists as `window`,
/// or of its view `view`, or the shell's own page as window [`SHELL_WINDOW`],
/// while the desktop is unlocked. Without `window`, the window `agent`'s
/// keyboard is in, or the user's.
fn engine_page(
    desktop: &Desktop,
    window: Option<&str>,
    agent: Option<u32>,
    view: Option<&str>,
) -> Result<EnginePage, String> {
    unlocked(desktop)?;
    let window = match window {
        Some(window) => window.to_string(),
        None => focused_window(&laid_out_windows(desktop)?, agent)?
            .id
            .clone(),
    };
    // Not a window list-windows lists: the engine answers it with the shell's
    // own page.
    if window == SHELL_WINDOW {
        return match view {
            None => Ok(EnginePage {
                window: window.clone(),
                id: window,
                private: false,
            }),
            Some(_) => Err(
                "the shell holds no views; list-windows lists browser windows' views".to_string(),
            ),
        };
    }
    let windows = (desktop.windows)()?;
    let listed = windows
        .iter()
        .find(|listed| listed.id == window)
        .ok_or_else(|| format!("there is no window {window}; list-windows lists them"))?;
    let id = match (&listed.kind, &listed.engine_id) {
        (WindowKind::Browser, Some(engine_id)) => match view {
            None => engine_id.clone(),
            Some(view) if listed.views.iter().any(|held| held.id == view) => view.to_string(),
            Some(view) => {
                return Err(format!(
                    "window {window} holds no view {view}; list-windows lists its views"
                ))
            }
        },
        (WindowKind::Browser, None) => {
            return Err(format!(
                "the compositor listed browser window {window} without its id in the engine"
            ))
        }
        (WindowKind::Native, _) => {
            return Err(format!(
                "window {window} is a native window; DevTools reaches browser windows"
            ))
        }
    };
    Ok(EnginePage {
        id,
        private: listed.private,
        window,
    })
}

/// Carries out `to` with `set`. A toggle asks first, since the engine keeps the
/// setting.
fn switched(to: Option<Switch>, set: DisableWhileTyping) -> Result<bool, String> {
    match to {
        None => set(None),
        Some(Switch::On) => set(Some(true)),
        Some(Switch::Off) => set(Some(false)),
        Some(Switch::Toggle) => set(Some(!set(None)?)),
    }
}

/// The answer to a request of the temporary changes to the config.
fn overridden(desktop: &Desktop, request: ChromeMessage) -> Response {
    match (desktop.config_overrides)(request) {
        Ok(overrides) => Response::ConfigOverrides { overrides },
        Err(why) => Response::Refused { why },
    }
}

/// Carries out `to` with `set`. A toggle asks first, since the compositor keeps
/// the theme.
fn themed(to: Option<ThemeChange>, set: Theming) -> Result<Theme, String> {
    match to {
        None => set(None),
        Some(ThemeChange::Light) => set(Some(Theme::Light)),
        Some(ThemeChange::Dark) => set(Some(Theme::Dark)),
        Some(ThemeChange::Toggle) => set(Some(match set(None)? {
            Theme::Light => Theme::Dark,
            Theme::Dark => Theme::Light,
        })),
    }
}

/// Parses one request line, without its trailing newline.
fn parse_request(line: &str) -> Result<Request, serde_json::Error> {
    serde_json::from_str(line)
}

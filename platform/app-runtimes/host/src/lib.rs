//! The host Domicile's apps spawn: `domicile-app-host`.
//!
//! An app spawns this host and the two exchange messages over the host's
//! stdin and stdout, each a 4-byte length and UTF-8 JSON. For Settings, the
//! host asks the running desktop which files to edit
//! ([`Request::SettingsFiles`]) rather than taking a path from the page,
//! refuses a config whose `shell_options` the shell's declaration refuses, and
//! forwards site permissions, site data, extensions, media devices and
//! addresses to open to the engine through the desktop, and lists, stops and
//! forgets agents through the compositor, and
//! reads and signs out agents on the web from the files `domicile mcp`
//! keeps. For History, it forwards history
//! searches, deletions and clearing browsing data. See `docs/SETTINGS.md` and
//! `docs/HISTORY.md`.
//!
//! Each request is an [`AppRequest`] beside an `id`, which its [`AppReply`]
//! carries; an [`AppEvent`] comes unasked, with none. `wire/app-host.schema.json`
//! is their schema, which the apps' client is generated from
//! (`platform/app-runtimes/client/src/wire-schemas.ts` and `wire-types.ts`).

pub mod folder_chooser;
mod shell_options;

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use domicile_config::Config;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::shell_options::problems;
use domicile_config::is_module;
use domicile_control::{
    browser_profiles::BrowserProfileList,
    extensions::{ExtensionSettings, InstalledExtension},
    history::{BrowsingData, HistoryItem, HistoryQuery},
    media_devices::{MediaDevices, MediaKind},
    site_data::SiteData,
    site_permissions::{SitePermission, SiteSettings},
    site_privacy::{SitePrivacy, SitePrivacyChange},
    {ExportTo, Request, Response, SettingsFiles},
};
use domicile_mcp::web::WebStatus;
use domicile_mcp::SignedIn;
use domicile_protocol::{ConfigKey, ConfigOverride, KnownAgents, LogLevel, LogLevels, MonitorInfo};

/// The largest message the host reads or writes. A page's file, or a page of
/// history with its icons, is far smaller.
const MOST_A_MESSAGE_HOLDS: u32 = 16 * 1024 * 1024;

/// What the host reaches outside itself, injected for tests.
pub struct Host<'a> {
    /// Asks the running desktop over its control socket.
    pub ask: &'a dyn Fn(&Request) -> Result<Response, String>,
    pub read: &'a dyn Fn(&Path) -> std::io::Result<String>,
    /// Reads a file that is not text, such as an extension's icon.
    pub read_bytes: &'a dyn Fn(&Path) -> std::io::Result<Vec<u8>>,
    /// The user's home directory, which a leading `~` names.
    pub home: Option<&'a Path>,
    /// Shows the desktop's folder picker: the folder, or `None` if canceled.
    /// [`crate::folder_chooser::choose_folder`] outside tests.
    pub choose_folder: &'a dyn Fn() -> Result<Option<PathBuf>, String>,
    /// Whether this user may write the file, following links.
    pub writable: &'a dyn Fn(&Path) -> bool,
    /// Replaces the file's contents in place, so a link stays a link.
    pub write: &'a dyn Fn(&Path, &str) -> std::io::Result<()>,
    /// Where `domicile mcp --relay` says how it is doing
    /// ([`domicile_mcp::web::status_file`]), if anywhere.
    pub web_status: Option<&'a Path>,
    /// Where `domicile mcp` keeps signed-in agents
    /// ([`domicile_mcp::SIGNED_IN_FILE`]), if anywhere.
    pub signed_in: Option<&'a Path>,
    /// Milliseconds since the epoch.
    pub clock: &'a dyn Fn() -> u64,
    /// Where Save logs writes ([`downloads`]), if anywhere.
    pub downloads: Option<&'a Path>,
    /// Opens a folder as `domicile open` does.
    pub open: &'a dyn Fn(&Path) -> Result<(), String>,
}

/// The reply to a detailed-logging request: on while everything logs at
/// debug or more.
fn detailed(levels: &LogLevels) -> AppReply {
    AppReply::DetailedLogging {
        on: levels.all.is_some_and(|level| level >= LogLevel::Debug),
    }
}

/// The Downloads folder: `XDG_DOWNLOAD_DIR`, else the one `user-dirs.dirs`
/// names (`user_dirs`, its text), else `~/Downloads`. `None` without a home.
pub fn downloads(
    env: &dyn Fn(&str) -> Option<String>,
    user_dirs: Option<&str>,
    home: Option<&Path>,
) -> Option<PathBuf> {
    let home = home?;
    let named = env("XDG_DOWNLOAD_DIR")
        .filter(|dir| !dir.is_empty())
        .or_else(|| {
            user_dirs?.lines().find_map(|line| {
                let value = line.trim().strip_prefix("XDG_DOWNLOAD_DIR=")?;
                Some(value.trim_matches('"').to_string())
            })
        });
    Some(match named {
        Some(dir) => match dir.strip_prefix("$HOME") {
            Some(rest) => home.join(rest.trim_start_matches('/')),
            None => PathBuf::from(dir),
        },
        None => home.join("Downloads"),
    })
}

/// Answers one message from the app. The reply carries the request's `id`.
pub fn answer(message: &Value, host: &Host) -> Value {
    let id = message.get("id").cloned().unwrap_or(Value::Null);
    let replied = serde_json::from_value::<AppRequest>(message.clone())
        .map_err(|why| format!("{message} is not a request this host knows: {why}"))
        .and_then(|request| carry_out(request, host));
    let reply = replied.unwrap_or_else(|why| AppReply::Refused { why });
    let mut message = serde_json::to_value(reply).expect("a reply is JSON");
    message["id"] = id;
    message
}

/// `event` as the message that tells the app.
pub fn event_message(event: &AppEvent) -> Value {
    serde_json::to_value(event).expect("an event is JSON")
}

/// Reads one framed message, or `None` once the app closes the input.
pub fn read_message(input: &mut impl Read) -> std::io::Result<Option<Value>> {
    let mut length = [0_u8; 4];
    match input.read_exact(&mut length) {
        Err(why) if why.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(None),
        other => other?,
    }
    let length = u32::from_ne_bytes(length);
    if length > MOST_A_MESSAGE_HOLDS {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            format!("a {length}-byte message is larger than any file the app edits"),
        ));
    }
    let mut body = vec![0_u8; length as usize];
    input.read_exact(&mut body)?;
    serde_json::from_slice(&body)
        .map(Some)
        .map_err(|why| std::io::Error::new(std::io::ErrorKind::InvalidData, why))
}

/// Writes one framed message and flushes it.
pub fn write_message(output: &mut impl Write, message: &Value) -> std::io::Result<()> {
    let body = serde_json::to_vec(message).map_err(std::io::Error::other)?;
    if body.len() > MOST_A_MESSAGE_HOLDS as usize {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            format!("a {}-byte reply is larger than an app takes", body.len()),
        ));
    }
    let length = u32::try_from(body.len()).expect("checked against MOST_A_MESSAGE_HOLDS");
    output.write_all(&length.to_ne_bytes())?;
    output.write_all(&body)?;
    output.flush()
}

/// A request from the app. Its `id`, which the reply carries, is the
/// message's, beside it.
#[derive(Deserialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
enum AppRequest {
    Read,
    Write {
        file: Target,
        text: String,
    },
    SitePermissions,
    SetSitePermission {
        site: SitePermission,
    },
    SitePrivacy,
    SetSitePrivacy {
        change: SitePrivacyChange,
    },
    ConfigOverrides,
    SetConfigOverride {
        path: Vec<ConfigKey>,
        value: String,
    },
    ResetConfigOverrides {
        paths: Vec<Vec<ConfigKey>>,
    },
    LoadUnpacked {
        directory: PathBuf,
    },
    // `extension`, since the message's own `id` is the request's.
    UninstallExtension {
        extension: String,
    },
    ConfigExtensions,
    ChooseFolder,
    MediaDevices,
    // `device`, since the message's own `id` is the request's.
    SetMediaDevice {
        kind: MediaKind,
        device: String,
    },
    Extensions,
    // `extension`, since the message's own `id` is the request's.
    SetExtensionEnabled {
        extension: String,
        enabled: bool,
        #[serde(default)]
        profile: Option<String>,
    },
    BrowserProfiles,
    PinBrowserSite {
        site: String,
        profile: String,
    },
    // `extension`, since the message's own `id` is the request's.
    ConfigureExtension {
        extension: String,
        settings: ExtensionSettings,
    },
    OpenUrl {
        url: String,
    },
    History(HistoryQuery),
    Visits {
        url: String,
    },
    DeleteHistory {
        visits: Vec<f64>,
    },
    ClearBrowsingData(BrowsingData),
    SiteData,
    ClearSiteData {
        host: String,
    },
    Monitors,
    Agents,
    StopAgent {
        session: u32,
    },
    ForgetAgent {
        agent: String,
    },
    WebAgents,
    DetailedLogging,
    SetDetailedLogging {
        on: bool,
    },
    ExportLogs {
        redact: bool,
    },
    OpenDownloads,
    SignOutWebAgent {
        client: String,
    },
    RetryWebAgents,
}

/// Which file a write replaces.
#[derive(Deserialize, JsonSchema, Clone, Copy)]
#[serde(rename_all = "snake_case")]
enum Target {
    Config,
    Shell,
}

/// The host's answer to one request, beside the request's `id`.
#[derive(Serialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
enum AppReply {
    /// The files Settings edits, each none where the desktop has none.
    Files {
        config: Option<HostFile>,
        /// The JSON a module config evaluated to.
        evaluated: Option<String>,
        shell: Option<HostFile>,
        /// The shell's declared options, or none if it declares none.
        options: Option<String>,
    },
    Written,
    SitePermissions(SiteSettings),
    /// A site's setting, a preferred device, an extension's switch or
    /// settings, or a pinned site is stored.
    Stored,
    SitePrivacy {
        sites: Vec<SitePrivacy>,
    },
    // `extension`, since the message's own `id` is the request's.
    LoadedUnpacked {
        extension: String,
    },
    Uninstalled,
    /// The folder the user chose, or none if they canceled.
    Folder {
        path: Option<PathBuf>,
    },
    ConfigExtensions {
        ids: Vec<String>,
    },
    MediaDevices(MediaDevices),
    Extensions {
        extensions: Vec<ShownExtension>,
    },
    BrowserProfiles(BrowserProfileList),
    Opened,
    History {
        items: Vec<HistoryItem>,
    },
    Visits {
        times: Vec<f64>,
    },
    Deleted,
    Cleared,
    SiteData {
        sites: Vec<SiteData>,
    },
    /// The desktop's temporary changes to the config, after the request.
    ConfigOverrides {
        overrides: Vec<ConfigOverride>,
    },
    Monitors {
        monitors: Vec<MonitorInfo>,
    },
    Agents {
        agents: KnownAgents,
    },
    Done,
    WebAgents {
        /// None until `domicile mcp --relay` runs.
        status: Option<WebStatus>,
        signed_in: Vec<SignedIn>,
    },
    /// Whether everything logs at debug or more.
    DetailedLogging {
        on: bool,
    },
    ExportedLogs {
        path: PathBuf,
        /// What could not be hidden, and why, if anything.
        unhidden: Option<String>,
    },
    /// The host could not do the request, and why.
    Refused {
        why: String,
    },
}

/// A message the host sends unasked, without an `id`.
#[derive(Serialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AppEvent {
    /// A settings file changed on disk, or the desktop's temporary changes
    /// to the config did.
    Changed,
}

/// A file Settings edits.
#[derive(Serialize, JsonSchema)]
struct HostFile {
    path: PathBuf,
    text: String,
    /// Whether this user may write it.
    writable: bool,
}

/// An installed extension with its icon, which a page's sandbox cannot read
/// from its file.
#[derive(Serialize, JsonSchema)]
struct ShownExtension {
    #[serde(flatten)]
    extension: InstalledExtension,
    /// The icon as a `data:` URL, or none when it has none this host reads.
    icon: Option<String>,
}

/// The JSON Schema of the app host's messages: each [`AppRequest`] as this
/// host reads it, and each [`AppReply`] and [`AppEvent`] as it writes them.
/// `wire/app-host.schema.json` holds it, and the apps' side of the protocol
/// is generated from that.
pub fn app_host_schema() -> schemars::Schema {
    domicile_control::wire_schema::both_ways(
        "AppHostMessage",
        "A message between an app and `domicile-app-host`: a request, the host's reply to it, or an event.",
        |writing| vec![writing.subschema_for::<AppReply>(), writing.subschema_for::<AppEvent>()],
        |reading| vec![reading.subschema_for::<AppRequest>()],
    )
}

fn carry_out(request: AppRequest, host: &Host) -> Result<AppReply, String> {
    match request {
        AppRequest::Read => {
            let files = settings_files(host)?;
            Ok(AppReply::Files {
                config: file(files.config.as_deref(), host)?,
                evaluated: files
                    .evaluated
                    .as_deref()
                    .map(|path| read(path, host))
                    .transpose()?,
                shell: file(files.shell.as_deref(), host)?,
                options: files
                    .options
                    .as_deref()
                    .map(|path| read_if_there(path, host))
                    .transpose()?
                    .flatten(),
            })
        }
        AppRequest::Write { file, text } => {
            let files = settings_files(host)?;
            let path = match file {
                Target::Config => files.config,
                Target::Shell => files.shell,
            }
            .ok_or_else(|| match file {
                Target::Config => "this desktop runs without a config file".to_string(),
                Target::Shell => "this desktop's shell is a package, not a file".to_string(),
            })?;
            write(&path, file, &text, files.options.as_deref(), host).map(|()| AppReply::Written)
        }
        AppRequest::ConfigOverrides => overrides(host, &Request::ConfigOverrides),
        AppRequest::SetConfigOverride { path, value } => {
            overrides(host, &Request::SetConfigOverride { path, value })
        }
        AppRequest::ResetConfigOverrides { paths } => {
            overrides(host, &Request::ResetConfigOverrides { paths })
        }
        AppRequest::SitePermissions => match (host.ask)(&Request::SitePermissions)? {
            Response::SitePermissions(settings) => Ok(AppReply::SitePermissions(settings)),
            other => Err(refusal_or_surprise(other)),
        },
        AppRequest::SetSitePermission { site } => {
            match (host.ask)(&Request::SetSitePermission { site })? {
                Response::Stored => Ok(AppReply::Stored),
                other => Err(refusal_or_surprise(other)),
            }
        }
        AppRequest::SitePrivacy => match (host.ask)(&Request::SitePrivacy)? {
            Response::SitePrivacy { sites } => Ok(AppReply::SitePrivacy { sites }),
            other => Err(refusal_or_surprise(other)),
        },
        AppRequest::SetSitePrivacy { change } => {
            match (host.ask)(&Request::SetSitePrivacy { change })? {
                Response::Stored => Ok(AppReply::Stored),
                other => Err(refusal_or_surprise(other)),
            }
        }
        AppRequest::LoadUnpacked { directory } => {
            let directory = absolute(&directory, host.home)?;
            match (host.ask)(&Request::LoadUnpacked { directory })? {
                Response::LoadedUnpacked { id } => Ok(AppReply::LoadedUnpacked { extension: id }),
                other => Err(refusal_or_surprise(other)),
            }
        }
        AppRequest::UninstallExtension { extension } => {
            match (host.ask)(&Request::UninstallExtension { id: extension })? {
                Response::Uninstalled => Ok(AppReply::Uninstalled),
                other => Err(refusal_or_surprise(other)),
            }
        }
        AppRequest::ChooseFolder => (host.choose_folder)().map(|path| AppReply::Folder { path }),
        AppRequest::ConfigExtensions => match (host.ask)(&Request::ConfigExtensions)? {
            Response::ConfigExtensions { ids } => Ok(AppReply::ConfigExtensions { ids }),
            other => Err(refusal_or_surprise(other)),
        },
        AppRequest::MediaDevices => match (host.ask)(&Request::MediaDevices)? {
            Response::MediaDevices(devices) => Ok(AppReply::MediaDevices(devices)),
            other => Err(refusal_or_surprise(other)),
        },
        AppRequest::SetMediaDevice { kind, device } => {
            match (host.ask)(&Request::SetMediaDevice { kind, id: device })? {
                Response::Stored => Ok(AppReply::Stored),
                other => Err(refusal_or_surprise(other)),
            }
        }
        AppRequest::Extensions => match (host.ask)(&Request::Extensions)? {
            Response::Extensions { extensions } => {
                let extensions = extensions
                    .into_iter()
                    .map(|extension| with_icon(extension, host))
                    .collect();
                Ok(AppReply::Extensions { extensions })
            }
            other => Err(refusal_or_surprise(other)),
        },
        AppRequest::SetExtensionEnabled {
            extension,
            enabled,
            profile,
        } => match (host.ask)(&Request::SetExtensionEnabled {
            id: extension,
            enabled,
            profile,
        })? {
            Response::Stored => Ok(AppReply::Stored),
            other => Err(refusal_or_surprise(other)),
        },
        AppRequest::BrowserProfiles => match (host.ask)(&Request::BrowserProfiles)? {
            Response::BrowserProfiles(list) => Ok(AppReply::BrowserProfiles(list)),
            other => Err(refusal_or_surprise(other)),
        },
        AppRequest::PinBrowserSite { site, profile } => {
            match (host.ask)(&Request::PinBrowserSite { site, profile })? {
                Response::Stored => Ok(AppReply::Stored),
                other => Err(refusal_or_surprise(other)),
            }
        }
        AppRequest::ConfigureExtension {
            extension,
            settings,
        } => match (host.ask)(&Request::ConfigureExtension {
            id: extension,
            settings,
        })? {
            Response::Stored => Ok(AppReply::Stored),
            other => Err(refusal_or_surprise(other)),
        },
        AppRequest::OpenUrl { url } => {
            match (host.ask)(&Request::OpenUrl {
                url,
                profile: None,
                agent: None,
            })? {
                Response::Opened => Ok(AppReply::Opened),
                other => Err(refusal_or_surprise(other)),
            }
        }
        AppRequest::History(query) => match (host.ask)(&Request::History(query))? {
            Response::History { items } => Ok(AppReply::History { items }),
            other => Err(refusal_or_surprise(other)),
        },
        AppRequest::Visits { url } => match (host.ask)(&Request::Visits { url })? {
            Response::Visits { times } => Ok(AppReply::Visits { times }),
            other => Err(refusal_or_surprise(other)),
        },
        AppRequest::DeleteHistory { visits } => {
            match (host.ask)(&Request::DeleteHistory { visits })? {
                Response::Deleted => Ok(AppReply::Deleted),
                other => Err(refusal_or_surprise(other)),
            }
        }
        AppRequest::ClearBrowsingData(data) => {
            match (host.ask)(&Request::ClearBrowsingData(data))? {
                Response::Cleared => Ok(AppReply::Cleared),
                other => Err(refusal_or_surprise(other)),
            }
        }
        AppRequest::SiteData => match (host.ask)(&Request::SiteData)? {
            Response::SiteData { sites } => Ok(AppReply::SiteData { sites }),
            other => Err(refusal_or_surprise(other)),
        },
        AppRequest::ClearSiteData { host: site } => {
            match (host.ask)(&Request::ClearSiteData { host: site })? {
                Response::Cleared => Ok(AppReply::Cleared),
                other => Err(refusal_or_surprise(other)),
            }
        }
        AppRequest::Monitors => match (host.ask)(&Request::Monitors)? {
            Response::Monitors { monitors } => Ok(AppReply::Monitors { monitors }),
            other => Err(refusal_or_surprise(other)),
        },
        AppRequest::Agents => match (host.ask)(&Request::Agents)? {
            Response::Agents { agents } => Ok(AppReply::Agents { agents }),
            other => Err(refusal_or_surprise(other)),
        },
        AppRequest::StopAgent { session } => match (host.ask)(&Request::StopAgent { session })? {
            Response::Done => Ok(AppReply::Done),
            other => Err(refusal_or_surprise(other)),
        },
        AppRequest::ForgetAgent { agent } => match (host.ask)(&Request::ForgetAgent { agent })? {
            Response::Done => Ok(AppReply::Done),
            other => Err(refusal_or_surprise(other)),
        },
        AppRequest::WebAgents => Ok(AppReply::WebAgents {
            status: host.web_status.and_then(domicile_mcp::web::WebStatus::load),
            signed_in: host
                .signed_in
                .map(|path| domicile_mcp::signed_in(path, (host.clock)()))
                .unwrap_or_default(),
        }),
        AppRequest::DetailedLogging => match (host.ask)(&Request::LogLevels)? {
            Response::LogLevels { levels } => Ok(detailed(&levels)),
            other => Err(refusal_or_surprise(other)),
        },
        AppRequest::SetDetailedLogging { on } => {
            let request = match on {
                true => Request::SetLogLevel {
                    level: LogLevel::Debug,
                    subsystems: Vec::new(),
                },
                false => Request::ResetLogLevels,
            };
            match (host.ask)(&request)? {
                Response::LogLevels { levels } => Ok(detailed(&levels)),
                other => Err(refusal_or_surprise(other)),
            }
        }
        AppRequest::ExportLogs { redact } => {
            let folder = host
                .downloads
                .ok_or("HOME is not set, so there is no Downloads folder to save to")?;
            std::fs::create_dir_all(folder)
                .map_err(|why| format!("cannot make {}: {why}", folder.display()))?;
            let to = ExportTo::Folder(folder.to_path_buf());
            match (host.ask)(&Request::ExportLogs { to, redact })? {
                Response::ExportedLogs { file, unhidden } => Ok(AppReply::ExportedLogs {
                    path: file,
                    unhidden,
                }),
                other => Err(refusal_or_surprise(other)),
            }
        }
        AppRequest::OpenDownloads => {
            let folder = host
                .downloads
                .ok_or("HOME is not set, so there is no Downloads folder to open")?;
            (host.open)(folder)?;
            Ok(AppReply::Opened)
        }
        AppRequest::SignOutWebAgent { client } => {
            let path = host
                .signed_in
                .ok_or("there is no state directory to sign agents out of")?;
            domicile_mcp::sign_out(path, &client)
                .map_err(|why| format!("could not sign {client} out: {why}"))?;
            Ok(AppReply::Done)
        }
        AppRequest::RetryWebAgents => {
            let path = host
                .web_status
                .ok_or("XDG_RUNTIME_DIR is not set, so there is no desk to ask")?;
            domicile_mcp::web::retry_now(path)
                .map_err(|why| format!("could not ask the desk to try again: {why}"))?;
            Ok(AppReply::Done)
        }
    }
}

/// `directory` with a leading `~` or `~/` expanded, refused unless absolute:
/// the engine does not share the app's idea of a working directory.
fn absolute(directory: &Path, home: Option<&Path>) -> Result<PathBuf, String> {
    let expanded = match (directory.strip_prefix("~"), home) {
        (Ok(rest), Some(home)) => home.join(rest),
        (Ok(_), None) => return Err("HOME is not set, so ~ names no folder".to_string()),
        (Err(_), _) => directory.to_path_buf(),
    };
    match expanded.is_absolute() {
        true => Ok(expanded),
        false => Err(format!(
            "{} is not a folder this host can find: write an absolute path, or one under ~",
            directory.display()
        )),
    }
}

/// The temporary changes to the config after `request`.
fn overrides(host: &Host, request: &Request) -> Result<AppReply, String> {
    match (host.ask)(request)? {
        Response::ConfigOverrides { overrides } => Ok(AppReply::ConfigOverrides { overrides }),
        other => Err(refusal_or_surprise(other)),
    }
}

/// Which files the desktop edits, asked fresh each time so a page can never
/// name one.
fn settings_files(host: &Host) -> Result<SettingsFiles, String> {
    match (host.ask)(&Request::SettingsFiles)? {
        Response::SettingsFiles { files } => Ok(files),
        other => Err(refusal_or_surprise(other)),
    }
}

/// A file's path, text and whether it can be written, or null for none.
fn file(path: Option<&Path>, host: &Host) -> Result<Option<HostFile>, String> {
    path.map(|path| {
        Ok(HostFile {
            path: path.to_path_buf(),
            text: read(path, host)?,
            writable: (host.writable)(path),
        })
    })
    .transpose()
}

/// `extension` as the Settings app takes it: its icon as a `data:` URL in
/// place of the icon's path, since the app cannot read files. Null when it has
/// no icon, or the icon cannot be read, so the app draws its own placeholder.
fn with_icon(mut extension: InstalledExtension, host: &Host) -> ShownExtension {
    let icon = extension
        .icon_path
        .take()
        .and_then(|path| icon_data_url(Path::new(&path), host));
    ShownExtension { extension, icon }
}

/// The image at `path` as a `data:` URL, or `None` for a file that cannot be
/// read or is not an image a manifest may name.
fn icon_data_url(path: &Path, host: &Host) -> Option<String> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    let mime = match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "svg" => "image/svg+xml",
        _ => return None,
    };
    let bytes = (host.read_bytes)(path).ok()?;
    Some(format!("data:{mime};base64,{}", STANDARD.encode(&bytes)))
}

fn read(path: &Path, host: &Host) -> Result<String, String> {
    (host.read)(path).map_err(|why| format!("cannot read {}: {why}", path.display()))
}

/// [`read`], or `None` when there is no file.
fn read_if_there(path: &Path, host: &Host) -> Result<Option<String>, String> {
    match (host.read)(path) {
        Ok(text) => Ok(Some(text)),
        Err(why) if why.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(why) => Err(format!("cannot read {}: {why}", path.display())),
    }
}

/// Writes `text` to `path`, refusing a read-only file, a JSON config the
/// compositor would refuse, and one whose `shell_options` the declaration at
/// `options` refuses.
fn write(
    path: &Path,
    target: Target,
    text: &str,
    options: Option<&Path>,
    host: &Host,
) -> Result<(), String> {
    if !(host.writable)(path) {
        return Err(format!("{} is read-only", path.display()));
    }
    if matches!(target, Target::Config) && !is_module(path) {
        let config = Config::parse(text)
            .map_err(|why| format!("the compositor would refuse this: {why}"))?;
        if let Some(declared) = options
            .map(|options| read_if_there(options, host))
            .transpose()?
        {
            check_shell_options(&config, path, declared.as_deref(), host)?;
        }
    }
    (host.write)(path, text).map_err(|why| format!("cannot write {}: {why}", path.display()))
}

/// Refuses `config` when it gives the shell's options values the declaration
/// `declared` refuses, except ones the file at `path` already gave: a shell
/// that drops an option leaves it in the file, and refusing every write for it
/// would leave the form unable to change anything.
fn check_shell_options(
    config: &Config,
    path: &Path,
    declared: Option<&str>,
    host: &Host,
) -> Result<(), String> {
    let Some(declared) = declared else {
        return Ok(());
    };
    // A file that does not read or parse gave no options.
    let before = match (host.read)(path)
        .ok()
        .and_then(|text| Config::parse(&text).ok())
    {
        Some(before) => problems(declared, &before.shell_options)?,
        None => Vec::new(),
    };
    let added: Vec<String> = problems(declared, &config.shell_options)?
        .into_iter()
        .filter(|problem| !before.contains(problem))
        .collect();
    match added.is_empty() {
        true => Ok(()),
        false => Err(format!(
            "the shell would drop these options: {}",
            added.join("; ")
        )),
    }
}

/// The desktop's own refusal, or a note that it answered another question.
fn refusal_or_surprise(response: Response) -> String {
    match response {
        Response::Refused { why } => why,
        other => format!("the desktop answered {other:?}, which was not asked"),
    }
}

/// The directories to watch for edits to `files`: each file's own.
pub fn watched(files: &SettingsFiles) -> Vec<PathBuf> {
    let mut directories: Vec<PathBuf> = [files.config.as_deref(), files.shell.as_deref()]
        .into_iter()
        .flatten()
        .filter_map(|file| file.parent().map(Path::to_path_buf))
        .collect();
    directories.sort();
    directories.dedup();
    directories
}

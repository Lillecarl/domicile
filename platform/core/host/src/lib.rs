//! The compositor's window, focus and desktop state, without Wayland or GPU
//! dependencies so it can be unit tested.
//!
//! [`Host`] holds two halves that never read each other: [`Windows`], the
//! windows, their focus and the scene, and [`DesktopState`], what the chromes
//! are told about the desktop around them. The compositor calls
//! [`Windows::app_mapped`] when a client maps a toplevel, passes page messages
//! to [`Windows::handle_chrome_message`], and asks
//! [`Windows::keyboard_target`] where keys go.

use std::collections::HashMap;

use std::collections::BTreeMap;

use domicile_protocol::{
    AppFrame, Appearance, BoundShortcut, BrowserProfile, Capturing, CastPick, ChromeMessage,
    DesktopStatus, DisplayInfo, ExtensionSettings, HostMessage, ListedDisplay, ListedInput,
    ListedView, ListedWindow, MonitorInfo, Notification, Owner, PortalRequest, PortalWallpaper,
    RecordedSource, Theme, TrayItem, WindowKind,
};

pub mod app_origins;
pub mod bells;
pub mod cast_grants;
pub mod clipboard;
pub mod data_url;
pub mod dbus_json;
mod desk_apps;
pub mod device_changes;
pub mod displays_asleep;
pub mod electron_entries;
pub mod fanout;
pub mod file_changes;
pub mod file_filters;
pub mod file_index;
pub mod file_search;
pub mod fresh_file;
pub mod global_shortcuts;
pub mod home_drives;
pub mod home_walk;
pub mod home_watch;
pub mod idle_holds;
pub mod idle_watches;
pub mod index_file;
pub mod index_location;
pub mod ipc;
pub mod keymaps;
pub mod launcher_icon;
pub mod links;
pub mod lock_policy;
mod lock_screen_readouts;
pub mod named_icons;
pub mod notifications;
pub mod open_files;
mod png;
pub mod portal_notifications;
pub mod portals;
pub mod priority;
pub mod recording;
pub mod screen_keyboard;
pub mod screenshot;
pub mod sessions;
pub mod shell_commands;
pub mod system;
pub mod system_keyboard;
pub mod terminals;
#[cfg(test)]
mod test_pipe;
pub mod theme_turnover;
pub mod thumbnail;
pub mod tray;
pub mod unlock_backoff;
pub mod unlock_refusals;
pub mod uri;
pub mod usb_names;
pub mod wallpaper;
pub mod white_point;
pub mod window_requests;
pub mod xdg_foreign;

mod desktop_state;
mod windows;

pub use desktop_state::DesktopState;
use domicile_scene::{KeyboardTarget, Scene};
pub use windows::Windows;

/// Identifier for a connected app (Wayland toplevel), assigned by the host.
pub type AppId = String;

/// Something went wrong applying a chrome message.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum HostError {
    #[error("no such app: {0}")]
    UnknownApp(AppId),
}

/// What the browser blocks with, as [`HostMessage::BrowserProfiles`]
/// carries it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct BrowserFilters {
    /// The filter lists ads and trackers are blocked with.
    pub block_lists: Vec<String>,
    /// Filter rules of the user's own, on top of `block_lists`.
    pub block_rules: Vec<String>,
    /// The filter lists cookie banners are hidden with.
    pub cookie_banner_lists: Vec<String>,
    /// The scriptlets the lists' `##+js(...)` rules run, if any.
    pub scriptlet_resources: Option<String>,
    /// Whether Electron apps' web pages are blocked in too, in Standard.
    pub block_in_electron_apps: bool,
}

/// A client window, whether or not the chrome has placed it.
#[derive(Debug, Clone)]
pub struct App {
    pub app_id: AppId,
    /// Creation order, so [`Windows::open_apps`] re-announces windows in that
    /// order.
    pub arrival: u64,
    /// What the client said when it first drew, or `None` before. Until then
    /// the chromes have not heard of the window. See [`Windows::app_mapped`].
    pub mapped: Option<Mapped>,
    pub title: Option<String>,
    /// The client's `xdg_toplevel.set_app_id`; `None` until it sets one.
    pub desktop_id: Option<String>,
    /// The process that connected the window's client.
    pub owner: Owner,
    /// The window's identifier on `ext-foreign-toplevel-list-v1`.
    pub toplevel_id: String,
    /// Content size of the latest committed buffer; `None` before the first.
    pub size: Option<(f64, f64)>,
    /// The window this one is a dialog for (`xdg_toplevel.set_parent`).
    pub transient_for: Option<AppId>,
    /// The compositor dropped an activation request for the window, and it
    /// has not had the keyboard since.
    pub urgent: bool,
    /// Size limits in logical units. `0` on an axis means no limit.
    pub min_size: (f64, f64),
    pub max_size: (f64, f64),
    /// The client holds an active `zwp_keyboard_shortcuts_inhibitor_v1`.
    pub inhibits_shortcuts: bool,
    /// The page anchor the client asked to be laid out at. See
    /// [`HostMessage::AppAnchored`].
    pub anchor: Option<String>,
    /// Where the latest launch the window answered started. See
    /// [`HostMessage::AppLaunchedFrom`].
    pub launched_from: Option<String>,
    /// The window's latest synced frame. See [`Windows::sync_frame`].
    pub frame: u32,
}

/// What a client says about its window by its first frame.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Mapped {
    /// The size the first frame was drawn at, logical.
    pub size: (f64, f64),
    /// `xdg_toplevel.set_parent` named another window.
    pub has_parent: bool,
    /// The client asked to draw its own frame.
    pub client_frame: bool,
}

/// A popup a client opened over one of its windows. See
/// [`HostMessage::PopupPlaced`].
#[derive(Debug, Clone, PartialEq)]
pub struct Popup {
    pub app_id: AppId,
    /// Shares [`App::arrival`]'s counter, so a popup sorts after its parent.
    pub arrival: u64,
    pub parent: AppId,
    pub position: (f64, f64),
    pub size: (f64, f64),
    pub grab: bool,
    /// The popup's latest synced frame. See [`Windows::sync_frame`].
    pub frame: u32,
}

/// A browser window as the engine reports it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BrowserWindow {
    /// The engine's id for it.
    pub id: String,
    /// The page's title, or empty.
    pub title: String,
    /// The app window's id, or empty for any other window.
    pub app_id: String,
    /// The address it shows, or the one it is opening.
    pub url: String,
    /// Whether it is a private window.
    pub private: bool,
    /// The views it holds and shows, bottom first.
    pub views: Vec<ListedView>,
}

/// The config's look in each theme. The two differ only where the config
/// gives a mode its own value, such as the cursor theme.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Appearances {
    pub dark: Appearance,
    pub light: Appearance,
}

impl Appearances {
    fn in_theme(&self, theme: Theme) -> &Appearance {
        match theme {
            Theme::Dark => &self.dark,
            Theme::Light => &self.light,
        }
    }
}

/// The compositor's orchestration state: its windows, and what the chromes
/// are told about the desktop around them. Neither half reads the other, so
/// the compositor holds both under one lock and calls the one it needs.
#[derive(Debug, Default)]
pub struct Host {
    pub windows: Windows,
    pub desktop: DesktopState,
}

impl Host {
    pub fn new() -> Self {
        Host::default()
    }
}

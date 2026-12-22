//! What the chromes are told about the desktop around the windows: its
//! displays, theme and look, the config they are handed, the tray, the
//! notifications and the portal requests.

use super::*;

/// Which monitors are off. See [`DesktopState::describe_darkness`].
#[derive(Debug, Clone, Default)]
struct Darkness {
    /// Every one: blanked or slept together.
    all: bool,
    /// The ones slept by name.
    asleep: Vec<String>,
}

/// The desktop around the windows, as the chromes are told it.
#[derive(Debug, Default)]
pub struct DesktopState {
    /// The desktop's displays.
    ///
    /// Empty until described. The `domicile` daemon never describes one, so
    /// it reports no screens rather than an invented display.
    displays: Vec<DisplayInfo>,
    /// The lit monitors' names and HDR states. Empty until described, like
    /// `displays`.
    monitors: Vec<MonitorInfo>,
    /// The compiled keymap, for the browser process rather than the page.
    ///
    /// `None` until set. The `domicile` daemon and unit tests have no
    /// keyboard, so they send no keymap rather than an invented layout.
    keymap: Option<String>,
    /// The [`HostMessage::Extensions`] naming the config's Chrome extensions
    /// (Web Store ids, unpacked directories, settings) for the browser
    /// process to install.
    ///
    /// `None` until set. The browser uninstalls extensions missing from the
    /// list, so a host without a config must not send an empty one.
    extensions: Option<HostMessage>,
    /// Host names of sites the browser draws dark, for
    /// [`HostMessage::ForceDark`].
    force_dark: Vec<String>,
    /// The [`HostMessage::Spellcheck`] the config's `spellcheck` makes.
    /// `None` until set; a host without a config sends none.
    spellcheck: Option<HostMessage>,
    /// The [`HostMessage::BrowserProfiles`] the config's `browser` makes.
    /// `None` until set; a host without a config sends none.
    browser_profiles: Option<HostMessage>,
    /// The keysyms the keymap types, with every key each is on, and the config's shell
    /// options as JSON text, for [`HostMessage::ShellConfig`]. `None` until
    /// set, as for `keymap`.
    shell_config: Option<(BTreeMap<String, Vec<u32>>, String)>,
    /// The chromes' theme.
    ///
    /// Not an `Option`: a page always paints in some theme. The default
    /// matches `theme.mode`'s default.
    theme: Theme,
    /// The client windows' theme. Separate from `theme` because windows
    /// switch after the chromes (see [`theme_turnover`]).
    windows_theme: Theme,
    /// The config's look in each theme.
    appearances: Appearances,
    /// The system tray's icons.
    ///
    /// `None` until set. The `domicile` daemon has no session bus, so it
    /// sends no tray rather than an empty one.
    tray: Option<Vec<TrayItem>>,
    /// The desktop's notifications. `None` until set, as for `tray`.
    notifications: Option<Vec<Notification>>,
    /// The unanswered portal dialogs and the running input sessions. `None`
    /// until set, as for `tray`.
    portal_requests: Option<(Vec<PortalRequest>, Vec<Capturing>)>,
    /// The chords applications hold, which ride on the portal requests.
    global_shortcuts: Vec<BoundShortcut>,
    /// The pictures set through the Wallpaper portal, which ride on the portal
    /// requests.
    portal_wallpaper: PortalWallpaper,
    /// Whether agents are let reach the whole desk without asking, which
    /// rides on the portal requests.
    agents_full_control: bool,
    /// The input devices, in the engine's order.
    inputs: Vec<ListedInput>,
    /// Which monitors are off.
    darkness: Darkness,
}

impl DesktopState {
    /// Replace the desktop's displays, for chromes that connect later.
    pub fn describe_displays(&mut self, displays: Vec<DisplayInfo>) {
        self.displays = displays;
    }

    /// Replace the lit monitors' names and HDR states, for
    /// [`HostMessage::Monitors`].
    pub fn describe_monitors(&mut self, monitors: Vec<MonitorInfo>) {
        self.monitors = monitors;
    }

    /// The monitors message, answering `which_monitors`.
    pub fn monitors(&self) -> HostMessage {
        HostMessage::Monitors {
            monitors: self.monitors.clone(),
        }
    }

    /// Record which monitors are off: every one when `all`, else those named
    /// in `asleep`.
    pub fn describe_darkness(&mut self, all: bool, asleep: Vec<String>) {
        self.darkness = Darkness { all, asleep };
    }

    /// Every display with the names it answers to and whether it is lit,
    /// answering `which_displays`.
    pub fn list_displays(&self) -> HostMessage {
        HostMessage::DisplayList {
            displays: self
                .displays
                .iter()
                .map(|display| {
                    let names = self
                        .monitors
                        .iter()
                        .find(|monitor| monitor.names.contains(&display.name))
                        .map_or_else(
                            || vec![display.name.clone()],
                            |monitor| monitor.names.clone(),
                        );
                    let lit = !self.darkness.all
                        && !names.iter().any(|name| self.darkness.asleep.contains(name));
                    ListedDisplay {
                        display: display.clone(),
                        names,
                        lit,
                    }
                })
                .collect(),
        }
    }

    /// How the desktop is, answering `which_status`. The lock, the keymap and
    /// the idle holds are the compositor's, so it passes them.
    pub fn status(
        &self,
        locked: bool,
        keymap: Option<String>,
        held_awake_by: Vec<String>,
    ) -> HostMessage {
        HostMessage::Status(DesktopStatus {
            theme: self.theme,
            locked,
            keymap,
            screens_off: self.darkness.all,
            held_awake_by,
            capturing: self
                .portal_requests
                .as_ref()
                .map(|(_, capturing)| capturing.clone())
                .unwrap_or_default(),
        })
    }

    /// Replace the input devices, as the engine reports them.
    pub fn input_devices(&mut self, inputs: Vec<ListedInput>) {
        self.inputs = inputs;
    }

    /// Every input device the engine reads, answering `which_inputs`.
    pub fn list_inputs(&self) -> HostMessage {
        HostMessage::InputList {
            inputs: self.inputs.clone(),
        }
    }

    /// The output name of the monitor `name` calls, which may be any name a
    /// profile matches: its output name, connector or panel.
    ///
    /// Errs with a message listing every monitor's names when no monitor, or
    /// more than one, answers to `name`: identical monitors with no serial
    /// share a panel name.
    pub fn display_named(&self, name: &str) -> Result<&str, String> {
        let named: Vec<&MonitorInfo> = self
            .monitors
            .iter()
            .filter(|monitor| monitor.names.iter().any(|own| own == name))
            .collect();
        match named.as_slice() {
            [monitor] => Ok(monitor.names[0].as_str()),
            [] => Err(format!("no display {name:?}; {}", self.listed_displays())),
            several => Err(format!(
                "{} displays are {name:?}; {}",
                several.len(),
                self.listed_displays()
            )),
        }
    }

    /// Every monitor by its names, for an error that names none or several.
    fn listed_displays(&self) -> String {
        let displays: Vec<String> = self
            .monitors
            .iter()
            .map(|monitor| {
                monitor
                    .names
                    .iter()
                    .map(|own| format!("{own:?}"))
                    .collect::<Vec<_>>()
                    .join(" / ")
            })
            .collect();
        format!("displays: {}", displays.join(", "))
    }

    /// The displays message, sent on handshake and broadcast on change.
    pub fn describe_desktop(&self) -> HostMessage {
        HostMessage::Displays {
            displays: self.displays.clone(),
        }
    }

    /// Replace the compiled keymap, for chromes that connect later.
    ///
    /// The keymap comes from the seat's `input.keyboard`, so the browser and
    /// the compositor decode keys the same way.
    pub fn set_keymap(&mut self, keymap: String) {
        self.keymap = Some(keymap);
    }

    /// The keymap message, or `None` if no keymap was set.
    pub fn describe_keymap(&self) -> Option<HostMessage> {
        self.keymap
            .clone()
            .map(|keymap| HostMessage::Keymap { keymap })
    }

    /// Replace the config's extensions, for chromes that connect later.
    pub fn set_extensions(
        &mut self,
        web_store: Vec<String>,
        unpacked: Vec<String>,
        settings: BTreeMap<String, ExtensionSettings>,
    ) {
        self.extensions = Some(HostMessage::Extensions {
            web_store,
            unpacked,
            settings,
        });
    }

    /// The extensions message, or `None` if none were set.
    pub fn describe_extensions(&self) -> Option<HostMessage> {
        self.extensions.clone()
    }

    /// Replace the browser profiles, for chromes that connect later.
    pub fn set_browser_profiles(
        &mut self,
        profiles: Vec<BrowserProfile>,
        default_profile: String,
        default_private_profile: String,
        sites: BTreeMap<String, String>,
        filters: BrowserFilters,
    ) {
        self.browser_profiles = Some(HostMessage::BrowserProfiles {
            profiles,
            default_profile,
            default_private_profile,
            sites,
            block_lists: filters.block_lists,
            block_rules: filters.block_rules,
            cookie_banner_lists: filters.cookie_banner_lists,
            scriptlet_resources: filters.scriptlet_resources,
            block_in_electron_apps: filters.block_in_electron_apps,
        });
    }

    /// The browser profiles message, or `None` if none were set.
    pub fn describe_browser_profiles(&self) -> Option<HostMessage> {
        self.browser_profiles.clone()
    }

    /// Replace the sites the browser draws dark, for chromes that connect
    /// later.
    pub fn set_force_dark(&mut self, sites: Vec<String>) {
        self.force_dark = sites;
    }

    /// The message naming the sites the browser draws dark.
    pub fn describe_force_dark(&self) -> HostMessage {
        HostMessage::ForceDark {
            sites: self.force_dark.clone(),
        }
    }

    /// Replace whether and in which languages the browser checks spelling,
    /// for chromes that connect later.
    pub fn set_spellcheck(&mut self, enabled: bool, languages: Vec<String>) {
        self.spellcheck = Some(HostMessage::Spellcheck { enabled, languages });
    }

    /// The spell checking message, or `None` if none was set.
    pub fn describe_spellcheck(&self) -> Option<HostMessage> {
        self.spellcheck.clone()
    }

    /// Replace the keysym-to-keycodes map and the shell's options, for
    /// chromes that connect later.
    pub fn set_shell_config(&mut self, keys: BTreeMap<String, Vec<u32>>, options: String) {
        self.shell_config = Some((keys, options));
    }

    /// The shell config message, or `None` if none was set.
    pub fn describe_shell_config(&self) -> Option<HostMessage> {
        self.shell_config
            .clone()
            .map(|(keys, options)| HostMessage::ShellConfig { keys, options })
    }

    /// Set the theme and return the messages to broadcast to every chrome:
    /// none if it did not change, else the theme, then the appearance if the
    /// new theme's differs.
    ///
    /// The startup config, a reload and [`ChromeMessage::SetTheme`] all call
    /// this. Skipping unchanged themes avoids a theme transition on every
    /// page each time the config file is rewritten.
    pub fn set_theme(&mut self, theme: Theme) -> Vec<HostMessage> {
        if self.theme == theme {
            Vec::new()
        } else {
            let restyled =
                self.appearances.in_theme(self.theme) != self.appearances.in_theme(theme);
            self.theme = theme;
            [
                Some(self.describe_theme()),
                restyled.then(|| self.describe_appearance()),
            ]
            .into_iter()
            .flatten()
            .collect()
        }
    }

    /// The theme message, sent on handshake and broadcast on change.
    pub fn describe_theme(&self) -> HostMessage {
        HostMessage::Theme { theme: self.theme }
    }

    /// Set the windows' theme and return the message to broadcast, or `None`
    /// if it did not change.
    pub fn set_windows_theme(&mut self, theme: Theme) -> Option<HostMessage> {
        (self.windows_theme != theme).then(|| {
            self.windows_theme = theme;
            self.describe_windows_theme()
        })
    }

    /// The windows' theme message.
    pub fn describe_windows_theme(&self) -> HostMessage {
        HostMessage::WindowsTheme {
            theme: self.windows_theme,
        }
    }

    /// Set the config's appearances and return the message to broadcast, or
    /// `None` if the current theme's did not change.
    pub fn set_appearance(&mut self, appearances: Appearances) -> Option<HostMessage> {
        let restyled = self.appearances.in_theme(self.theme) != appearances.in_theme(self.theme);
        self.appearances = appearances;
        restyled.then(|| self.describe_appearance())
    }

    /// The current theme's appearance message, sent on handshake and
    /// broadcast on change.
    pub fn describe_appearance(&self) -> HostMessage {
        HostMessage::Appearance(self.appearances.in_theme(self.theme).clone())
    }

    /// Set the tray's icons and return the message to broadcast, or `None` if
    /// they did not change.
    ///
    /// Tray items often re-signal unchanged state, so skipping repeats avoids
    /// redundant redraws.
    pub fn set_tray(&mut self, items: Vec<TrayItem>) -> Option<HostMessage> {
        (self.tray.as_ref() != Some(&items)).then(|| {
            let message = HostMessage::Tray {
                items: items.clone(),
            };
            self.tray = Some(items);
            message
        })
    }

    /// The tray message, or `None` if no tray was set.
    pub fn describe_tray(&self) -> Option<HostMessage> {
        self.tray.clone().map(|items| HostMessage::Tray { items })
    }

    /// Set the notifications and return the message to broadcast, or `None`
    /// if they did not change.
    pub fn set_notifications(&mut self, items: Vec<Notification>) -> Option<HostMessage> {
        (self.notifications.as_ref() != Some(&items)).then(|| {
            let message = HostMessage::Notifications {
                items: items.clone(),
            };
            self.notifications = Some(items);
            message
        })
    }

    /// The notifications message, or `None` if none were set.
    pub fn describe_notifications(&self) -> Option<HostMessage> {
        self.notifications
            .clone()
            .map(|items| HostMessage::Notifications { items })
    }

    /// Set the unanswered portal dialogs and the running input sessions, and
    /// return the message to broadcast, or `None` if they did not change.
    pub fn set_portal_requests(
        &mut self,
        items: Vec<PortalRequest>,
        capturing: Vec<Capturing>,
    ) -> Option<HostMessage> {
        let set = (items, capturing);
        (self.portal_requests.as_ref() != Some(&set)).then(|| {
            self.portal_requests = Some(set);
            self.describe_portal_requests()
                .expect("the requests were just set")
        })
    }

    /// Set the chords applications hold through the GlobalShortcuts portal and
    /// return the message to broadcast, or `None` if they did not change. They
    /// ride on [`HostMessage::PortalRequests`].
    pub fn set_global_shortcuts(&mut self, shortcuts: Vec<BoundShortcut>) -> Option<HostMessage> {
        (self.global_shortcuts != shortcuts).then(|| {
            self.global_shortcuts = shortcuts;
            self.describe_portal_requests()
                .expect("the requests are set before any shortcut is bound")
        })
    }

    /// Set the Wallpaper portal's pictures and return the message to
    /// broadcast, or `None` if they did not change. They ride on
    /// [`HostMessage::PortalRequests`].
    pub fn set_portal_wallpaper(&mut self, wallpaper: PortalWallpaper) -> Option<HostMessage> {
        (self.portal_wallpaper != wallpaper).then(|| {
            self.portal_wallpaper = wallpaper;
            self.describe_portal_requests()
                .expect("the requests are set before any wallpaper is shown")
        })
    }

    /// Says, with the portal requests, whether every agent is let reach the
    /// whole desk without asking: `domicile --agents-full-control`, until the
    /// first stop of an agent. Returns the message to broadcast, or `None`
    /// if it did not change or no portal requests are set yet.
    pub fn set_agents_full_control(&mut self, full_control: bool) -> Option<HostMessage> {
        (self.agents_full_control != full_control)
            .then(|| {
                self.agents_full_control = full_control;
                self.describe_portal_requests()
            })
            .flatten()
    }

    /// The portal requests message, or `None` if none were set.
    pub fn describe_portal_requests(&self) -> Option<HostMessage> {
        self.portal_requests
            .clone()
            .map(|(items, capturing)| HostMessage::PortalRequests {
                items,
                capturing,
                shortcuts: self.global_shortcuts.clone(),
                wallpaper: self.portal_wallpaper.clone(),
                agents_full_control: self.agents_full_control,
            })
    }
}

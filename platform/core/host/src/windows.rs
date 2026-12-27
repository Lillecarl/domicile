//! The compositor's windows: the scene, the native windows and popups the
//! chromes are told of, the browser windows the engine reports, and which
//! agent holds each.

use super::*;

/// A window's size limit on neither axis, as xdg-shell spells it.
const NO_LIMIT: (f64, f64) = (0.0, 0.0);

/// The windows, their focus and the scene they are placed in.
#[derive(Debug, Default)]
pub struct Windows {
    scene: Scene,
    apps: HashMap<AppId, App>,
    popups: HashMap<AppId, Popup>,
    next_id: u64,
    /// The focus holder last sent to the chromes, for [`Windows::focus_change`].
    told_focus: Option<AppId>,
    /// Handles clients exported their windows under, for a portal's
    /// `parent_window`.
    exports: xdg_foreign::Exports,
    /// Each browser window's identifier on `ext-foreign-toplevel-list-v1`, by
    /// the engine's window id.
    browser_toplevel_ids: BTreeMap<String, String>,
    /// The browser windows, in the engine's order.
    browser_windows: Vec<BrowserWindow>,
    /// The agent seat holding each window an agent holds, by app id, or by
    /// engine id for a browser window. See [`Windows::describe_agent_holds`].
    agent_holds: HashMap<AppId, String>,
    /// The agent seat whose keyboard is in each window an agent's keyboard
    /// is in, keyed as [`Windows::describe_agent_holds`] keys them.
    agent_focuses: HashMap<AppId, String>,
}

impl Windows {
    pub fn exports(&self) -> &xdg_foreign::Exports {
        &self.exports
    }

    pub fn exports_mut(&mut self) -> &mut xdg_foreign::Exports {
        &mut self.exports
    }

    /// Which agent seat holds each window an agent holds, by app id or a
    /// browser window's engine id, for [`Windows::list_windows`]. The compositor's agent seats decide it.
    /// `focuses` names, the same way, the window each seat's keyboard is in.
    pub fn describe_agent_holds(
        &mut self,
        holds: HashMap<AppId, String>,
        focuses: HashMap<AppId, String>,
    ) {
        self.agent_holds = holds;
        self.agent_focuses = focuses;
    }

    /// The window agent seat `seat`'s keyboard is in, by app id or a browser
    /// window's engine id, as [`Windows::describe_agent_holds`] last said.
    pub fn focused_by(&self, seat: &str) -> Option<&str> {
        self.agent_focuses
            .iter()
            .find(|(_, focuser)| *focuser == seat)
            .map(|(window, _)| window.as_str())
    }

    /// The agent seat that holds window `window`, by app id or a browser
    /// window's engine id, as [`Windows::describe_agent_holds`] last said.
    pub fn held_by(&self, window: &str) -> Option<&str> {
        self.agent_holds.get(window).map(String::as_str)
    }

    /// Every drawn native window in the order they opened, then every browser
    /// window the engine listed, answering `which_windows`.
    pub fn list_windows(&self) -> HostMessage {
        let focused = self.focus_holder();
        let mut native: Vec<&App> = self
            .apps
            .values()
            .filter(|app| app.mapped.is_some())
            .collect();
        native.sort_by_key(|app| app.arrival);
        let browser = self.browser_windows.iter().filter_map(|window| {
            Some(ListedWindow {
                id: self.browser_toplevel_ids.get(&window.id)?.clone(),
                kind: WindowKind::Browser,
                title: window.title.clone(),
                app: (!window.app_id.is_empty()).then(|| window.app_id.clone()),
                pid: None,
                size: None,
                focused: false,
                urgent: false,
                held_by: self.agent_holds.get(&window.id).cloned(),
                focused_by: self.agent_focuses.get(&window.id).cloned(),
                // An older engine says no address.
                url: (!window.url.is_empty()).then(|| window.url.clone()),
                private: window.private,
                engine_id: Some(window.id.clone()),
                views: window.views.clone(),
            })
        });
        HostMessage::WindowList {
            windows: native
                .into_iter()
                .map(|app| ListedWindow {
                    id: app.toplevel_id.clone(),
                    kind: WindowKind::Native,
                    title: app.title.clone().unwrap_or_default(),
                    app: app.desktop_id.clone(),
                    pid: Some(app.owner.pid),
                    size: app.size.map(|(width, height)| [width, height]),
                    focused: focused.as_ref() == Some(&app.app_id),
                    urgent: app.urgent,
                    held_by: self.agent_holds.get(&app.app_id).cloned(),
                    focused_by: self.agent_focuses.get(&app.app_id).cloned(),
                    url: None,
                    private: false,
                    engine_id: None,
                    views: Vec::new(),
                })
                .chain(browser)
                .collect(),
        }
    }

    /// Replace the browser windows, as the engine reports them.
    pub fn browser_windows(&mut self, windows: Vec<BrowserWindow>) {
        self.browser_windows = windows;
    }

    /// Whether the engine listed a browser window with engine id `id`.
    pub fn is_browser_window(&self, id: &str) -> bool {
        self.browser_windows.iter().any(|window| window.id == id)
    }

    /// Whether the application with desktop id `app` has a browser window
    /// open, as a web app or an Electron app on the engine does. The engine
    /// lists none its app hid.
    pub fn has_a_browser_window(&self, app: &str) -> bool {
        self.browser_windows
            .iter()
            .any(|window| window.app_id == app)
    }

    /// Whether the browser window with engine id `id` is private, or `None`
    /// when the engine listed none.
    pub fn browser_window_private(&self, id: &str) -> Option<bool> {
        self.browser_windows
            .iter()
            .find(|window| window.id == id)
            .map(|window| window.private)
    }

    /// The native window whose `ext-foreign-toplevel-list-v1` identifier is
    /// `id`: its app id and its client's process. Errs saying why there is
    /// none, as `domicile focus-window` and the like print it.
    pub fn native_window(&self, id: &str) -> Result<(AppId, i32), String> {
        if let Some(app) = self
            .apps
            .values()
            .find(|app| app.toplevel_id == id && app.mapped.is_some())
        {
            return Ok((app.app_id.clone(), app.owner.pid));
        }
        if self
            .browser_toplevel_ids
            .values()
            .any(|listed| listed == id)
        {
            return Err(format!(
                "{id} is a browser window, which the shell shows and closes; \
                 only a native window can be focused, closed or killed here"
            ));
        }
        Err(format!("no window {id}; domicile list-windows lists them"))
    }

    /// Register a new Wayland toplevel, listed on
    /// `ext-foreign-toplevel-list-v1` as `toplevel_id`, and return its id.
    ///
    /// The chromes hear of it at [`Windows::app_mapped`]. Until then, changes to
    /// it are recorded and not reported.
    pub fn app_created(&mut self, owner: Owner, toplevel_id: String) -> AppId {
        self.next_id += 1;
        let app_id = format!("app-{}", self.next_id);
        self.apps.insert(
            app_id.clone(),
            App {
                app_id: app_id.clone(),
                arrival: self.next_id,
                mapped: None,
                title: None,
                desktop_id: None,
                owner,
                toplevel_id,
                size: None,
                transient_for: None,
                urgent: false,
                min_size: NO_LIMIT,
                max_size: NO_LIMIT,
                inhibits_shortcuts: false,
                anchor: None,
                launched_from: None,
                frame: 0,
            },
        );
        app_id
    }

    /// The next synced frame of a window or popup, for a submit the
    /// compositor syncs. Returns `None` for an unknown app.
    ///
    /// Frame 0 is the id the page allocated, so the first is 1. See
    /// `docs/architecture/WINDOW-COMPOSITING.md#synced-frames`.
    pub fn sync_frame(&mut self, app_id: &str) -> Option<u32> {
        let frame = match self.apps.get_mut(app_id) {
            Some(app) => &mut app.frame,
            None => &mut self.popups.get_mut(app_id)?.frame,
        };
        *frame += 1;
        Some(*frame)
    }

    /// The engine was replaced, and the new one has every surface at frame 0.
    pub fn engine_replaced(&mut self) {
        for app in self.apps.values_mut() {
            app.frame = 0;
        }
        for popup in self.popups.values_mut() {
            popup.frame = 0;
        }
    }

    /// A window drew its first frame. Returns the messages that announce it,
    /// or none for an unknown or already announced window.
    pub fn app_mapped(&mut self, app_id: &str, mapped: Mapped) -> Vec<HostMessage> {
        match self.apps.get_mut(app_id) {
            Some(app) if app.mapped.is_none() => {
                app.mapped = Some(mapped);
                app.size = Some(mapped.size);
                announced(app, mapped, false)
            }
            _ => Vec::new(),
        }
    }

    /// Messages that re-announce every open window and popup, the browser
    /// windows' toplevel ids, then focus.
    ///
    /// `AppAppeared` is sent once, at map time. A page that was not listening
    /// then (a reload, or a map before the page's first render) needs this to
    /// learn about existing windows. Sorted by arrival so the order is stable.
    pub fn open_apps(&self) -> Vec<HostMessage> {
        // Windows and popups share one counter, so sorting by it puts each
        // parent before its popups.
        let mut open: Vec<(u64, Vec<HostMessage>)> = self
            .apps
            .values()
            .filter_map(|app| Some((app.arrival, announced(app, app.mapped?, true))))
            .chain(
                self.popups
                    .values()
                    .map(|popup| (popup.arrival, vec![placed(popup)])),
            )
            .collect();
        open.sort_by_key(|(arrival, _)| *arrival);
        let browser_toplevels =
            (!self.browser_toplevel_ids.is_empty()).then(|| self.describe_browser_toplevel_ids());
        open.into_iter()
            .flat_map(|(_, messages)| messages)
            .chain(browser_toplevels)
            // Focus goes last because it names a window. It bypasses
            // `focus_change` so it does not consume a change other chromes are
            // still owed.
            .chain(std::iter::once(HostMessage::FocusChanged {
                app_id: self.focus_holder(),
            }))
            .collect()
    }

    /// The browser windows are listed on `ext-foreign-toplevel-list-v1` as
    /// `toplevel_ids`, by the engine's window id. Returns the message to
    /// broadcast, or `None` if they did not change.
    pub fn browser_toplevel_ids(
        &mut self,
        toplevel_ids: BTreeMap<String, String>,
    ) -> Option<HostMessage> {
        (self.browser_toplevel_ids != toplevel_ids).then(|| {
            self.browser_toplevel_ids = toplevel_ids;
            self.describe_browser_toplevel_ids()
        })
    }

    /// The id the compositor or the engine knows the window `list-windows`
    /// lists as `toplevel_id` by: a native window's app id, or a browser
    /// window's engine id. `None` when no window is listed so.
    pub fn window_listed_as(&self, toplevel_id: &str) -> Option<String> {
        self.apps
            .values()
            .find(|app| app.toplevel_id == toplevel_id && app.mapped.is_some())
            .map(|app| app.app_id.clone())
            .or_else(|| {
                self.browser_toplevel_ids
                    .iter()
                    .find(|(_, listed)| *listed == toplevel_id)
                    .map(|(engine_id, _)| engine_id.clone())
            })
    }

    /// `source` as the screen cast picker would answer it: a window by the
    /// id `list-windows` lists it as becomes its app id, or a browser
    /// window's engine id and title.
    pub fn cast_pick(&self, source: RecordedSource) -> Result<CastPick, String> {
        match source {
            RecordedSource::Monitor { name } => Ok(CastPick::Monitor { name }),
            RecordedSource::Region { position, size } => Ok(CastPick::Region { position, size }),
            RecordedSource::Window { id, area } => {
                let native = self
                    .apps
                    .values()
                    .find(|app| app.toplevel_id == id && app.mapped.is_some());
                if let Some(app) = native {
                    return Ok(CastPick::Window {
                        id: app.app_id.clone(),
                        area,
                    });
                }
                self.browser_windows
                    .iter()
                    .find(|window| self.browser_toplevel_ids.get(&window.id) == Some(&id))
                    .map(|window| CastPick::BrowserWindow {
                        id: window.id.clone(),
                        title: window.title.clone(),
                        area,
                    })
                    .ok_or_else(|| format!("no window {id}; domicile list-windows lists them"))
            }
        }
    }

    fn describe_browser_toplevel_ids(&self) -> HostMessage {
        HostMessage::BrowserToplevelIds {
            toplevel_ids: self.browser_toplevel_ids.clone(),
        }
    }

    /// The window with keyboard focus, or `None` for the chrome.
    ///
    /// The compositor sets seat focus from this, so the seat and the chrome
    /// agree.
    pub fn focus_holder(&self) -> Option<AppId> {
        match self.scene.keyboard_target() {
            KeyboardTarget::App(app_id) => Some(app_id),
            KeyboardTarget::Chrome => None,
        }
    }

    /// The message for a client asking for focus, or `None` for an unknown
    /// window.
    ///
    /// Focus does not move. The shell decides and answers with
    /// `ChromeMessage::FocusApp`, so a shell can refuse focus stealing.
    pub fn focus_requested(&self, app_id: &str) -> Option<HostMessage> {
        self.is_announced(app_id)
            .then(|| HostMessage::FocusRequested {
                app_id: app_id.to_string(),
            })
    }

    /// The focus messages to broadcast, or none if focus has not moved since
    /// the last call.
    ///
    /// Callers check this after anything that may move focus: a chrome
    /// message, a routed click or a closed client.
    pub fn focus_change(&mut self) -> Vec<HostMessage> {
        let holder = self.focus_holder();
        if holder == self.told_focus {
            return Vec::new();
        }
        self.told_focus = holder.clone();
        let attended = holder
            .as_deref()
            .and_then(|app_id| self.apps.get_mut(app_id))
            .filter(|app| app.urgent)
            .and_then(|app| {
                app.urgent = false;
                reported(app, urgency(app))
            });
        std::iter::once(HostMessage::FocusChanged { app_id: holder })
            .chain(attended)
            .collect()
    }

    /// The window under the popup `app_id`, however many popups deep, or
    /// `app_id` itself if it names no popup.
    pub fn window_under_popups<'a>(&'a self, app_id: &'a str) -> &'a str {
        match self.popups.get(app_id) {
            Some(popup) => self.window_under_popups(&popup.parent),
            None => app_id,
        }
    }

    /// Whether the chromes have heard of the window `app_id`.
    fn is_announced(&self, app_id: &str) -> bool {
        self.apps
            .get(app_id)
            .is_some_and(|app| app.mapped.is_some())
    }

    /// Record the smallest a client will draw its window. Returns the chrome
    /// notification, or `None` if the app is unknown, unannounced or nothing
    /// changed.
    pub fn app_min_size(&mut self, app_id: &str, size: (f64, f64)) -> Option<HostMessage> {
        let app = self.apps.get_mut(app_id)?;
        if app.min_size == size {
            None
        } else {
            app.min_size = size;
            reported(
                app,
                HostMessage::AppMinSize {
                    app_id: app_id.to_string(),
                    size: wire_size(size),
                },
            )
        }
    }

    /// Record the largest a client will draw its window, as
    /// [`Windows::app_min_size`] does the smallest.
    pub fn app_max_size(&mut self, app_id: &str, size: (f64, f64)) -> Option<HostMessage> {
        let app = self.apps.get_mut(app_id)?;
        if app.max_size == size {
            None
        } else {
            app.max_size = size;
            reported(
                app,
                HostMessage::AppMaxSize {
                    app_id: app_id.to_string(),
                    size: wire_size(size),
                },
            )
        }
    }

    /// Record a client's content size. Returns the chrome notification, or
    /// `None` if the app is unknown or the size has not changed.
    pub fn app_resized(&mut self, app_id: &str, size: (f64, f64)) -> Option<HostMessage> {
        let app = self.apps.get_mut(app_id)?;
        if app.size == Some(size) {
            return None;
        }
        app.size = Some(size);
        reported(
            app,
            HostMessage::AppResized {
                app_id: app_id.to_string(),
                size: wire_size(size),
            },
        )
    }

    /// Record what a client calls its window. Returns the chrome notification,
    /// or `None` if the app is unknown or the name has not changed.
    ///
    /// Smithay already drops unchanged titles; this check keeps the recorded
    /// title and the chromes in step regardless of the caller.
    pub fn app_titled(&mut self, app_id: &str, title: Option<String>) -> Option<HostMessage> {
        let app = self.apps.get_mut(app_id)?;
        if app.title == title {
            None
        } else {
            app.title = title.clone();
            reported(
                app,
                HostMessage::AppTitled {
                    app_id: app_id.to_string(),
                    title,
                },
            )
        }
    }

    /// Record which desktop entry a client says it is. Returns the chrome
    /// notification, or `None` if the app is unknown or the id has not
    /// changed.
    pub fn app_desktop_id(&mut self, app_id: &str, desktop_id: String) -> Option<HostMessage> {
        let app = self.apps.get_mut(app_id)?;
        if app.desktop_id.as_ref() == Some(&desktop_id) {
            None
        } else {
            app.desktop_id = Some(desktop_id.clone());
            reported(
                app,
                HostMessage::AppDesktopId {
                    app_id: app_id.to_string(),
                    desktop_id,
                },
            )
        }
    }

    /// Mark a window as wanting attention, for an activation request the
    /// compositor dropped. Returns the chrome notification, or `None` if the
    /// app is unknown, already wants it or holds the keyboard.
    pub fn app_urgent(&mut self, app_id: &str) -> Option<HostMessage> {
        if self.focus_holder().as_deref() == Some(app_id) {
            return None;
        }
        let app = self.apps.get_mut(app_id)?;
        if app.urgent {
            None
        } else {
            app.urgent = true;
            reported(app, urgency(app))
        }
    }

    /// Record the window a toplevel is a dialog for. Returns the chrome
    /// notification, or `None` if the app is unknown or nothing changed.
    pub fn app_transient_for(
        &mut self,
        app_id: &str,
        transient_for: Option<AppId>,
    ) -> Option<HostMessage> {
        let app = self.apps.get_mut(app_id)?;
        if app.transient_for == transient_for {
            None
        } else {
            app.transient_for = transient_for;
            reported(app, parentage(app))
        }
    }

    /// Record the page anchor a window asked for. Returns the chrome
    /// notification, or `None` if the app is unknown, unannounced or nothing
    /// changed.
    pub fn app_anchored(&mut self, app_id: &str, anchor: Option<String>) -> Option<HostMessage> {
        let app = self.apps.get_mut(app_id)?;
        if app.anchor == anchor {
            None
        } else {
            app.anchor = anchor;
            reported(app, anchoring(app))
        }
    }

    /// Record the launch a window answered. Returns the chrome notification,
    /// or `None` if the app is unknown, unannounced or named that launch
    /// already.
    pub fn app_launched_from(&mut self, app_id: &str, from: String) -> Option<HostMessage> {
        let app = self.apps.get_mut(app_id)?;
        if app.launched_from.as_ref() == Some(&from) {
            None
        } else {
            app.launched_from = Some(from);
            reported(app, launching(app)?)
        }
    }

    /// Record whether a window holds a shortcuts inhibitor. Returns the chrome
    /// notification, or `None` if the app is unknown or nothing changed.
    pub fn app_inhibits_shortcuts(&mut self, app_id: &str, inhibits: bool) -> Option<HostMessage> {
        let app = self.apps.get_mut(app_id)?;
        if app.inhibits_shortcuts == inhibits {
            None
        } else {
            app.inhibits_shortcuts = inhibits;
            reported(
                app,
                HostMessage::AppInhibitsShortcuts {
                    app_id: app_id.to_string(),
                    inhibits,
                },
            )
        }
    }

    /// A popup opened over `parent`, a window or another popup. Returns its
    /// new id and the chrome notification, or `None` if `parent` is unknown.
    pub fn popup_placed(
        &mut self,
        parent: &str,
        position: (f64, f64),
        size: (f64, f64),
        grab: bool,
    ) -> Option<(AppId, HostMessage)> {
        if !self.is_announced(parent) && !self.popups.contains_key(parent) {
            return None;
        }
        self.next_id += 1;
        let popup = Popup {
            app_id: format!("app-{}", self.next_id),
            arrival: self.next_id,
            parent: parent.to_string(),
            position,
            size,
            grab,
            frame: 0,
        };
        let message = placed(&popup);
        let app_id = popup.app_id.clone();
        self.popups.insert(app_id.clone(), popup);
        Some((app_id, message))
    }

    /// A popup the client repositioned. Returns the chrome notification, or
    /// `None` if `app_id` is no popup or is already there.
    pub fn popup_moved(
        &mut self,
        app_id: &str,
        position: (f64, f64),
        size: (f64, f64),
    ) -> Option<HostMessage> {
        let popup = self.popups.get_mut(app_id)?;
        if (popup.position, popup.size) == (position, size) {
            return None;
        }
        popup.position = position;
        popup.size = size;
        Some(placed(popup))
    }

    /// Tear down a client: forget it and remove any portal. Returns the chrome
    /// notifications, or none if the app was already gone or never
    /// announced.
    ///
    /// A closed window's dialogs take its own parent, as xdg-shell says, and
    /// their notifications follow the close.
    pub fn app_closed(&mut self, app_id: &str) -> Vec<HostMessage> {
        let closed = HostMessage::AppClosed {
            app_id: app_id.to_string(),
        };
        if self.popups.remove(app_id).is_some() {
            return vec![closed];
        }
        let Some(app) = self.apps.remove(app_id) else {
            return Vec::new();
        };
        self.scene.window_gone(app_id);
        self.exports.app_closed(app_id);
        let mut adopted: Vec<&mut App> = self
            .apps
            .values_mut()
            .filter(|child| child.transient_for.as_deref() == Some(app_id))
            .collect();
        adopted.sort_by_key(|child| child.arrival);
        let adopted: Vec<HostMessage> = adopted
            .into_iter()
            .filter_map(|child| {
                child.transient_for = app.transient_for.clone();
                reported(child, parentage(child))
            })
            .collect();
        app.mapped
            .map(|_| closed)
            .into_iter()
            .chain(adopted)
            .collect()
    }

    /// Apply a message received from the chrome.
    pub fn handle_chrome_message(&mut self, message: ChromeMessage) -> Result<(), HostError> {
        match message {
            ChromeMessage::Hello { .. } | ChromeMessage::AppHello { .. } => {
                // The connection layer handles the handshake.
            }
            ChromeMessage::SetDevicePixelRatio { .. } => {
                // The compositor intercepts this as the `wl_output` scale. The
                // scene uses logical units, so it is unaffected.
            }
            ChromeMessage::SetDesktopSize { .. } | ChromeMessage::SetAppBounds { .. } => {
                // The compositor intercepts this as `wl_output` state. The
                // chrome sends absolute coordinates, so the scene needs no
                // size.
            }
            ChromeMessage::FocusApp { app_id } => {
                // Any mapped window can take focus. See `Scene::focus_app`. A
                // popup's window takes it for the popup: a press on a menu is
                // a press in its window, and the menu's grab holds.
                let window = self.window_under_popups(&app_id).to_string();
                if !self.apps.contains_key(&window) {
                    return Err(HostError::UnknownApp(app_id));
                }
                self.scene.focus_app(&window);
            }
            ChromeMessage::FocusChrome => {
                self.scene.focus_chrome();
            }
            // A close is the client's to answer. The window leaves the scene
            // when the client destroys it.
            ChromeMessage::CloseApp { .. }
            // The compositor's agent seats hold windows; the scene doesn't
            // change.
            | ChromeMessage::TakeOver { .. }
            | ChromeMessage::GiveBack { .. }
            | ChromeMessage::AnswerAgent { .. }
            | ChromeMessage::AskForWindow { .. }
            | ChromeMessage::Spawn { .. }
            | ChromeMessage::Exec { .. }
            | ChromeMessage::SearchFiles { .. }
            | ChromeMessage::CopyClipboardEntry { .. }
            | ChromeMessage::RemoveClipboardEntry { .. }
            | ChromeMessage::ActivateTrayItem { .. }
            | ChromeMessage::DismissNotifications { .. }
            | ChromeMessage::InvokeNotificationAction { .. }
            | ChromeMessage::ReplyToNotification { .. }
            | ChromeMessage::SetTheme { .. }
            | ChromeMessage::SetConfigOverride { .. }
            | ChromeMessage::ResetConfigOverrides { .. }
            | ChromeMessage::WhichConfigOverrides
            | ChromeMessage::WhichTheme
            | ChromeMessage::WhichMonitors
            | ChromeMessage::WhichDisplays
            | ChromeMessage::WhichWindows
            | ChromeMessage::WhichStatus
            | ChromeMessage::WhichShellCommands
            | ChromeMessage::WhichShellBindings
            | ChromeMessage::WhichGlobalShortcuts
            | ChromeMessage::WhichInputs
            | ChromeMessage::WhichIdleTime
            | ChromeMessage::Watch { .. }
            | ChromeMessage::ActOnWindow { .. }
            | ChromeMessage::ConfigureDisplay { .. }
            | ChromeMessage::SetLogLevels { .. }
            | ChromeMessage::ShootDesk { .. }
            | ChromeMessage::Emulate { .. }
            | ChromeMessage::ThemeCaptured { .. }
            | ChromeMessage::PointerMotion { .. }
            | ChromeMessage::PointerRelative { .. }
            | ChromeMessage::PointerConstrained { .. }
            | ChromeMessage::PointerLeave { .. }
            | ChromeMessage::PointerPinch { .. }
            | ChromeMessage::PointerSwipe { .. }
            | ChromeMessage::PointerHold { .. }
            | ChromeMessage::Touch { .. }
            | ChromeMessage::DragContents { .. }
            | ChromeMessage::Drag { .. }
            | ChromeMessage::PointerButton { .. }
            | ChromeMessage::PointerAxis { .. }
            | ChromeMessage::Key { .. }
            | ChromeMessage::Unlock { .. }
            | ChromeMessage::Lock
            | ChromeMessage::Activity { .. }
            | ChromeMessage::EngineFault { .. }
            | ChromeMessage::DeskPointer { .. }
            | ChromeMessage::DeskCursor { .. }
            | ChromeMessage::AgentInputReached { .. }
            | ChromeMessage::PersonInAgentsWindow { .. }
            | ChromeMessage::TextInput { .. }
            | ChromeMessage::KeyForInputMethod { .. }
            | ChromeMessage::ScreenReaderKey { .. }
            | ChromeMessage::SyncFrames
            | ChromeMessage::SystemRequest { .. }
            | ChromeMessage::AnswerPortalRequest { .. } => {
                // The compositor intercepts these side effects so this type
                // stays pure.
                //
                // `SetTheme` must also reach clients over D-Bus (see
                // `domicile_portal_settings`), so the compositor calls
                // `DesktopState::set_theme` itself and broadcasts the result.
                //
                // `Lock` and `Unlock` belong to the seat. Only the compositor's
                // `lock` module holds lock state.
                //
                // `SyncFrames` is a page's, and the compositor holds it per
                // chrome.
                //
                // `Activity` is the idle clock's, and `DeskPointer` and
                // `DeskCursor` the screen casts'.
            }
        }
        Ok(())
    }

    /// The current keyboard delivery target.
    pub fn keyboard_target(&self) -> KeyboardTarget {
        self.scene.keyboard_target()
    }

    /// Read-only access to the scene (portals + focus).
    pub fn scene(&self) -> &Scene {
        &self.scene
    }

    /// Look up a connected app.
    pub fn app(&self, app_id: &str) -> Option<&App> {
        self.apps.get(app_id)
    }
}

/// The chrome message for a popup, with its own frame once it has synced one.
/// The compositor adds the frames a move goes with.
fn placed(popup: &Popup) -> HostMessage {
    HostMessage::PopupPlaced {
        app_id: popup.app_id.clone(),
        parent: popup.parent.clone(),
        position: wire_size(popup.position),
        size: wire_size(popup.size),
        grab: popup.grab,
        frames: (popup.frame > 0)
            .then(|| AppFrame {
                app_id: popup.app_id.clone(),
                frame: popup.frame,
            })
            .into_iter()
            .collect(),
    }
}

/// Messages announcing a window with its parent, then its size limits,
/// urgency, any shortcuts inhibitor, its anchor and the launch it answered.
/// Those come second because a chrome needs the window first. `already_open`
/// when the chrome hears of it again, as [`Windows::open_apps`] tells it.
fn announced(app: &App, mapped: Mapped, already_open: bool) -> Vec<HostMessage> {
    let appeared = HostMessage::AppAppeared {
        app_id: app.app_id.clone(),
        title: app.title.clone(),
        desktop_id: app.desktop_id.clone(),
        size: wire_size(app.size.expect("a mapped window has a size")),
        dialog: mapped.has_parent || is_fixed(app.min_size, app.max_size),
        client_frame: mapped.client_frame,
        owner: app.owner.clone(),
        toplevel_id: app.toplevel_id.clone(),
        frame: app.frame,
        transient_for: app.transient_for.clone(),
        already_open,
    };
    let min = (app.min_size != NO_LIMIT).then(|| HostMessage::AppMinSize {
        app_id: app.app_id.clone(),
        size: wire_size(app.min_size),
    });
    let max = (app.max_size != NO_LIMIT).then(|| HostMessage::AppMaxSize {
        app_id: app.app_id.clone(),
        size: wire_size(app.max_size),
    });
    let urgent = app.urgent.then(|| urgency(app));
    let inhibits = app
        .inhibits_shortcuts
        .then(|| HostMessage::AppInhibitsShortcuts {
            app_id: app.app_id.clone(),
            inhibits: true,
        });
    let anchor = app.anchor.is_some().then(|| anchoring(app));
    let launched = launching(app);
    std::iter::once(appeared)
        .chain(min)
        .chain(max)
        .chain(urgent)
        .chain(inhibits)
        .chain(anchor)
        .chain(launched)
        .collect()
}

/// The chrome message for the page anchor `app` asked for.
fn anchoring(app: &App) -> HostMessage {
    HostMessage::AppAnchored {
        app_id: app.app_id.clone(),
        anchor: app.anchor.clone(),
    }
}

/// The chrome message for the launch `app` answered, if it answered one.
fn launching(app: &App) -> Option<HostMessage> {
    app.launched_from
        .clone()
        .map(|from| HostMessage::AppLaunchedFrom {
            app_id: app.app_id.clone(),
            from,
        })
}

/// The chrome message for the window `app` is a dialog for.
fn parentage(app: &App) -> HostMessage {
    HostMessage::AppTransientFor {
        app_id: app.app_id.clone(),
        transient_for: app.transient_for.clone(),
    }
}

/// The chrome message for whether `app` wants attention.
fn urgency(app: &App) -> HostMessage {
    HostMessage::AppUrgent {
        app_id: app.app_id.clone(),
        urgent: app.urgent,
    }
}

/// `message` if the chromes have heard of `app`, else `None`: its
/// announcement will carry the change.
fn reported(app: &App, message: HostMessage) -> Option<HostMessage> {
    app.mapped.is_some().then_some(message)
}

/// Whether limits fix a window's size, as sway reads them: a minimum on both
/// axes, and a maximum equal to it on either.
fn is_fixed(min: (f64, f64), max: (f64, f64)) -> bool {
    min.0 > 0.0 && min.1 > 0.0 && (min.0 == max.0 || min.1 == max.1)
}

/// A size as the protocol carries it.
fn wire_size((width, height): (f64, f64)) -> [f64; 2] {
    [width, height]
}

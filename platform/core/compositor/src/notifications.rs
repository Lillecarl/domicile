//! The desktop's `org.freedesktop.Notifications` server.
//!
//! Linux applications send notifications over this D-Bus interface, and so
//! does Chromium for a page's Web Notifications. The shell is a page with no
//! bus access, so this process owns the name and sends the notifications to
//! every chrome as
//! [`HostMessage::Notifications`](domicile_protocol::HostMessage::Notifications).
//! Presses, replies and clears come back as `invoke_notification_action`,
//! `reply_to_notification` and `dismiss_notifications`, and the application
//! gets `ActionInvoked`, `NotificationReplied` and `NotificationClosed`. A
//! press comes with an `xdg-activation` token (`ActivationToken`), which the
//! application raises its window with. A press on a notification whose
//! application has quit starts it instead, from its `desktop-entry` hint, and
//! one whose application runs with no window starts it again as well. See
//! `docs/architecture/NOTIFICATIONS.md`.
//!
//! The notification model is in `domicile_host::notifications`; this module
//! is only the bus. The notification portal (`crate::portals`) adds to the same
//! history through [`NotificationServer::add_from_portal`].
//!
//! `Notify` runs on the bus executor because it must return the id, and it
//! waits only on the store lock and, for a moment, on the picture files it
//! names, which are read on another thread before it takes the lock: the
//! Wayland thread takes that lock too. Dismissals and presses go to a worker
//! thread, which emits the signals.
//!
//! Failure is not fatal, as with [`crate::tray`]: with no session bus, or
//! another daemon holding the name, the desktop has no notifications and logs
//! why once.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use domicile_host::notifications::{
    file_read_in, picture_file, Application, Hints, Image, Notifications, Notified, Notify,
};
use domicile_host::portal_notifications::{
    Action, Button, Invoked, PortalNotification, PortalNotifications, Priority,
};
use domicile_host::tray::TrayIcons;
use domicile_portal::reply::reply;
use domicile_portal::value;
use domicile_portal_notification::History;
use domicile_protocol::Notification;
use domicile_xdg::app_names::{app, application_dirs, App};
use domicile_xdg::mime_apps::launch_command;
use tracing::{debug, warn};
use zbus::object_server::InterfaceRef;
use zbus::object_server::SignalEmitter;
use zbus::Connection;
use zbus::OwnedVariant;

use crate::bus_names::{Closing, Retry};

/// The id of the notification of a mistake in the config.
const CONFIG_MISTAKE: &str = "config-mistake";

/// The name a notification server answers on.
const SERVER_NAME: &str = "org.freedesktop.Notifications";

/// Where it answers.
const SERVER_PATH: &str = "/org/freedesktop/Notifications";

/// The capabilities `GetCapabilities` reports.
///
/// - No `body-markup`: bodies are drawn as plain text, and senders such as
///   Chromium then send no markup.
/// - `inline-reply`: an `inline-reply` action is a reply field.
/// - `persistence`: a notification stays until it is cleared.
/// - `x-kde-origin-name`: Chromium then sends a Web Notification's site as a
///   hint instead of prepending it to the body.
const CAPABILITIES: &[&str] = &[
    "actions",
    "body",
    "icon-static",
    "inline-reply",
    "persistence",
    "x-kde-origin-name",
];

/// The version of the spec this server answers to.
const SPEC_VERSION: &str = "1.2";

/// Why a notification closed, as `NotificationClosed` numbers the reasons.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Reason {
    /// Evicted to make room in the history.
    Expired = 1,
    /// The user cleared it, or took one of its actions.
    Dismissed = 2,
    /// Its application closed it.
    Closed = 3,
}

/// Something the worker has to do.
enum Event {
    /// The user cleared these.
    Dismiss { ids: Vec<u32> },
    /// The user pressed `action` on `id`. `token` lets its application raise
    /// its window; see [`crate::activation`].
    /// `windowed` says whether its application has a window.
    Invoke {
        id: u32,
        action: String,
        token: String,
        windowed: bool,
    },
    /// The user replied `text` to `id`.
    Reply { id: u32, text: String },
    /// A portal notification pushed this one out of the history.
    Expired { id: u32 },
    /// A connection to the session bus closed, though perhaps one already
    /// replaced.
    BusClosed,
}

/// A handle for passing user actions on to the applications, and portal
/// notifications into the history.
///
/// While the server is off the bus, no application hears what the user does,
/// but a press still starts one, as if it had quit.
#[derive(Clone)]
pub struct NotificationServer {
    told: Sender<Event>,
    store: Arc<Store>,
}

impl NotificationServer {
    /// A server with no bus, for unit tests.
    #[cfg(test)]
    pub fn unserved(data_dirs: Vec<PathBuf>) -> Self {
        let (told, _) = channel();
        NotificationServer {
            told,
            store: Arc::new(Store::new(data_dirs, None)),
        }
    }

    /// Look up icons in the icon theme `theme` from now on. Notifications
    /// already held keep their pictures.
    pub fn retheme(&self, theme: Option<String>) {
        self.store.held.lock().unwrap().notifications.retheme(theme);
    }

    /// Call `publish` with the notifications now and whenever they change.
    pub fn listen(&self, publish: impl Fn(Vec<Notification>) + Send + Sync + 'static) {
        let held = self.store.held.lock().unwrap();
        publish(held.notifications.items());
        if self.store.publish.set(Box::new(publish)).is_err() {
            panic!("the notifications have one listener");
        }
    }

    /// The user cleared `ids`.
    pub fn dismiss(&self, ids: Vec<u32>) {
        // Fails only as the desktop exits.
        let _ = self.told.send(Event::Dismiss { ids });
    }

    /// The user looked at a window that process `pid` drew for `app_id`, so
    /// its application's notifications are read. Most applications never
    /// close their own; Slack on Linux does not.
    pub fn seen(&self, pid: Option<u32>, app_id: &str) {
        let ids = self.store.seen_by(pid, app_id);
        if !ids.is_empty() {
            self.dismiss(ids);
        }
    }

    /// The user pressed `action` on `id`. Its application gets `token` to
    /// raise its window with. `windowed` says whether the application has a
    /// window; one with none is started again to show one.
    ///
    /// The press reads the rest of its application's notifications too, as
    /// GNOME's does, so they clear.
    pub fn invoke(&self, id: u32, action: String, token: String, windowed: bool) {
        let others = self.store.alongside(id);
        let _ = self.told.send(Event::Invoke {
            id,
            action,
            token,
            windowed,
        });
        if !others.is_empty() {
            self.dismiss(others);
        }
    }

    /// The process that sent `id`, if it came over the bus.
    pub fn pid(&self, id: u32) -> Option<u32> {
        self.store.held.lock().unwrap().notifications.pid(id)
    }

    /// The desktop id of the application that sent `id`, if it came over the
    /// bus and named its desktop entry.
    pub fn desktop_entry(&self, id: u32) -> Option<String> {
        let held = self.store.held.lock().unwrap();
        held.notifications
            .application(id)
            .map(|application| application.desktop_entry.clone())
    }

    /// The user replied `text` to `id`.
    pub fn reply(&self, id: u32, text: String) {
        let _ = self.told.send(Event::Reply { id, text });
    }

    /// Warn that the desk does not lock: the machine lacks the lock's PAM
    /// service, as in a `nix run` trial, so nothing could unlock it. Urgent, so
    /// the shell keeps it up until it is read.
    pub fn warn_that_the_desk_does_not_lock(&self) {
        self.add_from_portal(
            OWN_APP.into(),
            "does-not-lock".into(),
            PortalNotification {
                title: "This screen won't lock".into(),
                body: "Domicile's password check isn't set up on this computer, so the screen \
                       won't lock, even when the computer sleeps. Install Domicile to turn the \
                       lock on."
                    .into(),
                icon: None,
                priority: Priority::Urgent,
                default_action: None,
                buttons: Vec::new(),
                display_hint: Vec::new(),
            },
        );
    }

    /// Warn that the engine is a checked build, as on `main` between an engine
    /// change and the next official build. Once per desk: a page that says
    /// hello again does not bring back a warning the person read.
    pub fn warn_that_the_engine_is_checked(&self) {
        if self.store.warned_of_a_checked_engine.set(()).is_ok() {
            self.add_from_portal(
                OWN_APP.into(),
                "checked-engine".into(),
                PortalNotification {
                    title: "This is a development build".into(),
                    body: "It runs slower and uses more memory. For everyday use, switch to \
                           stable or a release."
                        .into(),
                    icon: None,
                    priority: Priority::Urgent,
                    default_action: None,
                    buttons: vec![Button {
                        label: "How to switch".into(),
                        action: Action {
                            name: HOW_TO_SWITCH.into(),
                            target: None,
                        },
                    }],
                    display_hint: Vec::new(),
                },
            );
        }
    }

    /// Warn that the engine draws on the CPU although the desktop started on
    /// the GPU: its GPU process gave up, or never could. That is a bug (in Domicile, Chromium or the graphics driver),
    /// so it is loud: urgent, with a button to report it. Windows that were
    /// drawing on the GPU stay blank.
    pub fn warn_that_graphics_failed(&self) {
        self.add_from_portal(
            OWN_APP.into(),
            "graphics-failed".into(),
            PortalNotification {
                title: "Graphics aren't working".into(),
                body: "Domicile is drawing without the graphics card, so it's slower, and some \
                       open windows may stay blank until you restart them. This is a bug; \
                       please report it."
                    .into(),
                icon: None,
                priority: Priority::Urgent,
                default_action: None,
                buttons: vec![Button {
                    label: "Report it".into(),
                    action: Action {
                        name: REPORT_A_BUG.into(),
                        target: None,
                    },
                }],
                display_hint: Vec::new(),
            },
        );
    }

    /// Warn that the compositor has no EGL renderer, so it can show no app's
    /// window: EGL or the graphics driver failed to load. A bug, so it is loud,
    /// as for [`Self::warn_that_graphics_failed`].
    pub fn warn_that_the_renderer_failed(&self) {
        self.add_from_portal(
            OWN_APP.into(),
            "renderer-failed".into(),
            PortalNotification {
                title: "Graphics aren't working".into(),
                body: "Domicile couldn't start its graphics, so app windows can't be shown. \
                       This is a bug; please report it."
                    .into(),
                icon: None,
                priority: Priority::Urgent,
                default_action: None,
                buttons: vec![Button {
                    label: "Report it".into(),
                    action: Action {
                        name: REPORT_A_BUG.into(),
                        target: None,
                    },
                }],
                display_hint: Vec::new(),
            },
        );
    }

    /// Warn that the engine caught itself in a bug, such as a page it took out
    /// of fullscreen that stayed in. A bug, so it is loud, as for
    /// [`Self::warn_that_graphics_failed`]: urgent, with a button to report it.
    /// `what` says what went wrong. A later fault replaces an earlier one.
    pub fn warn_of_an_engine_fault(&self, what: &str) {
        self.add_from_portal(
            OWN_APP.into(),
            "engine-fault".into(),
            PortalNotification {
                title: "Something went wrong".into(),
                body: format!("{what} This is a bug; please report it."),
                icon: None,
                priority: Priority::Urgent,
                default_action: None,
                buttons: vec![Button {
                    label: "Report it".into(),
                    action: Action {
                        name: REPORT_A_BUG.into(),
                        target: None,
                    },
                }],
                display_hint: Vec::new(),
            },
        );
    }

    /// Tell the person a program a key, the launcher or the config named did
    /// not start, and `why`. Not a bug in Domicile, so not urgent and with no
    /// report button. A later failure replaces an earlier one.
    pub fn warn_that_a_program_did_not_start(&self, why: &str) {
        self.add_from_portal(
            OWN_APP.into(),
            "program-did-not-start".into(),
            PortalNotification {
                title: "A program didn't start".into(),
                body: format!("{why}."),
                icon: None,
                priority: Priority::Normal,
                default_action: None,
                buttons: Vec::new(),
                display_hint: Vec::new(),
            },
        );
    }

    /// Tell the person an edit to the config has a mistake, and `why`. Urgent,
    /// as from the launcher at a login: the desktop does not match the config
    /// until it is fixed. A later mistake replaces an earlier one.
    pub fn warn_of_a_config_mistake(&self, why: &str) {
        self.add_from_portal(
            OWN_APP.into(),
            CONFIG_MISTAKE.into(),
            PortalNotification {
                title: "Your config has a mistake".into(),
                body: format!(
                    "{why}\nThe desktop stays on the last settings that worked, until you fix it."
                ),
                icon: None,
                priority: Priority::Urgent,
                default_action: None,
                buttons: Vec::new(),
                display_hint: Vec::new(),
            },
        );
    }

    /// Take back [`Self::warn_of_a_config_mistake`], once the config loads.
    pub fn the_config_mistake_is_fixed(&self) {
        self.remove_from_portal(OWN_APP, CONFIG_MISTAKE);
    }

    /// Warn that the config names a keyboard `layout` that does not exist, so
    /// the desktop types on the one it had. Urgent, so the shell keeps it up
    /// until it is read. A later one replaces an earlier one.
    pub fn warn_of_an_unknown_layout(&self, layout: &str) {
        self.add_from_portal(
            OWN_APP.into(),
            UNKNOWN_LAYOUT.into(),
            PortalNotification {
                title: "No such keyboard layout".into(),
                body: format!(
                    "The desktop can't type on {layout}, so it keeps the layout it has. Change \
                     it in Settings, under Keyboard."
                ),
                icon: None,
                priority: Priority::Urgent,
                default_action: None,
                buttons: Vec::new(),
                display_hint: Vec::new(),
            },
        );
    }

    /// Take down [`Self::warn_of_an_unknown_layout`]'s warning, once the
    /// config's layouts all exist.
    pub fn forget_the_unknown_layout(&self) {
        self.remove_from_portal(OWN_APP, UNKNOWN_LAYOUT);
    }

    /// Call `invoked` with each action the user takes on a portal
    /// notification, and the token its application raises its window with, in
    /// place of what was called before.
    pub fn on_portal_action(
        &self,
        invoked: impl Fn(Invoked<OwnedVariant>, String) + Send + Sync + 'static,
    ) {
        *self.store.portal_actions.lock().unwrap() = Some(Box::new(invoked));
    }
}

/// The Notification portal's notifications join the rest, so the shell's
/// drawer shows them together.
impl History for NotificationServer {
    fn add_from_portal(
        &self,
        app_id: String,
        id: String,
        notification: PortalNotification<OwnedVariant>,
    ) {
        let app = app(&app_id, &self.store.applications);
        let app = App {
            icon: file_read_in(app.icon, &*self.store.read_picture),
            ..app
        };
        let notified = self.store.change(|held| {
            let notified = held.portal.add(
                &mut held.notifications,
                app,
                app_id,
                id,
                notification,
                now(),
            );
            (
                notified,
                notified
                    .evicted
                    .is_some_and(|evicted| held.portal.forget(evicted)),
            )
        });
        if let (
            Notified {
                evicted: Some(id), ..
            },
            false,
        ) = notified
        {
            let _ = self.told.send(Event::Expired { id });
        }
    }

    fn remove_from_portal(&self, app_id: &str, id: &str) {
        self.store
            .change(|held| held.portal.remove(&mut held.notifications, app_id, id));
    }
}

/// Starts a command with an `xdg-activation` token; see
/// [`crate::spawning::spawn_client`].
pub type Launch = Box<dyn Fn(&[String], &str) + Send>;

/// Start the notification server. Icons and applications are looked up under
/// `data_dirs`, icons in the icon theme `theme`. `launch` starts an
/// application that quit before its notification was pressed. A desk
/// `in_a_window` queues behind its host's server; see [`crate::bus_names`].
///
/// Returns once the thread is spawned, like [`crate::tray::serve`].
/// [`NotificationServer::listen`] says where the notifications go.
pub fn serve(
    data_dirs: Vec<PathBuf>,
    theme: Option<String>,
    launch: Launch,
    in_a_window: bool,
) -> NotificationServer {
    let (told, events) = channel();
    let applications = application_dirs(&data_dirs);
    let store = Arc::new(Store::new(data_dirs, theme));
    let serving = Arc::clone(&store);
    let heard = told.clone();
    thread::spawn(move || {
        let starting = Starting {
            applications,
            launch,
            in_a_window,
        };
        let mut retry = Retry::new(
            "this desktop is not the notification server; its applications' notifications will \
             not be shown",
        );
        loop {
            let stopped = answer(&serving, &heard, &events, &starting, &mut retry);
            pass_over(&events, retry.after(stopped), &serving, &starting);
        }
    });
    NotificationServer { told, store }
}

/// Passes a press on a portal notification, and its token, to the portal.
type PortalAction = Box<dyn Fn(Invoked<OwnedVariant>, String) + Send + Sync>;

/// The notifications, and who is told when they change.
struct Store {
    /// Where the applications' desktop entries are.
    applications: Vec<PathBuf>,
    held: Mutex<Held>,
    publish: OnceLock<Box<dyn Fn(Vec<Notification>) + Send + Sync>>,
    portal_actions: Mutex<Option<PortalAction>>,
    /// Set once the checked engine's warning was posted.
    warned_of_a_checked_engine: OnceLock<()>,
    read_picture: ReadPicture,
}

/// Reads a picture file a notification names into a `data:` URL.
type ReadPicture = Arc<dyn Fn(&Path) -> Option<String> + Send + Sync>;

/// How long a notification waits for a picture file. A local one is read in
/// milliseconds; one on a network mount whose server is gone never answers.
const PICTURE_WITHIN: Duration = Duration::from_secs(1);

/// The picture in the file at `path`, or `None` if there is none or it takes
/// longer than [`PICTURE_WITHIN`].
fn picture_file_in_time(path: &Path) -> Option<String> {
    let reading = path.to_path_buf();
    in_time(PICTURE_WITHIN, move || picture_file(&reading)).unwrap_or_else(|| {
        warn!(path = %path.display(), "a notification's picture took too long to read");
        None
    })
}

/// What `read` answers, or `None` if it takes longer than `limit`. It runs on
/// a thread of its own, which a read that never answers keeps.
fn in_time<T: Send + 'static>(
    limit: Duration,
    read: impl FnOnce() -> T + Send + 'static,
) -> Option<T> {
    let (told, heard) = channel();
    thread::spawn(move || told.send(read()));
    heard.recv_timeout(limit).ok()
}

/// The history, and which of it the portal added.
struct Held {
    notifications: Notifications,
    portal: PortalNotifications<OwnedVariant>,
}

/// What a press on a notification did.
enum Pressed {
    /// `ActionInvoked` goes to the bus, and `NotificationClosed` if it closes.
    /// Or, if `application` has quit, it is started.
    Bus {
        closes: bool,
        application: Option<Application>,
    },
    /// `ActionInvoked` goes to the portal.
    Portal(Invoked<OwnedVariant>),
    /// One of Domicile's own notifications runs this command.
    Launches(Vec<String>),
    NotOffered,
}

impl Store {
    fn new(data_dirs: Vec<PathBuf>, theme: Option<String>) -> Self {
        Store {
            applications: application_dirs(&data_dirs),
            held: Mutex::new(Held {
                notifications: Notifications::new(TrayIcons::new(data_dirs, theme), now()),
                portal: PortalNotifications::default(),
            }),
            publish: OnceLock::new(),
            portal_actions: Mutex::default(),
            warned_of_a_checked_engine: OnceLock::new(),
            read_picture: Arc::new(picture_file_in_time),
        }
    }

    /// Apply `change` and publish the result. Publishing under the lock keeps
    /// changes in order.
    fn change<T>(&self, change: impl FnOnce(&mut Held) -> T) -> T {
        let mut held = self.held.lock().unwrap();
        let changed = change(&mut held);
        if let Some(publish) = self.publish.get() {
            publish(held.notifications.items());
        }
        changed
    }

    /// Add `sent`, received over the bus at `now`. Only an evicted
    /// notification that the bus sent too is answered as evicted.
    ///
    /// A `replaces_id` the portal's notification has counts as unknown, so it
    /// gets a new id: a sender may hold one from before the compositor
    /// restarted, and ids start over.
    async fn notify(&self, sent: Notify, now: u64) -> Notified {
        let mut sent = if sent.names_a_file() {
            let (replier, reply) = reply();
            let read = Arc::clone(&self.read_picture);
            // Off the bus's executor, which has every other call to answer.
            thread::spawn(move || replier.send(sent.with_files_read(&*read)));
            reply.await.expect("the thread answers")
        } else {
            sent
        };
        self.change(|held| {
            if held.portal.owns(sent.replaces_id) {
                sent.replaces_id = 0;
            }
            let notified = held.notifications.notify(sent, now);
            Notified {
                evicted: notified
                    .evicted
                    .filter(|evicted| !held.portal.forget(*evicted)),
                ..notified
            }
        })
    }

    /// An application on the bus closed `id`. Returns whether it was held and
    /// came over the bus.
    fn close(&self, id: u32) -> bool {
        self.change(|held| !held.portal.owns(id) && held.notifications.close(id))
    }

    /// Clear `ids`. Returns the held ones the bus sent, in the order given.
    fn dismiss(&self, ids: &[u32]) -> Vec<u32> {
        self.change(|held| {
            let dismissed = held.notifications.dismiss(ids);
            dismissed
                .into_iter()
                .filter(|id| !held.portal.forget(*id))
                .collect()
        })
    }

    /// The notifications of the window that process `pid` drew for `app_id`:
    /// those `pid` sent over the bus and those the portal holds for `app_id`.
    fn seen_by(&self, pid: Option<u32>, app_id: &str) -> Vec<u32> {
        let held = self.held.lock().unwrap();
        pid.map(|pid| held.notifications.sent_by(pid))
            .unwrap_or_default()
            .into_iter()
            .chain(held.portal.of(app_id))
            .collect()
    }

    /// Clear every notification process `pid` sent over the bus. Returns the
    /// ones cleared.
    fn read_from(&self, pid: u32) -> Vec<u32> {
        let sent = self.held.lock().unwrap().notifications.sent_by(pid);
        self.dismiss(&sent)
    }

    /// The other notifications from `id`'s application.
    fn alongside(&self, id: u32) -> Vec<u32> {
        let held = self.held.lock().unwrap();
        if held.portal.owns(id) {
            held.portal.alongside(id)
        } else {
            held.notifications.alongside(id)
        }
    }

    /// Reply to `id`. Returns whether it closes, or `None` if it has no
    /// reply field. Portal notifications never have one.
    fn reply(&self, id: u32) -> Option<bool> {
        self.change(|held| held.notifications.reply(id))
    }

    /// Press `action` on `id`.
    fn press(&self, id: u32, action: &str) -> Pressed {
        let pressed = self.change(|held| {
            if held.portal.owns(id) {
                held.portal
                    .invoke(&mut held.notifications, id, action)
                    .map_or(Pressed::NotOffered, Pressed::Portal)
            } else {
                let application = held.notifications.application(id).cloned();
                held.notifications
                    .invoke(id, action)
                    .map_or(Pressed::NotOffered, |closes| Pressed::Bus {
                        closes,
                        application,
                    })
            }
        });
        match pressed {
            Pressed::Portal(invoked) if invoked.app_id == OWN_APP => {
                own_command(&invoked.action).map_or(Pressed::NotOffered, Pressed::Launches)
            }
            pressed => pressed,
        }
    }
}

/// Handle user events for as long as `wait`, with no bus to tell the
/// applications on.
fn pass_over(events: &Receiver<Event>, wait: Duration, store: &Store, starting: &Starting) {
    let until = Instant::now() + wait;
    while let Ok(event) = events.recv_timeout(until.saturating_duration_since(Instant::now())) {
        match event {
            Event::Dismiss { ids } => {
                store.dismiss(&ids);
            }
            Event::Invoke {
                id, action, token, ..
            } => match store.press(id, &action) {
                Pressed::Launches(command) => (starting.launch)(&command, &token),
                Pressed::Bus {
                    application: Some(application),
                    ..
                } => starting.start(&application.desktop_entry, &token),
                Pressed::Bus {
                    application: None, ..
                }
                | Pressed::Portal(_) => {
                    warn!(%id, "a notification was pressed with no session bus to tell its \
                                application on")
                }
                Pressed::NotOffered => {
                    debug!(%id, %action, "an action on a notification that does not offer it")
                }
            },
            Event::Reply { id, .. } => {
                warn!(%id, "a reply was lost, with no session bus to send it on")
            }
            Event::Expired { .. } | Event::BusClosed => {}
        }
    }
}

/// Serve the name and handle user events in order. Returns once the bus
/// closes, or on failure.
fn answer(
    store: &Arc<Store>,
    told: &Sender<Event>,
    events: &Receiver<Event>,
    starting: &Starting,
    retry: &mut Retry,
) -> zbus::Result<()> {
    let connection = zbus::block_on(Connection::session())?;
    let _closing = Closing::after(&connection);
    zbus::block_on(connection.object_server().at(
        SERVER_PATH,
        Server {
            store: Arc::clone(store),
        },
    ))?;
    zbus::block_on(connection.object_server().at(
        SERVER_PATH,
        Reading {
            store: Arc::clone(store),
        },
    ))?;
    crate::bus_names::take(&connection, SERVER_NAME, starting.in_a_window)?;
    retry.joined();
    debug!("this desktop is the notification server");

    let server = zbus::block_on(
        connection
            .object_server()
            .interface::<_, Server>(SERVER_PATH),
    )?;
    let closing = told.clone();
    crate::bus_names::when_closed(&connection, move || {
        let _ = closing.send(Event::BusClosed);
    });
    for event in events {
        match event {
            Event::BusClosed if connection.is_closed() => break,
            // An earlier connection.
            Event::BusClosed => {}
            Event::Dismiss { ids } => {
                for id in store.dismiss(&ids) {
                    closed(&server, id, Reason::Dismissed);
                }
            }
            Event::Invoke {
                id,
                action,
                token,
                windowed,
            } => match store.press(id, &action) {
                Pressed::Bus {
                    closes,
                    application,
                } => match reach(application.as_ref(), windowed, &action, |name| {
                    owned(&connection, name)
                }) {
                    Reached::Heard => pressed_on_the_bus(&server, id, &action, &token, closes),
                    Reached::Started(desktop_entry) => starting.start(desktop_entry, &token),
                    Reached::HeardAndStarted(desktop_entry) => {
                        pressed_on_the_bus(&server, id, &action, &token, closes);
                        starting.start(desktop_entry, &token);
                    }
                },
                Pressed::Portal(pressed) => match &*store.portal_actions.lock().unwrap() {
                    Some(portal) => portal(pressed, token),
                    None => warn!(%id, "a portal notification's action has no portal to go to"),
                },
                Pressed::Launches(command) => (starting.launch)(&command, &token),
                Pressed::NotOffered => {
                    debug!(%id, %action, "an action on a notification that does not offer it")
                }
            },
            Event::Reply { id, text } => match store.reply(id) {
                Some(closes) => {
                    replied(&server, id, &text);
                    if closes {
                        closed(&server, id, Reason::Dismissed);
                    }
                }
                None => debug!(%id, "a reply to a notification with no reply field"),
            },
            Event::Expired { id } => closed(&server, id, Reason::Expired),
        }
    }
    Ok(())
}

/// Starting applications that quit before their notification was pressed.
struct Starting {
    /// Where their desktop entries are.
    applications: Vec<PathBuf>,
    launch: Launch,
    in_a_window: bool,
}

impl Starting {
    /// Start the application `desktop_entry` names, handing it `token`.
    fn start(&self, desktop_entry: &str, token: &str) {
        let terminal = domicile_xdg::desk_terminal::current();
        match launch_command(desktop_entry, &self.applications, terminal.as_deref()) {
            Some(command) => (self.launch)(&command, token),
            None => warn!(
                %desktop_entry,
                "a notification's application quit, and has no desktop entry to start it with"
            ),
        }
    }
}

/// The app id Domicile's own notifications go by. Their actions run here,
/// not through the portal.
const OWN_APP: &str = "domicile";

/// The id of the warning that a keyboard layout does not exist.
const UNKNOWN_LAYOUT: &str = "unknown-layout";

/// The checked engine's warning's button.
const HOW_TO_SWITCH: &str = "how-to-switch";

/// The failed graphics warning's button.
const REPORT_A_BUG: &str = "report-a-bug";

/// What pressing `action` on one of Domicile's own notifications runs.
/// Domicile offers only the actions listed here. Any other came from an
/// application the portal takes for Domicile, and runs nothing.
fn own_command(action: &str) -> Option<Vec<String>> {
    let opens = match action {
        HOW_TO_SWITCH => "https://domicile-desktop.com/docs/install",
        REPORT_A_BUG => "https://github.com/cprussin/domicile/issues",
        other => {
            warn!(action = %other, "a notification sent as Domicile's has an action it doesn't know");
            return None;
        }
    };
    Some(["domicile", "open", opens].map(String::from).to_vec())
}

/// How a press on a bus notification reaches its application.
#[derive(Debug, PartialEq, Eq)]
enum Reached<'a> {
    /// It hears the press and raises its own window.
    Heard,
    /// It has quit, so the desktop entry starts it.
    Started(&'a str),
    /// It hears the press but has no window to raise, as Slack closed to its
    /// tray. Starting the desktop entry again shows one, as the launcher
    /// would.
    HeardAndStarted(&'a str),
}

/// The action the spec names for a press on the notification itself.
const DEFAULT_ACTION: &str = "default";

/// How a press of `action` on a notification from `application` reaches it.
/// `windowed` says whether it has a window, `owned` whether a bus name is on
/// the bus. One that names no desktop entry can only hear it. Only the
/// default action asks for a window: a button such as a stopwatch's Pause
/// goes to the bus alone, because starting the desktop entry brings the
/// application to the front, and a windowless sender (Waydroid's session)
/// then shows its app over whatever the user was doing.
fn reach<'a>(
    application: Option<&'a Application>,
    windowed: bool,
    action: &str,
    owned: impl Fn(&str) -> bool,
) -> Reached<'a> {
    match application {
        None => Reached::Heard,
        Some(application) => match (owned(&application.bus_name), windowed) {
            (false, _) => Reached::Started(&application.desktop_entry),
            (true, false) if action == DEFAULT_ACTION => {
                Reached::HeardAndStarted(&application.desktop_entry)
            }
            (true, _) => Reached::Heard,
        },
    }
}

/// Whether `name` is on the bus. A failed question counts as on: the press
/// then goes to the bus as it did before applications were started.
fn owned(connection: &Connection, name: &str) -> bool {
    let asked = zbus::block_on(zbus::fdo::DBusProxy::new(connection)).and_then(|bus| {
        let name = zbus::names::BusName::try_from(name)?;
        zbus::block_on(bus.name_has_owner(name)).map_err(zbus::Error::from)
    });
    asked.unwrap_or_else(|why| {
        warn!(%why, %name, "could not ask whether a notification's application is running");
        true
    })
}

/// The process `sender` belongs to, as the bus knows it. `None` if the bus
/// will not say, which is logged: a press then cannot let that process raise
/// its window with a token of its own (see [`crate::activation::invites`]).
async fn pid(connection: &zbus::Connection, sender: &zbus::names::UniqueName<'_>) -> Option<u32> {
    let asked = match zbus::fdo::DBusProxy::new(connection).await {
        Ok(bus) => {
            bus.get_connection_unix_process_id(sender.clone().into())
                .await
        }
        Err(why) => Err(why.into()),
    };
    asked
        .inspect_err(|why| warn!(%why, %sender, "a notification's process could not be asked"))
        .ok()
}

/// Emit `NotificationClosed`. A failure is logged and ignored, as in
/// `crate::tray::listed`.
fn closed(server: &InterfaceRef<Server>, id: u32, reason: Reason) {
    let said = zbus::block_on(Server::notification_closed(
        server.signal_emitter(),
        id,
        reason as u32,
    ));
    if let Err(why) = said {
        tracing::error!(%why, %id, "a notification's closing could not be said");
    }
}

/// Tell `id`'s application the user pressed `action`: `ActivationToken`
/// first, as the spec orders it, then `ActionInvoked`, and
/// `NotificationClosed` if it `closes`.
fn pressed_on_the_bus(
    server: &InterfaceRef<Server>,
    id: u32,
    action: &str,
    token: &str,
    closes: bool,
) {
    let said = zbus::block_on(Server::activation_token(server.signal_emitter(), id, token));
    if let Err(why) = said {
        tracing::error!(%why, %id, "a notification's activation token could not be said");
    }
    invoked(server, id, action);
    if closes {
        closed(server, id, Reason::Dismissed);
    }
}

/// Emit `ActionInvoked`.
fn invoked(server: &InterfaceRef<Server>, id: u32, action: &str) {
    let said = zbus::block_on(Server::action_invoked(server.signal_emitter(), id, action));
    if let Err(why) = said {
        tracing::error!(%why, %id, "a notification's action could not be said");
    }
}

/// Emit `NotificationReplied`.
fn replied(server: &InterfaceRef<Server>, id: u32, text: &str) {
    let said = zbus::block_on(Server::notification_replied(
        server.signal_emitter(),
        id,
        text,
    ));
    if let Err(why) = said {
        tracing::error!(%why, %id, "a reply to a notification could not be said");
    }
}

/// Milliseconds since the epoch, which shells use for relative times.
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("the clock is after 1970")
        .as_millis() as u64
}

/// Parse a `Notify`'s hints. A missing or mistyped hint reads as absent;
/// hints the shell does not use are dropped.
fn hints(mut sent: HashMap<String, OwnedVariant>) -> Hints {
    let mut first = |names: &[&str]| names.iter().find_map(|name| sent.remove(*name));
    let urgency = first(&["urgency"]).and_then(|value| u8::try_from(value).ok());
    // `image-data` since 1.2, `image_data` in 1.1, `icon_data` before that.
    let image_data = first(&["image-data", "image_data", "icon_data"])
        .and_then(value::read::<(i32, i32, i32, bool, i32, i32, Vec<u8>)>)
        .map(
            |(width, height, rowstride, has_alpha, bits_per_sample, channels, data)| Image {
                width,
                height,
                rowstride,
                has_alpha,
                bits_per_sample,
                channels,
                data,
            },
        );
    let image_path =
        first(&["image-path", "image_path"]).and_then(|value| String::try_from(value).ok());
    let resident = first(&["resident"])
        .and_then(|value| bool::try_from(value).ok())
        .unwrap_or(false);
    let origin_name = first(&["x-kde-origin-name"]).and_then(|value| String::try_from(value).ok());
    let desktop_entry = first(&["desktop-entry"]).and_then(|value| String::try_from(value).ok());
    let browser_window =
        first(&["x-domicile-browser-window"]).and_then(|value| String::try_from(value).ok());
    Hints {
        urgency,
        image_data,
        image_path,
        resident,
        origin_name,
        desktop_entry,
        browser_window,
    }
}

/// `app_icon`, else the icon of the sender's desktop entry: the one the
/// `desktop-entry` hint names, else the one `app_name` names. Many
/// applications send no icon and leave the server to find theirs.
fn icon_of(app_icon: String, hints: &Hints, app_name: &str, applications: &[PathBuf]) -> String {
    let entry = hints
        .desktop_entry
        .as_deref()
        .filter(|entry| !entry.is_empty())
        .unwrap_or(app_name);
    if app_icon.is_empty() && !entry.is_empty() {
        app(entry, applications).icon
    } else {
        app_icon
    }
}

/// The object at `/org/freedesktop/Notifications`.
struct Server {
    store: Arc<Store>,
}

#[zbus::interface(name = "org.freedesktop.Notifications")]
impl Server {
    fn get_capabilities(&self) -> Vec<String> {
        CAPABILITIES
            .iter()
            .map(|capability| capability.to_string())
            .collect()
    }

    /// Store and publish a notification and return its id. A notification
    /// evicted to make room is reported as expired.
    #[allow(clippy::too_many_arguments)] // The spec's own signature.
    async fn notify(
        &self,
        #[zbus(signal_emitter)] emitter: SignalEmitter<'_>,
        #[zbus(header)] header: zbus::message::Header<'_>,
        #[zbus(connection)] connection: &zbus::Connection,
        app_name: String,
        replaces_id: u32,
        app_icon: String,
        summary: String,
        body: String,
        actions: Vec<String>,
        hints: HashMap<String, OwnedVariant>,
        expire_timeout: i32,
    ) -> u32 {
        let hints = self::hints(hints);
        let app_icon = icon_of(app_icon, &hints, &app_name, &self.store.applications);
        let sent = Notify {
            app_name,
            replaces_id,
            app_icon,
            summary,
            body,
            actions,
            hints,
            expire_timeout,
            icon: None,
            sender: header.sender().map(|sender| sender.to_string()),
            pid: match header.sender() {
                Some(sender) => pid(connection, sender).await,
                None => None,
            },
        };
        let notified = self.store.notify(sent, now()).await;
        if let Some(evicted) = notified.evicted {
            if let Err(why) =
                Self::notification_closed(&emitter, evicted, Reason::Expired as u32).await
            {
                tracing::error!(%why, "a notification's closing could not be said");
            }
        }
        notified.id
    }

    /// The application closing its notification. Closing one already gone
    /// emits nothing.
    async fn close_notification(
        &self,
        #[zbus(signal_emitter)] emitter: SignalEmitter<'_>,
        id: u32,
    ) {
        if self.store.close(id) {
            if let Err(why) = Self::notification_closed(&emitter, id, Reason::Closed as u32).await {
                tracing::error!(%why, "a notification's closing could not be said");
            }
        }
    }

    /// Name, vendor, version and the spec's version.
    fn get_server_information(&self) -> (String, String, String, String) {
        (
            "Domicile".to_string(),
            "Domicile".to_string(),
            env!("CARGO_PKG_VERSION").to_string(),
            SPEC_VERSION.to_string(),
        )
    }

    #[zbus(signal)]
    async fn notification_closed(
        emitter: &SignalEmitter<'_>,
        id: u32,
        reason: u32,
    ) -> zbus::Result<()>;

    #[zbus(signal)]
    async fn action_invoked(
        emitter: &SignalEmitter<'_>,
        id: u32,
        action_key: &str,
    ) -> zbus::Result<()>;

    #[zbus(signal)]
    async fn activation_token(
        emitter: &SignalEmitter<'_>,
        id: u32,
        activation_token: &str,
    ) -> zbus::Result<()>;

    #[zbus(signal)]
    async fn notification_replied(
        emitter: &SignalEmitter<'_>,
        id: u32,
        text: &str,
    ) -> zbus::Result<()>;
}

/// `com.domicile_desktop.Notifications`, beside the spec's interface at
/// [`SERVER_PATH`]: an application whose windows the compositor can't
/// see says the user looked at one, so its notifications are read, as the
/// compositor reads a Wayland client's when its window takes the keyboard.
/// An Electron app on the engine draws no Wayland window, and Claude Desktop
/// sends its notifications from a module of its own rather than through
/// Electron's `Notification`, so only its process tells them apart.
struct Reading {
    store: Arc<Store>,
}

#[zbus::interface(name = "com.domicile_desktop.Notifications")]
impl Reading {
    /// Clear every notification the caller's process sent, each closed as
    /// the user's clearing would. A process reads only its own.
    async fn seen(
        &self,
        #[zbus(signal_emitter)] emitter: SignalEmitter<'_>,
        #[zbus(header)] header: zbus::message::Header<'_>,
        #[zbus(connection)] connection: &zbus::Connection,
    ) -> zbus::fdo::Result<()> {
        let sender = header
            .sender()
            .ok_or_else(|| zbus::fdo::Error::Failed("a call with no sender".into()))?;
        let pid = pid(connection, sender).await.ok_or_else(|| {
            zbus::fdo::Error::Failed("the bus would not say which process called".into())
        })?;
        for id in self.store.read_from(pid) {
            if let Err(why) =
                Server::notification_closed(&emitter, id, Reason::Dismissed as u32).await
            {
                tracing::error!(%why, "a notification's closing could not be said");
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use domicile_host::portal_notifications::{Action, Priority};
    use domicile_portal::testing as socket_pair;
    use domicile_protocol::Urgency;
    use zbus::export::ordered_stream::OrderedStreamExt;
    use zbus::Variant;

    #[test]
    fn a_press_starts_an_application_that_has_quit() {
        let chat = Application {
            bus_name: ":1.42".into(),
            desktop_entry: "org.example.Chat".into(),
        };
        assert_eq!(
            reach(Some(&chat), false, DEFAULT_ACTION, |_| false),
            Reached::Started("org.example.Chat")
        );
        // Still running: it hears the press and raises its own window.
        assert_eq!(
            reach(Some(&chat), true, DEFAULT_ACTION, |name| name == ":1.42"),
            Reached::Heard
        );
        // Nothing to start.
        assert_eq!(
            reach(None, false, DEFAULT_ACTION, |_| false),
            Reached::Heard
        );
    }

    #[test]
    fn with_no_bus_a_press_still_opens_domiciles_own_pages_and_a_notification_clears() {
        let (server, published) = unserved();
        server.warn_that_the_engine_is_checked();
        server.warn_that_graphics_failed();
        let held = published.try_iter().last().expect("both are listed");
        let id = |title: &str| {
            held.iter()
                .find(|notification| notification.summary == title)
                .expect("it is listed")
                .id
        };
        let (told, events) = channel();
        let (launched, launches) = channel();
        let starting = Starting {
            applications: Vec::new(),
            launch: Box::new(move |command, token| {
                launched
                    .send((command.to_vec(), token.to_string()))
                    .expect("the test is listening");
            }),
            in_a_window: false,
        };
        told.send(Event::Invoke {
            id: id("Graphics aren't working"),
            action: "0".into(),
            token: "t0k".into(),
            windowed: false,
        })
        .expect("sent");
        told.send(Event::Dismiss {
            ids: vec![id("This is a development build")],
        })
        .expect("sent");
        drop(told);

        pass_over(&events, Duration::from_secs(60), &server.store, &starting);

        let (command, token) = launches.try_recv().expect("the page is opened");
        assert_eq!(Some(command), own_command(REPORT_A_BUG));
        assert_eq!(token, "t0k");
        assert!(published
            .try_iter()
            .last()
            .expect("the change is published")
            .iter()
            .all(|notification| notification.summary != "This is a development build"));
    }

    #[test]
    fn a_press_starts_a_running_application_with_no_window_again() {
        // Slack closed to its tray hears the press but shows no window.
        // Starting it again does, as launching it from the launcher would.
        let chat = Application {
            bus_name: ":1.42".into(),
            desktop_entry: "org.example.Chat".into(),
        };
        assert_eq!(
            reach(Some(&chat), false, DEFAULT_ACTION, |name| name == ":1.42"),
            Reached::HeardAndStarted("org.example.Chat")
        );
    }

    #[test]
    fn a_button_on_a_running_application_with_no_window_goes_to_the_bus_alone() {
        // Waydroid's session sends Android's notifications and has no window.
        // Starting its desktop entry for a stopwatch's Pause brought the clock
        // app to the front, and Android then withdrew the stopwatch card.
        let clock = Application {
            bus_name: ":1.42".into(),
            desktop_entry: "waydroid.com.android.deskclock".into(),
        };
        assert_eq!(
            reach(Some(&clock), false, "4", |name| name == ":1.42"),
            Reached::Heard
        );
    }

    #[test]
    fn a_button_on_an_application_that_quit_still_starts_it() {
        let clock = Application {
            bus_name: ":1.42".into(),
            desktop_entry: "waydroid.com.android.deskclock".into(),
        };
        assert_eq!(
            reach(Some(&clock), false, "4", |_| false),
            Reached::Started("waydroid.com.android.deskclock")
        );
    }

    #[test]
    fn a_press_hands_the_application_a_token_before_the_action() {
        // The spec's order: the application raises its window with the token
        // when it hears the action.
        let (server, client) = socket_pair::connected(|builder| {
            builder.serve_at(
                SERVER_PATH,
                Server {
                    store: Arc::new(Store::new(Vec::new(), None)),
                },
            )
        });
        let iface = zbus::block_on(server.object_server().interface::<_, Server>(SERVER_PATH))
            .expect("served");
        let mut messages = zbus::MessageStream::from(&client);

        pressed_on_the_bus(&iface, 7, "default", "t0k", false);

        let signals: Vec<String> = std::iter::from_fn(|| zbus::block_on(messages.next()))
            .map(|message| message.expect("a message"))
            .filter(|message| message.message_type() == zbus::message::Type::Signal)
            .take(2)
            .map(|message| {
                let member = message.header().member().expect("a member").to_string();
                match member.as_str() {
                    "ActivationToken" => {
                        let (id, token): (u32, String) =
                            message.body().deserialize().expect("its arguments");
                        format!("{member} {id} {token}")
                    }
                    _ => {
                        let (id, action): (u32, String) =
                            message.body().deserialize().expect("its arguments");
                        format!("{member} {id} {action}")
                    }
                }
            })
            .collect();
        assert_eq!(
            signals,
            ["ActivationToken 7 t0k", "ActionInvoked 7 default"]
        );
    }

    /// A server with no bus, and what it publishes.
    fn unserved() -> (NotificationServer, Receiver<Vec<Notification>>) {
        let server = NotificationServer::unserved(Vec::new());
        let (publish, published) = channel();
        server.listen(move |items| {
            let _ = publish.send(items);
        });
        (server, published)
    }

    fn from_the_portal(title: &str) -> PortalNotification<OwnedVariant> {
        PortalNotification {
            title: title.into(),
            body: String::new(),
            icon: None,
            priority: Priority::Normal,
            default_action: Some(Action {
                name: "app.open".into(),
                target: Some(OwnedVariant::from(7u32)),
            }),
            buttons: Vec::new(),
            display_hint: Vec::new(),
        }
    }

    fn bus_notify(summary: &str) -> Notify {
        Notify {
            app_name: "Firefox".into(),
            summary: summary.into(),
            actions: vec!["default".into(), String::new()],
            expire_timeout: -1,
            ..Notify::default()
        }
    }

    #[test]
    fn a_new_icon_theme_draws_the_next_notification() {
        let dir = tempfile::tempdir().unwrap();
        let papirus = dir.path().join("icons/Papirus");
        std::fs::create_dir_all(papirus.join("48x48/apps")).unwrap();
        std::fs::write(
            papirus.join("index.theme"),
            "[Icon Theme]\nDirectories=48x48/apps\n[48x48/apps]\nSize=48\nContext=Applications\n",
        )
        .unwrap();
        std::fs::write(papirus.join("48x48/apps/thunderbird.svg"), "<svg/>").unwrap();
        let server = NotificationServer::unserved(vec![dir.path().to_path_buf()]);

        server.retheme(Some("Papirus".into()));
        let id = server.store.change(|held| {
            held.notifications
                .notify(
                    Notify {
                        app_icon: "thunderbird".into(),
                        ..bus_notify("Mail")
                    },
                    0,
                )
                .id
        });

        let icon = server.store.change(|held| {
            held.notifications
                .items()
                .into_iter()
                .find(|shown| shown.id == id)
                .and_then(|shown| shown.icon)
        });
        assert_eq!(icon, Some("data:image/svg+xml;base64,PHN2Zy8+".into()));
    }

    /// A trial run with no PAM service hears that its screen won't lock. See
    /// `docs/LOCK.md`.
    #[test]
    fn a_desk_that_does_not_lock_says_so_from_the_start() {
        let server = NotificationServer::unserved(Vec::new());

        server.warn_that_the_desk_does_not_lock();

        let shown = server.store.change(|held| {
            held.notifications
                .items()
                .into_iter()
                .map(|shown| (shown.app_name, shown.summary, shown.urgency))
                .collect::<Vec<_>>()
        });
        assert_eq!(
            shown,
            [(
                "Domicile".to_string(),
                "This screen won't lock".to_string(),
                Urgency::Critical
            )],
            "from Domicile, and kept until read"
        );
    }

    /// A checked engine says it is one, from Domicile, and keeps it up until
    /// read. A page that says hello again does not bring a read warning back.
    #[test]
    fn a_checked_engine_warns_once() {
        let server = NotificationServer::unserved(Vec::new());
        let shown = |server: &NotificationServer| {
            server.store.change(|held| {
                held.notifications
                    .items()
                    .into_iter()
                    .map(|shown| (shown.app_name, shown.summary, shown.urgency))
                    .collect::<Vec<_>>()
            })
        };

        server.warn_that_the_engine_is_checked();
        assert_eq!(
            shown(&server),
            [(
                "Domicile".to_string(),
                "This is a development build".to_string(),
                Urgency::Critical
            )],
            "from Domicile, and kept until read"
        );

        server.remove_from_portal("domicile", "checked-engine");
        server.warn_that_the_engine_is_checked();
        assert_eq!(shown(&server), [], "a read warning stays read");
    }

    /// "How to switch" opens the install docs in the desk's browser, rather
    /// than going to a portal no application listens on.
    #[test]
    fn how_to_switch_opens_the_install_docs() {
        let server = NotificationServer::unserved(Vec::new());
        server.warn_that_the_engine_is_checked();
        let (id, buttons) = server.store.change(|held| {
            let shown = held.notifications.items().remove(0);
            (shown.id, shown.actions)
        });
        assert_eq!(
            buttons
                .iter()
                .map(|action| (action.key.as_str(), action.label.as_str()))
                .collect::<Vec<_>>(),
            [("0", "How to switch")]
        );

        match server.store.press(id, "0") {
            Pressed::Launches(command) => assert_eq!(
                command,
                [
                    "domicile",
                    "open",
                    "https://domicile-desktop.com/docs/install"
                ]
            ),
            _ => panic!("Domicile's own button went elsewhere"),
        }
    }

    /// No EGL renderer is a bug too, and it says app windows cannot show.
    #[test]
    fn a_failed_renderer_warns_and_offers_a_report() {
        let server = NotificationServer::unserved(Vec::new());
        server.warn_that_the_renderer_failed();
        let shown = server
            .store
            .change(|held| held.notifications.items().remove(0));
        assert_eq!(
            (
                shown.app_name.as_str(),
                shown.summary.as_str(),
                shown.urgency
            ),
            ("Domicile", "Graphics aren't working", Urgency::Critical),
            "from Domicile, and kept until read"
        );
        assert!(
            shown.body.contains("app windows can't be shown"),
            "the body says what is broken: {}",
            shown.body
        );
        assert_eq!(
            shown
                .actions
                .iter()
                .map(|action| (action.key.as_str(), action.label.as_str()))
                .collect::<Vec<_>>(),
            [("0", "Report it")]
        );
    }

    /// Falling back to software is a bug, so it says so, from Domicile, kept
    /// until read, and "Report it" opens the issue tracker.
    #[test]
    fn failed_graphics_warn_and_offer_a_report() {
        let server = NotificationServer::unserved(Vec::new());
        server.warn_that_graphics_failed();
        let shown = server
            .store
            .change(|held| held.notifications.items().remove(0));
        assert_eq!(
            (
                shown.app_name.as_str(),
                shown.summary.as_str(),
                shown.urgency
            ),
            ("Domicile", "Graphics aren't working", Urgency::Critical),
            "from Domicile, and kept until read"
        );
        assert_eq!(
            shown
                .actions
                .iter()
                .map(|action| (action.key.as_str(), action.label.as_str()))
                .collect::<Vec<_>>(),
            [("0", "Report it")]
        );
        match server.store.press(shown.id, "0") {
            Pressed::Launches(command) => assert_eq!(
                command,
                [
                    "domicile",
                    "open",
                    "https://github.com/cprussin/domicile/issues"
                ]
            ),
            _ => panic!("Domicile's own button went elsewhere"),
        }
    }

    /// An engine fault is a bug, so it says what went wrong, from Domicile,
    /// kept until read, and "Report it" opens the issue tracker.
    #[test]
    fn an_engine_fault_warns_and_offers_a_report() {
        let server = NotificationServer::unserved(Vec::new());
        server.warn_of_an_engine_fault("A page stayed in fullscreen.");
        let shown = server
            .store
            .change(|held| held.notifications.items().remove(0));
        assert_eq!(
            (
                shown.app_name.as_str(),
                shown.summary.as_str(),
                shown.body.as_str(),
                shown.urgency
            ),
            (
                "Domicile",
                "Something went wrong",
                "A page stayed in fullscreen. This is a bug; please report it.",
                Urgency::Critical
            ),
            "from Domicile, saying what, and kept until read"
        );
        match server.store.press(shown.id, "0") {
            Pressed::Launches(command) => assert_eq!(
                command,
                [
                    "domicile",
                    "open",
                    "https://github.com/cprussin/domicile/issues"
                ]
            ),
            _ => panic!("Domicile's own button went elsewhere"),
        }
    }

    #[test]
    fn a_portal_notification_is_named_by_its_applications_entry() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("applications")).unwrap();
        std::fs::write(
            dir.path().join("applications/chromium-browser.desktop"),
            "[Desktop Entry]\nType=Application\nName=Chromium\nExec=chromium\n",
        )
        .unwrap();
        let server = NotificationServer::unserved(vec![dir.path().to_path_buf()]);

        server.add_from_portal(
            "com.chromium.Chromium".into(),
            "update".into(),
            from_the_portal("Update"),
        );

        let names = server.store.change(|held| {
            held.notifications
                .items()
                .into_iter()
                .map(|shown| shown.app_name)
                .collect::<Vec<_>>()
        });
        assert_eq!(names, ["Chromium"]);
    }

    #[test]
    fn a_notification_without_an_icon_is_drawn_with_its_entrys() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("applications")).unwrap();
        std::fs::write(
            dir.path().join("applications/com.slack.Slack.desktop"),
            "[Desktop Entry]\nType=Application\nName=Slack\nExec=slack\nIcon=slack-tray\n",
        )
        .unwrap();
        let applications = application_dirs(&[dir.path().to_path_buf()]);
        let hinted = Hints {
            desktop_entry: Some("com.slack.Slack".into()),
            ..Hints::default()
        };

        assert_eq!(
            icon_of(String::new(), &hinted, "", &applications),
            "slack-tray"
        );
        assert_eq!(
            icon_of(String::new(), &Hints::default(), "Slack", &applications),
            "slack-tray"
        );
        assert_eq!(
            icon_of("mail".into(), &hinted, "Slack", &applications),
            "mail"
        );
        assert_eq!(
            icon_of(String::new(), &Hints::default(), "", &applications),
            ""
        );
    }

    #[test]
    fn a_reply_field_is_offered_to_applications() {
        assert!(CAPABILITIES.contains(&"inline-reply"));
    }

    #[test]
    fn listening_publishes_what_arrived_before() {
        let server = NotificationServer::unserved(Vec::new());
        server.add_from_portal(
            "org.example.App".into(),
            "update".into(),
            from_the_portal("Update"),
        );
        let (publish, published) = channel();

        server.listen(move |items| {
            let _ = publish.send(items);
        });

        assert_eq!(published.try_recv().map(|items| items.len()), Ok(1));
    }

    #[test]
    fn a_portal_notification_is_pressed_through_the_portal() {
        let (server, _published) = unserved();
        let bus = server
            .store
            .change(|held| held.notifications.notify(bus_notify("Mail"), 0).id);
        server.add_from_portal(
            "org.example.App".into(),
            "update".into(),
            from_the_portal("Update"),
        );
        let portal = bus + 1;

        assert!(matches!(
            server.store.press(bus, "default"),
            Pressed::Bus { closes: true, .. }
        ));
        assert!(matches!(
            server.store.press(bus, "default"),
            Pressed::NotOffered
        ));
        match server.store.press(portal, "default") {
            Pressed::Portal(invoked) => {
                assert_eq!(
                    (
                        invoked.app_id.as_str(),
                        invoked.id.as_str(),
                        invoked.action.as_str()
                    ),
                    ("org.example.App", "update", "app.open")
                );
                assert_eq!(invoked.target.map(u32::try_from), Some(Ok(7)));
            }
            _ => panic!("the portal's notification went elsewhere"),
        }
    }

    #[test]
    fn clearing_closes_only_the_buses_own() {
        // A portal notification has no `NotificationClosed` to send.
        let (server, published) = unserved();
        let bus = server
            .store
            .change(|held| held.notifications.notify(bus_notify("Mail"), 0).id);
        server.add_from_portal(
            "org.example.App".into(),
            "update".into(),
            from_the_portal("Update"),
        );

        assert_eq!(server.store.dismiss(&[bus, bus + 1]), [bus]);
        assert_eq!(published.try_iter().last(), Some(Vec::new()));
        assert!(!server.store.held.lock().unwrap().portal.owns(bus + 1));
    }

    #[test]
    fn a_bus_notification_does_not_replace_a_portal_one() {
        // A script with a fixed id, or an application that outlived a
        // compositor restart, names an id the portal's notification has.
        let (server, _published) = unserved();
        server.add_from_portal(
            "org.example.App".into(),
            "update".into(),
            PortalNotification {
                default_action: None,
                ..from_the_portal("Update")
            },
        );
        let portal = server.store.change(|held| held.notifications.items()[0].id);

        let bus = zbus::block_on(server.store.notify(
            Notify {
                replaces_id: portal,
                ..bus_notify("Volume")
            },
            0,
        ))
        .id;

        assert_ne!(bus, portal);
        assert!(!server.store.close(portal), "nor close it");
        assert_eq!(server.store.seen_by(None, "org.example.App"), [portal]);
        assert!(matches!(
            server.store.press(bus, "default"),
            Pressed::Bus { .. }
        ));
    }

    #[test]
    fn an_action_domicile_does_not_know_does_nothing() {
        // An application the portal takes for Domicile sends its own actions.
        let (server, _published) = unserved();
        server.add_from_portal(OWN_APP.into(), "update".into(), from_the_portal("Update"));
        let id = server.store.change(|held| held.notifications.items()[0].id);

        assert!(matches!(
            server.store.press(id, "default"),
            Pressed::NotOffered
        ));
    }

    /// A `Notify` naming the picture `image_path`, as its body.
    type Body<'a> = (
        &'a str,
        u32,
        &'a str,
        &'a str,
        &'a str,
        Vec<&'a str>,
        HashMap<&'a str, Variant<'a>>,
        i32,
    );

    fn picturing<'a>(summary: &'a str, image_path: Option<&'a str>) -> Body<'a> {
        let hints = image_path
            .map(|path| ("image-path", Variant::from(path)))
            .into_iter()
            .collect();
        ("app", 0, "", summary, "", Vec::new(), hints, -1)
    }

    #[test]
    fn a_picture_that_is_slow_to_read_holds_up_only_its_own_notification() {
        let (reading, started) = channel();
        let (go_on, resumed) = channel::<()>();
        let (reading, resumed) = (Mutex::new(reading), Mutex::new(resumed));
        let store = Arc::new(Store {
            read_picture: Arc::new(move |_| {
                reading.lock().unwrap().send(()).unwrap();
                resumed.lock().unwrap().recv().unwrap();
                Some("data:image/png;base64,".into())
            }),
            ..Store::new(Vec::new(), None)
        });
        let (_server, client) = socket_pair::connected(|builder| {
            builder.serve_at(
                SERVER_PATH,
                Server {
                    store: Arc::clone(&store),
                },
            )
        });
        let (told, heard) = channel();
        let notify = |summary: &'static str, image_path: Option<&'static str>| {
            let (client, told) = (client.clone(), told.clone());
            thread::spawn(move || {
                zbus::block_on(client.call_method(
                    None::<&str>,
                    SERVER_PATH,
                    Some(SERVER_NAME),
                    "Notify",
                    &picturing(summary, image_path),
                ))
                .expect("the server answers");
                told.send(summary).unwrap();
            });
        };
        notify("slow", Some("/mnt/music/cover.png"));
        started.recv().expect("the picture is read");

        let (seen, looked) = channel();
        let looking = Arc::clone(&store);
        thread::spawn(move || seen.send(looking.seen_by(None, "")));
        looked
            .recv_timeout(Duration::from_secs(10))
            .expect("the desktop goes on");
        notify("quick", None);
        assert_eq!(heard.recv_timeout(Duration::from_secs(10)), Ok("quick"));

        go_on.send(()).unwrap();
        assert_eq!(heard.recv_timeout(Duration::from_secs(10)), Ok("slow"));
        let icon = store.change(|held| held.notifications.items()[1].icon.clone());
        assert_eq!(icon, Some("data:image/png;base64,".into()));
    }

    #[test]
    fn a_picture_that_never_reads_is_given_up_on() {
        let (_never, answered) = channel::<()>();

        assert_eq!(
            in_time(Duration::from_millis(1), move || answered.recv()),
            None
        );
    }

    #[test]
    fn a_window_names_its_applications_notifications() {
        let (server, _published) = unserved();
        let from = |pid| Notify {
            pid: Some(pid),
            ..bus_notify("Mail")
        };
        let bus = server
            .store
            .change(|held| held.notifications.notify(from(42), 0).id);
        server
            .store
            .change(|held| held.notifications.notify(from(7), 0));
        server.add_from_portal(
            "org.example.App".into(),
            "update".into(),
            from_the_portal("Update"),
        );
        server.add_from_portal(
            "org.example.Other".into(),
            "update".into(),
            from_the_portal("Update"),
        );

        assert_eq!(
            server.store.seen_by(Some(42), "org.example.App"),
            [bus, bus + 2]
        );
        assert_eq!(server.store.seen_by(None, "org.example.Other"), [bus + 3]);
    }

    #[test]
    fn a_notification_names_its_applications_others() {
        let (server, _published) = unserved();
        let from = |pid| Notify {
            pid: Some(pid),
            ..bus_notify("Mail")
        };
        let bus = server
            .store
            .change(|held| held.notifications.notify(from(42), 0).id);
        server
            .store
            .change(|held| held.notifications.notify(from(42), 0));
        server.add_from_portal(
            "org.example.App".into(),
            "update".into(),
            from_the_portal("Update"),
        );
        server.add_from_portal(
            "org.example.App".into(),
            "mail".into(),
            from_the_portal("Mail"),
        );

        assert_eq!(server.store.alongside(bus), [bus + 1]);
        assert_eq!(server.store.alongside(bus + 2), [bus + 3]);
    }

    #[test]
    fn an_application_removes_its_own_portal_notification() {
        let (server, published) = unserved();
        server.add_from_portal(
            "org.example.App".into(),
            "update".into(),
            from_the_portal("Update"),
        );

        server.remove_from_portal("org.example.Other", "update");
        assert_eq!(
            published.try_iter().last().map(|items| items.len()),
            Some(1)
        );
        server.remove_from_portal("org.example.App", "update");
        assert_eq!(published.try_iter().last(), Some(Vec::new()));
    }

    /// `hints` as a `Notify` sends them.
    fn sent(hints: Vec<(&str, Variant<'static>)>) -> HashMap<String, OwnedVariant> {
        hints
            .into_iter()
            .map(|(name, value)| {
                (
                    name.to_string(),
                    OwnedVariant::try_from(value).expect("an ownable value"),
                )
            })
            .collect()
    }

    fn pixels() -> (i32, i32, i32, bool, i32, i32, Vec<u8>) {
        (1, 1, 4, true, 8, 4, vec![255, 0, 0, 255])
    }

    fn image() -> Image {
        Image {
            width: 1,
            height: 1,
            rowstride: 4,
            has_alpha: true,
            bits_per_sample: 8,
            channels: 4,
            data: vec![255, 0, 0, 255],
        }
    }

    #[test]
    fn what_a_notification_hints_is_read() {
        let read = hints(sent(vec![
            ("urgency", Variant::from(2u8)),
            ("image-data", Variant::from(pixels())),
            ("image-path", Variant::from("/tmp/chrome-icon")),
            ("resident", Variant::from(true)),
            ("x-kde-origin-name", Variant::from("chat.example.com")),
            ("desktop-entry", Variant::from("firefox")),
            ("x-domicile-browser-window", Variant::from("7")),
        ]));

        assert_eq!(
            read,
            Hints {
                urgency: Some(2),
                image_data: Some(image()),
                image_path: Some("/tmp/chrome-icon".into()),
                resident: true,
                origin_name: Some("chat.example.com".into()),
                desktop_entry: Some("firefox".into()),
                browser_window: Some("7".into()),
            }
        );
    }

    #[test]
    fn the_older_spellings_of_the_picture_are_read() {
        for name in ["image_data", "icon_data"] {
            let read = hints(sent(vec![(name, Variant::from(pixels()))]));
            assert_eq!(read.image_data, Some(image()), "{name}");
        }
        let read = hints(sent(vec![("image_path", Variant::from("firefox"))]));
        assert_eq!(read.image_path, Some("firefox".into()));
    }

    #[test]
    fn a_picture_with_too_few_parts_is_absent() {
        let read = hints(sent(vec![("image-data", Variant::from((1i32, 1i32)))]));

        assert_eq!(read.image_data, None);
    }

    #[test]
    fn a_hint_of_the_wrong_type_is_absent() {
        let read = hints(sent(vec![
            ("urgency", Variant::from("critical")),
            ("resident", Variant::from(1u32)),
            ("image-data", Variant::from(7u32)),
        ]));

        assert_eq!(read, Hints::default());
    }
}

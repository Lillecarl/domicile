//! Notification state for the `org.freedesktop.Notifications` server.
//!
//! The D-Bus side lives in `domicile-compositor`'s `notifications` module. It
//! passes each call here as a [`Notify`] and sends shells the resulting
//! [`Notification`]s. See `docs/architecture/NOTIFICATIONS.md`.
//!
//! - Notifications stay until the user clears them or the application closes
//!   them, because the shell keeps a drawer of recent ones. Expiry only hides
//!   the toast.
//! - Every picture becomes a `data:` URL so a page can draw it. The files
//!   among them are read before the history is locked; see
//!   [`Notify::with_files_read`].

use std::ffi::OsString;
use std::os::unix::ffi::OsStringExt as _;
use std::path::{Path, PathBuf};

use domicile_protocol::{Notification, NotificationAction, Urgency};
use domicile_xdg::small_file::read_small;

use crate::data_url::data_url;
use crate::png::png;
use crate::tray::TrayIcons;
use crate::uri::percent_decoded;

/// How many notifications are kept. Every change sends the whole list to every
/// page, so the oldest is dropped past this.
pub const HISTORY: usize = 100;

/// The action key the spec reserves for a press on the notification itself.
pub const DEFAULT_ACTION: &str = "default";

/// The action key of a reply field, under the `inline-reply` capability. Its
/// label labels the field.
pub const INLINE_REPLY_ACTION: &str = "inline-reply";

/// The key of the button the browser adds to every Web Notification. It opens
/// the browser's settings page, which the desktop has no window for, so it is
/// dropped from page notifications only.
const BROWSER_SETTINGS_ACTION: &str = "settings";

/// The longest side of a picture sent. Images are drawn small, so large ones
/// are shrunk.
const LARGEST_SIDE: i32 = 128;

/// The biggest picture file read. Every change sends every picture to every
/// page.
pub const LARGEST_FILE: u64 = 256 * 1024;

/// Every run's first id is below this. The engine reads ids as 32-bit signed
/// integers, so they must stay under 2^31.
const FIRST_IDS: u64 = 1 << 30;

/// A `Notify` call, as the compositor heard it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Notify {
    pub app_name: String,
    /// The id of the notification this one replaces, or `0`.
    pub replaces_id: u32,
    /// A file, a `file://` URI or an icon's name; or empty.
    pub app_icon: String,
    pub summary: String,
    pub body: String,
    /// Keys and labels, alternating, as the spec sends them.
    pub actions: Vec<String>,
    pub hints: Hints,
    /// Milliseconds: `-1` for the server's choice, `0` for never.
    pub expire_timeout: i32,
    /// A portal notification's icon. `Notify` has none.
    pub icon: Option<Icon>,
    /// The bus name it came from, if it came over the bus.
    pub sender: Option<String>,
    /// The process that bus name belongs to, as the bus knows it.
    pub pid: Option<u32>,
}

impl Notify {
    /// Whether a picture is named by a file, for [`Self::with_files_read`].
    pub fn names_a_file(&self) -> bool {
        self.hints
            .image_path
            .iter()
            .chain([&self.app_icon])
            .any(|named| file_named(named).is_some())
    }

    /// With its picture as a `data:` URL: its pixels, else the first file it
    /// names that `read` makes one of.
    ///
    /// [`Notifications::notify`] reads no named file, since the compositor
    /// calls it under a lock and a file on a dead network mount never answers.
    pub fn with_files_read(mut self, read: impl Fn(&Path) -> Option<String>) -> Self {
        let hints = &mut self.hints;
        let drawn = hints
            .image_data
            .take()
            .as_ref()
            .and_then(pixels)
            .or_else(|| {
                let path = hints.image_path.as_deref().and_then(file_named)?;
                read(&path)
            });
        if drawn.is_some() {
            hints.image_path = drawn;
        } else {
            self.app_icon = file_read_in(self.app_icon, read);
        }
        self
    }
}

/// The application that sent a notification, for starting it again.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Application {
    /// Its unique bus name, which is gone once it quits.
    pub bus_name: String,
    /// Its `desktop-entry` hint: its desktop file id without `.desktop`.
    pub desktop_entry: String,
}

/// An icon as the notification portal sends it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Icon {
    /// Names to look up in the icon theme, best first.
    Themed(Vec<String>),
    /// An image file's contents.
    Bytes(Vec<u8>),
}

/// The hints a shell uses. The compositor drops the rest.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Hints {
    /// `0`, `1` or `2`: low, normal, critical.
    pub urgency: Option<u8>,
    /// `image-data`, or one of its two deprecated names.
    pub image_data: Option<Image>,
    /// `image-path`: a file, a `file://` URI or an icon's name.
    pub image_path: Option<String>,
    /// `resident`: kept after an action is invoked.
    pub resident: bool,
    /// `x-kde-origin-name`: the site that sent a Web Notification.
    pub origin_name: Option<String>,
    /// `desktop-entry`: the sender's desktop file id, without `.desktop`.
    pub desktop_entry: Option<String>,
    /// `x-domicile-browser-window`: the browser window whose page sent a Web
    /// Notification. The engine sends it.
    pub browser_window: Option<String>,
}

/// Raw pixels, as the `image-data` hint sends them: rows of RGB or RGBA bytes,
/// each row `rowstride` long.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Image {
    pub width: i32,
    pub height: i32,
    pub rowstride: i32,
    pub has_alpha: bool,
    pub bits_per_sample: i32,
    pub channels: i32,
    pub data: Vec<u8>,
}

/// What [`Notifications::notify`] did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Notified {
    /// The id to answer `Notify` with.
    pub id: u32,
    /// A notification dropped to make room. Its application is told it
    /// expired.
    pub evicted: Option<u32>,
}

/// Every notification not yet cleared, oldest first.
pub struct Notifications {
    entries: Vec<Entry>,
    /// The next new id. Never `0`, which the spec reserves for "replaces
    /// nothing".
    next: u32,
    icons: TrayIcons,
}

struct Entry {
    shown: Notification,
    resident: bool,
    application: Option<Application>,
    pid: Option<u32>,
}

impl Notifications {
    /// An empty list that looks up icons in `icons`, made at `now`
    /// (milliseconds since the epoch).
    ///
    /// Ids count up from `now` in seconds. A sender outlives a compositor that
    /// restarts, and an id it remembers must not name another's notification.
    pub fn new(icons: TrayIcons, now: u64) -> Self {
        Notifications {
            entries: Vec::new(),
            next: ((now / 1000 % FIRST_IDS) as u32).max(1),
            icons,
        }
    }

    /// Look up icons in the icon theme `theme` from now on. Notifications
    /// already held keep their pictures.
    pub fn retheme(&mut self, theme: Option<String>) {
        self.icons.retheme(theme);
    }

    /// Add `notify`, received at `now` (milliseconds since the epoch).
    ///
    /// A replacement for a held notification keeps its id and moves to the
    /// newest end. A replacement for an unknown id gets a new id, per the
    /// spec.
    pub fn notify(&mut self, notify: Notify, now: u64) -> Notified {
        let replaced = (notify.replaces_id != 0)
            .then(|| {
                self.entries
                    .iter()
                    .position(|entry| entry.shown.id == notify.replaces_id)
            })
            .flatten()
            .map(|at| self.entries.remove(at).shown.id);
        let id = replaced.unwrap_or_else(|| self.fresh_id());
        // A site's names the browser's entry, not the site's.
        let application = notify
            .sender
            .clone()
            .filter(|_| notify.hints.origin_name.is_none())
            .zip(notify.hints.desktop_entry.clone())
            .map(|(bus_name, desktop_entry)| Application {
                bus_name,
                desktop_entry,
            });
        let entry = Entry {
            resident: notify.hints.resident,
            pid: notify.pid,
            shown: self.shown(id, notify, now),
            application,
        };
        self.entries.push(entry);
        let evicted = (self.entries.len() > HISTORY).then(|| self.entries.remove(0).shown.id);
        Notified { id, evicted }
    }

    /// Remove `id` because its application closed it. Returns whether it was
    /// held.
    pub fn close(&mut self, id: u32) -> bool {
        !self.dismiss(&[id]).is_empty()
    }

    /// Remove `ids` because the user cleared them. Returns the held ones, in
    /// the order given.
    pub fn dismiss(&mut self, ids: &[u32]) -> Vec<u32> {
        let held: Vec<u32> = ids
            .iter()
            .copied()
            .filter(|id| self.entries.iter().any(|entry| entry.shown.id == *id))
            .collect();
        self.entries.retain(|entry| !held.contains(&entry.shown.id));
        held
    }

    /// Invoke `action` on `id`. Returns `None` if it does not offer that
    /// action, else whether it was removed (all but `resident` ones are).
    pub fn invoke(&mut self, id: u32, action: &str) -> Option<bool> {
        let entry = self.entries.iter().find(|entry| entry.shown.id == id)?;
        let offered = if action == DEFAULT_ACTION {
            entry.shown.clickable
        } else {
            entry
                .shown
                .actions
                .iter()
                .any(|offered| offered.key == action)
        };
        let closed = !entry.resident;
        offered.then(|| {
            if closed {
                self.dismiss(&[id]);
            }
            closed
        })
    }

    /// The application that sent `id`, if it came over the bus and named its
    /// desktop entry.
    pub fn application(&self, id: u32) -> Option<&Application> {
        self.entries
            .iter()
            .find(|entry| entry.shown.id == id)?
            .application
            .as_ref()
    }

    /// The process that sent `id`, if it came over the bus.
    pub fn pid(&self, id: u32) -> Option<u32> {
        self.entries.iter().find(|entry| entry.shown.id == id)?.pid
    }

    /// The notifications `pid` sent over the bus, oldest first.
    pub fn sent_by(&self, pid: u32) -> Vec<u32> {
        self.entries
            .iter()
            .filter(|entry| entry.pid == Some(pid))
            .map(|entry| entry.shown.id)
            .collect()
    }

    /// The other notifications from `id`'s application: those its process
    /// sent under the same name, which for a page is its origin. None for a
    /// notification with no known process.
    pub fn alongside(&self, id: u32) -> Vec<u32> {
        let Some(sent) = self.entries.iter().find(|entry| entry.shown.id == id) else {
            return Vec::new();
        };
        if sent.pid.is_none() {
            return Vec::new();
        }
        self.entries
            .iter()
            .filter(|entry| {
                entry.shown.id != id
                    && entry.pid == sent.pid
                    && entry.shown.app_name == sent.shown.app_name
            })
            .map(|entry| entry.shown.id)
            .collect()
    }

    /// Reply to `id`, which [`Self::invoke`] answers as an action.
    pub fn reply(&mut self, id: u32) -> Option<bool> {
        self.invoke(id, INLINE_REPLY_ACTION)
    }

    /// The notifications to send a shell, oldest first.
    pub fn items(&self) -> Vec<Notification> {
        self.entries
            .iter()
            .map(|entry| entry.shown.clone())
            .collect()
    }

    /// The next id, wrapping past `u32::MAX` to `1`.
    fn fresh_id(&mut self) -> u32 {
        let id = self.next;
        self.next = self.next.checked_add(1).unwrap_or(1);
        id
    }

    /// `notify` as a shell draws it, with id `id`.
    fn shown(&mut self, id: u32, notify: Notify, now: u64) -> Notification {
        let from_a_page = notify.hints.origin_name.is_some();
        let pairs: Vec<NotificationAction> = notify
            .actions
            .as_chunks::<2>()
            .0
            .iter()
            .map(|[key, label]| NotificationAction {
                key: key.clone(),
                label: label.clone(),
            })
            .filter(|action| !(from_a_page && action.key == BROWSER_SETTINGS_ACTION))
            .collect();
        let (default, actions): (Vec<_>, Vec<_>) = pairs
            .into_iter()
            .partition(|action| action.key == DEFAULT_ACTION);
        Notification {
            id,
            icon: self.picture(&notify),
            // Name a page's notification after the site, not the browser.
            app_name: notify.hints.origin_name.unwrap_or(notify.app_name),
            summary: notify.summary,
            body: notify.body,
            urgency: match notify.hints.urgency {
                Some(0) => Urgency::Low,
                Some(2) => Urgency::Critical,
                _ => Urgency::Normal,
            },
            actions,
            clickable: !default.is_empty(),
            timeout_ms: u32::try_from(notify.expire_timeout).ok(),
            time: now,
            browser_window: notify.hints.browser_window,
        }
    }

    /// The first usable picture, in the spec's order: `image-data`,
    /// `image-path`, the portal's icon, then the application's icon.
    fn picture(&mut self, notify: &Notify) -> Option<String> {
        notify
            .hints
            .image_data
            .as_ref()
            .and_then(pixels)
            .or_else(|| {
                notify
                    .hints
                    .image_path
                    .as_deref()
                    .and_then(|named| self.named(named))
            })
            .or_else(|| match &notify.icon {
                Some(Icon::Themed(names)) => {
                    names.iter().find_map(|name| self.icons.icon(name, ""))
                }
                Some(Icon::Bytes(bytes)) => (bytes.len() as u64 <= LARGEST_FILE)
                    .then(|| sniffed(bytes))
                    .flatten()
                    .map(|mime| data_url(mime, bytes)),
                None => None,
            })
            .or_else(|| self.named(&notify.app_icon))
    }

    /// A picture named by an image's `data:` URL or an icon's name. A file is
    /// not read here; see [`Notify::with_files_read`].
    fn named(&mut self, named: &str) -> Option<String> {
        if named.starts_with("data:") {
            let (kind, data) = named.split_once(',')?;
            // Base64 takes 4 bytes for each 3, or for the 1 or 2 left over.
            (kind.starts_with("data:image/") && data.len() as u64 <= LARGEST_FILE.div_ceil(3) * 4)
                .then(|| named.to_string())
        } else if file_named(named).is_some() {
            None
        } else {
            self.icons.icon(named, "")
        }
    }
}

/// `image` as a PNG `data:` URL, shrunk to [`LARGEST_SIDE`]. `None` unless it
/// is 8-bit RGB or RGBA with enough data for its size.
fn pixels(image: &Image) -> Option<String> {
    let channels = usize::try_from(image.channels).ok()?;
    let (width, height, rowstride) = (
        usize::try_from(image.width).ok()?,
        usize::try_from(image.height).ok()?,
        usize::try_from(image.rowstride).ok()?,
    );
    let whole = image.bits_per_sample == 8
        && (channels == 3 || channels == 4)
        && width > 0
        && height > 0
        && rowstride >= width * channels
        && image.data.len() >= rowstride * (height - 1) + width * channels;
    whole.then(|| {
        let side = width.max(height);
        let largest = LARGEST_SIDE as usize;
        let (to_width, to_height) = if side > largest {
            (
                (width * largest / side).max(1),
                (height * largest / side).max(1),
            )
        } else {
            (width, height)
        };
        // Nearest neighbor is enough for an image drawn this small.
        let argb: Vec<u8> = (0..to_height)
            .flat_map(|row| {
                let from_row = row * height / to_height;
                (0..to_width).flat_map(move |column| {
                    let at = from_row * rowstride + column * width / to_width * channels;
                    let pixel = &image.data[at..at + channels];
                    let alpha = if channels == 4 { pixel[3] } else { 0xff };
                    [alpha, pixel[0], pixel[1], pixel[2]]
                })
            })
            .collect();
        data_url("image/png", &png(to_width as u32, to_height as u32, &argb))
    })
}

/// The file `named` names by its path or a `file://` URI. A URI's escapes are
/// decoded, and a stray `%` is kept: some senders put `file://` before a path
/// and escape nothing.
fn file_named(named: &str) -> Option<PathBuf> {
    let path = match named.strip_prefix("file://") {
        Some(uri) => OsString::from_vec(percent_decoded(uri)).into(),
        None => PathBuf::from(named),
    };
    path.is_absolute().then_some(path)
}

/// `named`, or if it names a file that `read` reads, that file's `data:` URL.
pub fn file_read_in(named: String, read: impl Fn(&Path) -> Option<String>) -> String {
    file_named(&named)
        .and_then(|path| read(&path))
        .unwrap_or(named)
}

/// The file at `path` as a `data:` URL, or `None` if missing, too big or not a
/// picture.
///
/// The type comes from the content because the browser writes page icons to
/// temporary files with no extension.
pub fn picture_file(path: &Path) -> Option<String> {
    let bytes = read_small(path, LARGEST_FILE)?;
    sniffed(&bytes).map(|mime| data_url(mime, &bytes))
}

/// The image MIME type of `bytes`, from their magic number.
fn sniffed(bytes: &[u8]) -> Option<&'static str> {
    let text = String::from_utf8_lossy(&bytes[..bytes.len().min(256)]);
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF8") {
        Some("image/gif")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else if text.trim_start().starts_with("<svg") || text.trim_start().starts_with("<?xml") {
        Some("image/svg+xml")
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::fs;

    /// A data directory holding `files`, each a relative path and its bytes.
    fn data_dir(files: &[(&str, &[u8])]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().expect("a directory to write in");
        for (path, bytes) in files {
            let at = dir.path().join(path);
            fs::create_dir_all(at.parent().expect("a parent")).unwrap();
            fs::write(at, bytes).unwrap();
        }
        dir
    }

    fn held(dirs: Vec<PathBuf>) -> Notifications {
        // Ids count from 1.
        Notifications::new(TrayIcons::new(dirs, None), 1_000)
    }

    fn notify(summary: &str) -> Notify {
        Notify {
            app_name: "Firefox".into(),
            summary: summary.into(),
            expire_timeout: -1,
            ..Notify::default()
        }
    }

    fn summaries(notifications: &Notifications) -> Vec<String> {
        notifications
            .items()
            .into_iter()
            .map(|notification| notification.summary)
            .collect()
    }

    /// `width` by `height` opaque red, as `image-data` sends it.
    fn red(width: i32, height: i32, channels: i32) -> Image {
        let pixel: &[u8] = if channels == 4 {
            &[0xff, 0, 0, 0xff]
        } else {
            &[0xff, 0, 0]
        };
        Image {
            width,
            height,
            rowstride: width * channels,
            has_alpha: channels == 4,
            bits_per_sample: 8,
            channels,
            data: pixel.repeat((width * height) as usize),
        }
    }

    /// `width` by `height` opaque red, as the shell is sent it.
    fn red_png(width: u32, height: u32) -> String {
        data_url(
            "image/png",
            &png(
                width,
                height,
                &[0xff, 0xff, 0, 0].repeat((width * height) as usize),
            ),
        )
    }

    const PNG_BYTES: &[u8] = b"\x89PNG\r\n\x1a\n not really the rest of one";

    mod arriving {
        use super::*;

        #[test]
        fn each_is_a_new_id_and_they_are_listed_oldest_first() {
            let mut notifications = held(Vec::new());

            let first = notifications.notify(notify("one"), 10);
            let second = notifications.notify(notify("two"), 20);

            assert_eq!(
                first,
                Notified {
                    id: 1,
                    evicted: None
                }
            );
            assert_eq!(
                second,
                Notified {
                    id: 2,
                    evicted: None
                }
            );
            assert_eq!(summaries(&notifications), ["one", "two"]);
            assert_eq!(
                notifications.items()[1],
                Notification {
                    id: 2,
                    app_name: "Firefox".into(),
                    summary: "two".into(),
                    body: String::new(),
                    icon: None,
                    urgency: Urgency::Normal,
                    actions: Vec::new(),
                    clickable: false,
                    timeout_ms: None,
                    time: 20,
                    browser_window: None,
                }
            );
        }

        #[test]
        fn a_replacement_keeps_its_id_and_is_news_again() {
            // For example, download progress updating one notification.
            let mut notifications = held(Vec::new());
            notifications.notify(notify("Downloading"), 10);
            notifications.notify(notify("Other"), 20);

            let replaced = notifications.notify(
                Notify {
                    replaces_id: 1,
                    ..notify("Downloaded")
                },
                30,
            );

            assert_eq!(
                replaced,
                Notified {
                    id: 1,
                    evicted: None
                }
            );
            assert_eq!(summaries(&notifications), ["Other", "Downloaded"]);
            assert_eq!(notifications.items()[1].time, 30);
        }

        #[test]
        fn replacing_one_that_is_gone_is_a_new_one() {
            let mut notifications = held(Vec::new());
            notifications.notify(notify("one"), 10);
            notifications.close(1);

            let again = notifications.notify(
                Notify {
                    replaces_id: 1,
                    ..notify("one again")
                },
                20,
            );

            assert_eq!(again.id, 2);
        }

        #[test]
        fn an_id_from_before_a_restart_names_nothing() {
            let started = 1_798_000_000_000;
            let mut before = Notifications::new(TrayIcons::new(Vec::new(), None), started);
            let remembered = before.notify(notify("from a chat"), started).id;
            let restarted = started + 60_000;
            let mut after = Notifications::new(TrayIcons::new(Vec::new(), None), restarted);
            after.notify(notify("from another"), restarted);

            let updated = after.notify(
                Notify {
                    replaces_id: remembered,
                    ..notify("from a chat, updated")
                },
                restarted,
            );

            assert_ne!(updated.id, remembered);
            assert!(!after.close(remembered));
            assert_eq!(summaries(&after), ["from another", "from a chat, updated"]);
        }

        #[test]
        fn an_id_fits_the_engines_integers() {
            // 2100.
            let started = 4_102_444_800_000;
            let mut notifications = Notifications::new(TrayIcons::new(Vec::new(), None), started);

            let id = notifications.notify(notify("one"), started).id;

            assert!(i32::try_from(id).is_ok(), "{id}");
        }

        #[test]
        fn the_oldest_goes_to_make_room() {
            let mut notifications = held(Vec::new());
            for at in 0..HISTORY {
                notifications.notify(notify(&format!("{at}")), at as u64);
            }

            let last = notifications.notify(notify("one too many"), 1_000);

            assert_eq!(last.evicted, Some(1));
            assert_eq!(notifications.items().len(), HISTORY);
            assert_eq!(notifications.items()[0].summary, "1");
        }
    }

    mod read {
        use super::*;

        #[test]
        fn actions_are_pairs_and_default_is_a_press_on_the_whole() {
            let mut notifications = held(Vec::new());

            notifications.notify(
                Notify {
                    actions: ["default", "Open", "reply", "Reply", "half"]
                        .map(String::from)
                        .to_vec(),
                    ..notify("New message")
                },
                0,
            );

            let shown = &notifications.items()[0];
            assert!(shown.clickable);
            // A trailing key with no label is dropped.
            assert_eq!(
                shown.actions,
                [NotificationAction {
                    key: "reply".into(),
                    label: "Reply".into(),
                }]
            );
        }

        #[test]
        fn urgency_and_timeout_are_the_specs_numbers() {
            let mut notifications = held(Vec::new());
            for (urgency, timeout) in [(Some(0), 0), (Some(2), 5_000), (Some(9), -7), (None, -1)] {
                notifications.notify(
                    Notify {
                        hints: Hints {
                            urgency,
                            ..Hints::default()
                        },
                        expire_timeout: timeout,
                        ..notify("")
                    },
                    0,
                );
            }

            let read: Vec<(Urgency, Option<u32>)> = notifications
                .items()
                .into_iter()
                .map(|shown| (shown.urgency, shown.timeout_ms))
                .collect();
            // An unknown urgency is normal, and any negative timeout is the
            // server's choice.
            assert_eq!(
                read,
                [
                    (Urgency::Low, Some(0)),
                    (Urgency::Critical, Some(5_000)),
                    (Urgency::Normal, None),
                    (Urgency::Normal, None),
                ]
            );
        }
    }

    mod from_a_page {
        use super::*;

        /// A Web Notification, as the browser sends it to a server that
        /// takes `x-kde-origin-name`.
        fn from_the_browser() -> Notify {
            Notify {
                app_name: "Chromium".into(),
                actions: ["0", "Reply", "default", "Activate", "settings", "Settings"]
                    .map(String::from)
                    .to_vec(),
                hints: Hints {
                    origin_name: Some("chat.example.com".into()),
                    ..Hints::default()
                },
                ..notify("New message")
            }
        }

        #[test]
        fn it_is_from_the_site_rather_than_the_browser() {
            let mut notifications = held(Vec::new());

            notifications.notify(from_the_browser(), 0);

            assert_eq!(notifications.items()[0].app_name, "chat.example.com");
        }

        #[test]
        fn it_names_the_browser_window_its_page_is_in() {
            let mut notifications = held(Vec::new());

            notifications.notify(
                Notify {
                    hints: Hints {
                        browser_window: Some("7".into()),
                        ..from_the_browser().hints
                    },
                    ..from_the_browser()
                },
                0,
            );

            assert_eq!(
                notifications.items()[0].browser_window.as_deref(),
                Some("7")
            );
        }

        #[test]
        fn the_browsers_own_settings_button_is_left_out() {
            // It opens the browser's settings page, which has no window here.
            let mut notifications = held(Vec::new());

            notifications.notify(from_the_browser(), 0);

            assert_eq!(
                notifications.items()[0].actions,
                [NotificationAction {
                    key: "0".into(),
                    label: "Reply".into(),
                }]
            );
            assert_eq!(notifications.invoke(1, "settings"), None);
        }

        #[test]
        fn a_program_may_still_call_a_button_settings() {
            let mut notifications = held(Vec::new());

            notifications.notify(
                Notify {
                    actions: ["settings", "Settings"].map(String::from).to_vec(),
                    ..notify("Update available")
                },
                0,
            );

            assert_eq!(notifications.items()[0].actions.len(), 1);
        }
    }

    mod pictures {
        use super::*;

        fn icon_of(notifications: &mut Notifications, sent: Notify) -> Option<String> {
            let id = notifications
                .notify(sent.with_files_read(picture_file), 0)
                .id;
            notifications
                .items()
                .into_iter()
                .find(|shown| shown.id == id)
                .and_then(|shown| shown.icon)
        }

        #[test]
        fn pixels_are_drawn_as_a_png() {
            let mut notifications = held(Vec::new());
            for channels in [3, 4] {
                let icon = icon_of(
                    &mut notifications,
                    Notify {
                        hints: Hints {
                            image_data: Some(red(2, 2, channels)),
                            ..Hints::default()
                        },
                        ..notify("")
                    },
                );

                assert_eq!(icon, Some(red_png(2, 2)), "{channels} channels");
            }
        }

        #[test]
        fn a_big_picture_is_shrunk_to_the_largest_side() {
            let mut notifications = held(Vec::new());

            let icon = icon_of(
                &mut notifications,
                Notify {
                    hints: Hints {
                        image_data: Some(red(512, 256, 4)),
                        ..Hints::default()
                    },
                    ..notify("")
                },
            );

            assert_eq!(icon, Some(red_png(128, 64)));
        }

        #[test]
        fn pixels_that_do_not_add_up_are_passed_over_for_the_next_picture() {
            let dir = data_dir(&[("icons/hicolor/48x48/apps/firefox.png", PNG_BYTES)]);
            let mut notifications = held(vec![dir.path().to_path_buf()]);
            let mut short = red(4, 4, 4);
            short.data.truncate(10);

            let icon = icon_of(
                &mut notifications,
                Notify {
                    app_icon: "firefox".into(),
                    hints: Hints {
                        image_data: Some(short),
                        ..Hints::default()
                    },
                    ..notify("")
                },
            );

            assert_eq!(icon, Some(data_url("image/png", PNG_BYTES)));
        }

        #[test]
        fn a_file_is_read_by_what_is_in_it_rather_than_its_name() {
            // The browser writes a page's icon to a temporary file with no
            // extension, and names it by path or by `file://` URI.
            let dir = data_dir(&[("chrome-icon-XXXXXX", PNG_BYTES)]);
            let path = dir.path().join("chrome-icon-XXXXXX");
            let mut notifications = held(Vec::new());

            for named in [
                path.display().to_string(),
                format!("file://{}", path.display()),
            ] {
                let by_image_path = icon_of(
                    &mut notifications,
                    Notify {
                        hints: Hints {
                            image_path: Some(named.clone()),
                            ..Hints::default()
                        },
                        ..notify("")
                    },
                );
                let by_app_icon = icon_of(
                    &mut notifications,
                    Notify {
                        app_icon: named.clone(),
                        ..notify("")
                    },
                );

                let expected = Some(data_url("image/png", PNG_BYTES));
                assert_eq!(by_image_path, expected, "image-path {named}");
                assert_eq!(by_app_icon, expected, "app_icon {named}");
            }
        }

        #[test]
        fn a_file_uri_is_read_with_or_without_its_escapes() {
            // Some senders put `file://` before a path and escape nothing.
            let dir = data_dir(&[("a b/x.png", PNG_BYTES), ("100% x.png", PNG_BYTES)]);
            let mut notifications = held(Vec::new());

            for name in ["a%20b/x.png", "100% x.png"] {
                let icon = icon_of(
                    &mut notifications,
                    Notify {
                        app_icon: format!("file://{}/{name}", dir.path().display()),
                        ..notify("")
                    },
                );

                assert_eq!(icon, Some(data_url("image/png", PNG_BYTES)), "{name}");
            }
        }

        #[test]
        fn the_largest_file_read_is_drawn() {
            let mut largest = PNG_BYTES.to_vec();
            largest.resize(LARGEST_FILE as usize, 0);
            let dir = data_dir(&[("largest", &largest)]);

            let icon = icon_of(
                &mut held(Vec::new()),
                Notify {
                    app_icon: dir.path().join("largest").display().to_string(),
                    ..notify("")
                },
            );

            assert_eq!(icon, Some(data_url("image/png", &largest)));
        }

        #[test]
        fn a_file_is_not_read_for_a_notification_already_drawn() {
            let drawn = Notify {
                app_icon: "/mnt/gone/app.png".into(),
                hints: Hints {
                    image_data: Some(red(2, 2, 4)),
                    image_path: Some("/mnt/gone/cover.png".into()),
                    ..Hints::default()
                },
                ..notify("")
            };

            let read = drawn.with_files_read(|path| panic!("{path:?} was read"));

            assert_eq!(read.hints.image_path, Some(red_png(2, 2)));
        }

        #[test]
        fn a_file_not_read_yet_is_passed_over() {
            // The history's holder keeps a lock, which no file may hold up.
            let dir = data_dir(&[("cover.png", PNG_BYTES)]);
            let mut notifications = held(Vec::new());

            notifications.notify(
                Notify {
                    app_icon: dir.path().join("cover.png").display().to_string(),
                    ..notify("")
                },
                0,
            );

            assert_eq!(notifications.items()[0].icon, None);
        }

        #[test]
        fn a_picture_named_by_a_data_url_is_drawn_as_it_is() {
            // A shell, which writes no files, sends a site's icon this way.
            let url = data_url("image/x-icon", b"\0\0\x01\0");
            let mut notifications = held(Vec::new());

            let icon = icon_of(
                &mut notifications,
                Notify {
                    hints: Hints {
                        image_path: Some(url.clone()),
                        ..Hints::default()
                    },
                    ..notify("")
                },
            );

            assert_eq!(icon, Some(url));
        }

        #[test]
        fn a_data_url_that_is_no_picture_or_too_big_is_none() {
            let too_big = format!(
                "data:image/png;base64,{}",
                "A".repeat(LARGEST_FILE as usize * 2)
            );
            let mut notifications = held(Vec::new());

            for named in [data_url("text/html", b"<script>"), too_big] {
                let icon = icon_of(
                    &mut notifications,
                    Notify {
                        app_icon: named,
                        ..notify("")
                    },
                );

                assert_eq!(icon, None);
            }
        }

        #[test]
        fn a_file_that_is_no_picture_is_none() {
            let dir = data_dir(&[("notes.txt", b"plain words")]);
            let mut notifications = held(Vec::new());

            let icon = icon_of(
                &mut notifications,
                Notify {
                    app_icon: dir.path().join("notes.txt").display().to_string(),
                    ..notify("")
                },
            );

            assert_eq!(icon, None);
        }

        #[test]
        fn a_name_is_looked_for_in_the_icon_theme() {
            let dir = data_dir(&[("icons/hicolor/scalable/apps/thunderbird.svg", b"<svg/>")]);
            let mut notifications = held(vec![dir.path().to_path_buf()]);

            let icon = icon_of(
                &mut notifications,
                Notify {
                    app_icon: "thunderbird".into(),
                    ..notify("")
                },
            );

            assert_eq!(icon, Some(data_url("image/svg+xml", b"<svg/>")));
        }

        #[test]
        fn a_name_is_looked_for_in_a_new_icon_theme() {
            let dir = data_dir(&[
                ("icons/hicolor/scalable/apps/thunderbird.svg", b"<svg/>"),
                (
                    "icons/Papirus/index.theme",
                    b"[Icon Theme]\nDirectories=48x48/apps\n\
                      [48x48/apps]\nSize=48\nContext=Applications\n",
                ),
                ("icons/Papirus/48x48/apps/thunderbird.png", PNG_BYTES),
            ]);
            let mut notifications = held(vec![dir.path().to_path_buf()]);

            notifications.retheme(Some("Papirus".into()));
            let icon = icon_of(
                &mut notifications,
                Notify {
                    app_icon: "thunderbird".into(),
                    ..notify("")
                },
            );

            assert_eq!(icon, Some(data_url("image/png", PNG_BYTES)));
        }

        #[test]
        fn an_icons_bytes_are_read_by_what_is_in_them() {
            let dir = data_dir(&[("icons/hicolor/scalable/apps/thunderbird.svg", b"<svg/>")]);
            let mut notifications = held(vec![dir.path().to_path_buf()]);

            let drawn = icon_of(
                &mut notifications,
                Notify {
                    icon: Some(Icon::Bytes(PNG_BYTES.to_vec())),
                    ..notify("")
                },
            );
            let no_picture = icon_of(
                &mut notifications,
                Notify {
                    app_icon: "thunderbird".into(),
                    icon: Some(Icon::Bytes(b"plain words".to_vec())),
                    ..notify("")
                },
            );

            assert_eq!(drawn, Some(data_url("image/png", PNG_BYTES)));
            assert_eq!(no_picture, Some(data_url("image/svg+xml", b"<svg/>")));
        }

        #[test]
        fn icon_bytes_bigger_than_a_file_may_be_are_passed_over() {
            let mut notifications = held(Vec::new());
            let mut big = PNG_BYTES.to_vec();
            big.resize(LARGEST_FILE as usize + 1, 0);

            let icon = icon_of(
                &mut notifications,
                Notify {
                    icon: Some(Icon::Bytes(big)),
                    ..notify("")
                },
            );

            assert_eq!(icon, None);
        }

        #[test]
        fn the_first_themed_name_the_theme_has_is_drawn() {
            let dir = data_dir(&[("icons/hicolor/scalable/apps/thunderbird.svg", b"<svg/>")]);
            let mut notifications = held(vec![dir.path().to_path_buf()]);

            let icon = icon_of(
                &mut notifications,
                Notify {
                    icon: Some(Icon::Themed(vec![
                        "mail-unread".into(),
                        "thunderbird".into(),
                    ])),
                    ..notify("")
                },
            );

            assert_eq!(icon, Some(data_url("image/svg+xml", b"<svg/>")));
        }
    }

    mod applications {
        use super::*;

        fn from_chat(desktop_entry: Option<&str>) -> Notify {
            Notify {
                sender: Some(":1.42".into()),
                hints: Hints {
                    desktop_entry: desktop_entry.map(String::from),
                    ..Hints::default()
                },
                ..notify("New message")
            }
        }

        #[test]
        fn a_notification_knows_the_application_that_sent_it() {
            // So a press can start it again once it has quit.
            let mut notifications = held(Vec::new());
            let Notified { id, .. } = notifications.notify(from_chat(Some("org.example.Chat")), 0);

            assert_eq!(
                notifications.application(id),
                Some(&Application {
                    bus_name: ":1.42".into(),
                    desktop_entry: "org.example.Chat".into(),
                })
            );
        }

        #[test]
        fn a_notification_knows_the_process_that_sent_it() {
            // So a press can let that process raise its own window.
            let mut notifications = held(Vec::new());
            let Notified { id, .. } = notifications.notify(
                Notify {
                    pid: Some(4242),
                    ..from_chat(None)
                },
                0,
            );

            assert_eq!(notifications.pid(id), Some(4242));
        }

        #[test]
        fn a_process_names_the_notifications_it_sent() {
            // So looking at its window clears them.
            let mut notifications = held(Vec::new());
            let sent = |pid| Notify {
                pid: Some(pid),
                ..from_chat(None)
            };
            let first = notifications.notify(sent(4242), 0).id;
            notifications.notify(sent(7), 0);
            let second = notifications.notify(sent(4242), 0).id;
            notifications.notify(from_chat(None), 0);

            assert_eq!(notifications.sent_by(4242), [first, second]);
        }

        #[test]
        fn a_notification_names_the_others_from_its_application() {
            // So pressing one clears them all. Every site's come from the
            // engine's process, so a site is told apart by its origin.
            let mut notifications = held(Vec::new());
            let from = |pid, origin: Option<&str>| Notify {
                pid: Some(pid),
                hints: Hints {
                    origin_name: origin.map(String::from),
                    ..Hints::default()
                },
                ..from_chat(None)
            };
            let chat = notifications
                .notify(from(9, Some("chat.example.com")), 0)
                .id;
            notifications.notify(from(9, Some("mail.example.com")), 0);
            notifications.notify(from(4242, None), 0);
            let again = notifications
                .notify(from(9, Some("chat.example.com")), 0)
                .id;
            let unknown = notifications.notify(from_chat(None), 0).id;

            assert_eq!(notifications.alongside(chat), [again]);
            assert_eq!(notifications.alongside(unknown), Vec::<u32>::new());
            assert_eq!(notifications.alongside(999), Vec::<u32>::new());
        }

        #[test]
        fn a_sites_notification_has_no_application_to_start() {
            // The engine names its own desktop entry, which is the browser,
            // not the site.
            let mut notifications = held(Vec::new());
            let Notified { id, .. } = notifications.notify(
                Notify {
                    hints: Hints {
                        origin_name: Some("chat.example.com".into()),
                        desktop_entry: Some("chromium-browser".into()),
                        ..Hints::default()
                    },
                    ..from_chat(None)
                },
                0,
            );

            assert_eq!(notifications.application(id), None);
        }

        #[test]
        fn one_that_names_no_desktop_entry_has_no_application_to_start() {
            let mut notifications = held(Vec::new());
            let Notified { id, .. } = notifications.notify(from_chat(None), 0);

            assert_eq!(notifications.application(id), None);
        }
    }

    mod leaving {
        use super::*;

        fn three() -> Notifications {
            let mut notifications = held(Vec::new());
            for summary in ["one", "two", "three"] {
                notifications.notify(
                    Notify {
                        actions: ["default", "Open"].map(String::from).to_vec(),
                        ..notify(summary)
                    },
                    0,
                );
            }
            notifications
        }

        #[test]
        fn an_application_closes_its_own() {
            let mut notifications = three();

            assert!(notifications.close(2));
            assert!(!notifications.close(2));
            assert_eq!(summaries(&notifications), ["one", "three"]);
        }

        #[test]
        fn the_user_clears_some_or_all() {
            let mut notifications = three();

            assert_eq!(notifications.dismiss(&[3, 9, 1]), [3, 1]);
            assert_eq!(summaries(&notifications), ["two"]);
        }

        #[test]
        fn taking_an_action_lets_it_go() {
            let mut notifications = three();

            assert_eq!(notifications.invoke(1, DEFAULT_ACTION), Some(true));
            assert_eq!(summaries(&notifications), ["two", "three"]);
        }

        #[test]
        fn a_resident_one_stays_after_its_action() {
            let mut notifications = held(Vec::new());
            notifications.notify(
                Notify {
                    actions: ["play", "Play"].map(String::from).to_vec(),
                    hints: Hints {
                        resident: true,
                        ..Hints::default()
                    },
                    ..notify("Now playing")
                },
                0,
            );

            assert_eq!(notifications.invoke(1, "play"), Some(false));
            assert_eq!(summaries(&notifications), ["Now playing"]);
        }

        #[test]
        fn only_a_notification_with_a_reply_field_takes_a_reply() {
            let mut notifications = held(Vec::new());
            notifications.notify(notify("Plain"), 0);
            notifications.notify(
                Notify {
                    actions: ["inline-reply", "Reply"].map(String::from).to_vec(),
                    ..notify("Chat")
                },
                0,
            );

            assert_eq!(notifications.reply(1), None);
            assert_eq!(notifications.reply(2), Some(true));
            assert_eq!(summaries(&notifications), ["Plain"]);
        }

        #[test]
        fn an_action_it_never_offered_is_nothing() {
            // An application must not receive an action key it never sent.
            let mut notifications = held(Vec::new());
            notifications.notify(notify("Plain"), 0);

            assert_eq!(notifications.invoke(1, DEFAULT_ACTION), None);
            assert_eq!(notifications.invoke(1, "reply"), None);
            assert_eq!(notifications.invoke(9, DEFAULT_ACTION), None);
            assert_eq!(summaries(&notifications), ["Plain"]);
        }
    }
}

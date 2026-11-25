//! The handle that starts and stops screen casts and takes screenshots.
//!
//! [`Casting`] only queues [`Request`]s to the compositor's Wayland thread,
//! which owns the windows, the engine and the PipeWire streams. So it is
//! cheap to clone and usable from any thread, and the portals that cast need
//! nothing else of the compositor. See `docs/PORTALS.md`.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use calloop::channel::Sender;
use domicile_host::screenshot::Shot;
use domicile_portal::reply::{reply, Replier, Reply};
use domicile_protocol::{ShotArea, ShotWindow};

/// A rectangle as `(x, y, width, height)` in buffer pixels.
pub type Rect = (i32, i32, i32, i32);

/// How a stream shows the pointer, as the ScreenCast portal names it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CursorMode {
    /// Not shown.
    Hidden,
    /// Drawn into the frame.
    Embedded,
    /// Sent as `SPA_META_Cursor`, for the consumer to draw.
    Metadata,
}

/// Why a stream ended.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Ended {
    /// The last consumer unlinked from the node.
    ConsumerLeft,
    /// The window closed.
    SourceGone,
    /// The caller stopped it.
    Stopped,
    /// PipeWire reported an error, or dropped the stream.
    Failed(String),
}

/// A frame of the whole desk, and where its monitors and windows are in it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Desk {
    pub shot: Shot,
    /// Each monitor, by `wl_output` name, in the shot's pixels.
    pub monitors: Vec<ShotArea>,
    /// Each open window, shown or not.
    pub windows: Vec<ShotWindow>,
    /// Where the shot is on the desktop, in logical pixels.
    pub place: Rect,
}

/// Hears a shot: the desk, or why there is none. Called on the Wayland
/// thread, so it must not block.
pub type Developed = Box<dyn FnOnce(Result<Desk, String>) + Send>;

/// Hears a shot of one window, or why there is none. Called on the Wayland
/// thread, so it must not block.
pub type DevelopedWindow = Box<dyn FnOnce(Result<Shot, String>) + Send>;

/// Whose sound a cast carries.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Heard {
    /// Every app's, for a monitor or a region.
    Everything,
    /// Window `id`'s client process's, and its children's.
    Window { id: String, process: u32 },
}

impl Heard {
    /// The sound node's name: `domicile-sound-desk`, or
    /// `domicile-sound-window-<id>` with the portal stream's `id`, each byte
    /// outside `[A-Za-z0-9._-]` an `_`.
    pub fn node_name(&self) -> String {
        match self {
            Self::Everything => "domicile-sound-desk".to_string(),
            Self::Window { id, .. } => {
                let id: String = id
                    .chars()
                    .map(|c| {
                        if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                            c
                        } else {
                            '_'
                        }
                    })
                    .collect();
                format!("domicile-sound-window-{id}")
            }
        }
    }
}

/// What a stream shows.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum Source {
    /// A window, by its host app id.
    Window(String),
    /// A browser window's page alone, by the engine's window id.
    BrowserWindow(String),
    /// A monitor, by its `wl_output` name, at its own density.
    Monitor(String),
    /// A rectangle of the desktop, at the highest density it touches.
    Region(Region),
}

/// A rectangle of the desktop, in logical pixels.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Region {
    pub position: (i32, i32),
    pub size: (i32, i32),
}

/// A source that can be cast now, as a picker lists it.
#[derive(Clone, Debug, PartialEq)]
pub struct Candidate {
    pub source: Source,
    /// A window's title, empty until the client names it, or a monitor's
    /// make, model and serial, empty when unknown.
    pub title: String,
    /// A window's client app id (`xdg_toplevel.set_app_id`), which names its
    /// desktop entry. Empty when the client set none.
    pub app_id: String,
    /// Where it is on the desktop, and its size, in logical pixels. `None`
    /// before the page has placed it.
    pub bounds: Option<Region>,
    /// The part of a window picked, in its frame's pixels, or `None` for
    /// all of it.
    pub part: Option<Rect>,
    /// A window client's process, whose sound its cast carries. `None` for
    /// a monitor, or when the client's credentials are unknown.
    pub process: Option<u32>,
}

/// One stream, as long as it lives.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct StreamId(u64);

#[cfg(feature = "testing")]
impl StreamId {
    /// Stream `number`, for a test that makes streams without a handle.
    pub const fn numbered(number: u64) -> StreamId {
        StreamId(number)
    }
}

/// What a stream's caller hears.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event {
    /// The stream's PipeWire node, for the consumer to connect to, and the
    /// name of the sound node that carries its sound, if it has one.
    Ready { node: u32, sound: Option<String> },
    /// The stream is gone. Nothing follows.
    Ended(Ended),
}

/// Who takes a stream's frames.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Consumer {
    /// A PipeWire node, which the stream's listener names.
    Pipewire,
    /// A Wayland capture client, through the compositor's `screencopy`. It lends
    /// its own buffers, as PipeWire does, and the stream has no listener.
    Client,
}

/// Hears a stream's events. Called on the Wayland or PipeWire thread, so it
/// must not block.
pub type Listener = Box<dyn FnMut(Event) + Send>;

/// A request on its way to the Wayland thread.
pub enum Request {
    Start {
        stream: StreamId,
        source: Source,
        /// Part of a window's frame, in its pixels; see [`Candidate::part`].
        part: Option<Rect>,
        /// The most pixels a monitor or region's frames have, or `None` for
        /// its full density.
        most_pixels: Option<u64>,
        cursor: CursorMode,
        consumer: Consumer,
        /// Whether the stream carries no sound, whatever its source plays.
        silent: bool,
        listener: Listener,
    },
    Stop {
        stream: StreamId,
    },
    /// What can be cast now.
    List {
        reply: Replier<Vec<Candidate>>,
    },
    /// One frame of the whole desk, taken under `stream`.
    Shoot {
        stream: StreamId,
        developed: Developed,
    },
    /// The last frame the window `app_id` showed, alone.
    ShootWindow {
        app_id: String,
        developed: DevelopedWindow,
    },
    /// The next frame browser window `id` draws, alone.
    ShootBrowserWindow {
        id: String,
        developed: DevelopedWindow,
    },
}

/// Starts and stops streams. Cheap to clone, and usable from any thread.
#[derive(Clone)]
pub struct Casting {
    requests: Sender<Request>,
    next: Arc<AtomicU64>,
}

impl Casting {
    /// A handle that queues requests to the Wayland thread.
    pub fn new(requests: Sender<Request>) -> Self {
        Self {
            requests,
            next: Arc::new(AtomicU64::new(1)),
        }
    }

    /// Starts a stream of `source`, or of `part` of a window's frame.
    /// `listener` makes the stream's listener from its id, before the stream
    /// can end; the listener hears `Ready` with the node, then `Ended` once.
    pub fn start(
        &self,
        source: Source,
        part: Option<Rect>,
        cursor: CursorMode,
        listener: impl FnOnce(StreamId) -> Listener,
    ) -> StreamId {
        self.start_at_most(source, part, None, cursor, listener)
    }

    /// [`Casting::start`], with no sound: the stream names no sound node,
    /// whatever its source plays.
    pub fn start_silent(
        &self,
        source: Source,
        part: Option<Rect>,
        cursor: CursorMode,
        listener: impl FnOnce(StreamId) -> Listener,
    ) -> StreamId {
        self.begin(source, part, None, cursor, true, listener)
    }

    /// [`Casting::start`], with a monitor or region scaled down to at most
    /// `most_pixels` when it has more.
    pub fn start_at_most(
        &self,
        source: Source,
        part: Option<Rect>,
        most_pixels: Option<u64>,
        cursor: CursorMode,
        listener: impl FnOnce(StreamId) -> Listener,
    ) -> StreamId {
        self.begin(source, part, most_pixels, cursor, false, listener)
    }

    fn begin(
        &self,
        source: Source,
        part: Option<Rect>,
        most_pixels: Option<u64>,
        cursor: CursorMode,
        silent: bool,
        listener: impl FnOnce(StreamId) -> Listener,
    ) -> StreamId {
        let stream = StreamId(self.next.fetch_add(1, Ordering::Relaxed));
        self.send(Request::Start {
            stream,
            source,
            part,
            most_pixels,
            cursor,
            consumer: Consumer::Pipewire,
            silent,
            listener: listener(stream),
        });
        stream
    }

    /// Starts a stream of `source` for a Wayland capture client. Its
    /// requests go to the queue the streams were made with for clients.
    pub fn start_for_client(&self, source: Source, cursor: CursorMode) -> StreamId {
        let stream = StreamId(self.next.fetch_add(1, Ordering::Relaxed));
        self.send(Request::Start {
            stream,
            source,
            part: None,
            most_pixels: None,
            cursor,
            consumer: Consumer::Client,
            silent: true,
            listener: Box::new(|_| {}),
        });
        stream
    }

    /// Stops `stream`. Its listener hears `Ended(Stopped)`, unless it had
    /// already ended.
    pub fn stop(&self, stream: StreamId) {
        self.send(Request::Stop { stream });
    }

    /// What can be cast now: the windows, in the order they opened, then the
    /// monitors. A region is any rectangle, so none is listed.
    pub fn list(&self) -> Reply<Vec<Candidate>> {
        let (replier, listed) = reply();
        self.send(Request::List { reply: replier });
        listed
    }

    /// Takes one frame of the whole desk. `developed` hears it, or why
    /// there is none.
    pub fn shoot(&self, developed: Developed) {
        let stream = StreamId(self.next.fetch_add(1, Ordering::Relaxed));
        self.send(Request::Shoot { stream, developed });
    }

    /// Takes the last frame window `app_id` showed. `developed` hears it, or
    /// why there is none.
    pub fn shoot_window(&self, app_id: String, developed: DevelopedWindow) {
        self.send(Request::ShootWindow { app_id, developed });
    }

    /// Takes the next frame browser window `id` draws, without what the shell
    /// draws over it. `developed` hears it, or why there is none.
    pub fn shoot_browser_window(&self, id: String, developed: DevelopedWindow) {
        self.send(Request::ShootBrowserWindow { id, developed });
    }

    fn send(&self, request: Request) {
        self.requests
            .send(request)
            .expect("the Wayland thread outlives every casting handle");
    }
}

impl Source {
    /// A monitor named `spec`, or the region `spec` spells as
    /// `<x>,<y>,<width>x<height>` in logical pixels.
    pub fn desk(spec: &str) -> Source {
        let region = || {
            let (x, rest) = spec.split_once(',')?;
            let (y, size) = rest.split_once(',')?;
            let (width, height) = size.split_once('x')?;
            Some(Region {
                position: (x.parse().ok()?, y.parse().ok()?),
                size: (width.parse().ok()?, height.parse().ok()?),
            })
        };
        region().map_or_else(|| Source::Monitor(spec.to_string()), Source::Region)
    }
}

#[cfg(test)]
mod tests {
    use super::{Heard, Region, Source};

    #[test]
    fn a_node_is_named_by_its_source() {
        assert_eq!(Heard::Everything.node_name(), "domicile-sound-desk");
        assert_eq!(
            Heard::Window {
                id: "app 3/x".into(),
                process: 1
            }
            .node_name(),
            "domicile-sound-window-app_3_x"
        );
    }

    #[test]
    fn a_desk_source_is_a_region_when_it_spells_one_and_a_monitor_otherwise() {
        assert_eq!(
            Source::desk("1800,-20,240x100"),
            Source::Region(Region {
                position: (1800, -20),
                size: (240, 100),
            })
        );
        assert_eq!(Source::desk("drm-2"), Source::Monitor("drm-2".into()));
        assert_eq!(Source::desk("1,2,3"), Source::Monitor("1,2,3".into()));
    }
}

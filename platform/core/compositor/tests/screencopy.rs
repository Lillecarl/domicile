//! Wayland capture tools copy a monitor from a cast of it, which keeps its
//! display capture running between frames.
//!
//! No engine runs, so `DOMICILE_CAST_TEST_PATTERN` stands in for its display
//! captures: every pixel is one color. `grim` copies through
//! `ext-image-copy-capture-v1` from 1.5 and `zwlr_screencopy_manager_v1`
//! before it, so the client here checks both protocols itself.

mod running;

use std::fs::File;
use std::os::fd::{AsFd as _, FromRawFd as _, OwnedFd};
use std::os::unix::fs::FileExt as _;
use std::os::unix::net::UnixStream;
use std::process::Stdio;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use domicile_protocol::{ChromeMessage, CursorImage, HostMessage};
use test_client::{BUBBLE_GROWN, POPUP_COLOR};
use wayland_client::protocol::{
    wl_buffer, wl_output, wl_pointer, wl_registry, wl_seat, wl_shm, wl_shm_pool,
};
use wayland_client::{Connection, Dispatch, EventQueue, QueueHandle, WEnum};
use wayland_protocols::ext::foreign_toplevel_list::v1::client::{
    ext_foreign_toplevel_handle_v1::{self, ExtForeignToplevelHandleV1},
    ext_foreign_toplevel_list_v1::{self, ExtForeignToplevelListV1},
};
use wayland_protocols::ext::image_capture_source::v1::client::{
    ext_foreign_toplevel_image_capture_source_manager_v1::ExtForeignToplevelImageCaptureSourceManagerV1,
    ext_image_capture_source_v1::ExtImageCaptureSourceV1,
    ext_output_image_capture_source_manager_v1::ExtOutputImageCaptureSourceManagerV1,
};
use wayland_protocols::ext::image_copy_capture::v1::client::{
    ext_image_copy_capture_cursor_session_v1::{self, ExtImageCopyCaptureCursorSessionV1},
    ext_image_copy_capture_frame_v1::{self, ExtImageCopyCaptureFrameV1, FailureReason},
    ext_image_copy_capture_manager_v1::{ExtImageCopyCaptureManagerV1, Options},
    ext_image_copy_capture_session_v1::{self, ExtImageCopyCaptureSessionV1},
};
use wayland_protocols_wlr::screencopy::v1::client::{
    zwlr_screencopy_frame_v1::{self, ZwlrScreencopyFrameV1},
    zwlr_screencopy_manager_v1::ZwlrScreencopyManagerV1,
};

use crate::running::Compositor;

/// One 320x240 monitor at twice the density.
const DENSE_DISPLAY: &str = r#"
{ "output": { "displays": [{ "name": "only", "size": [320, 240], "scale": 2 }] } }
"#;

/// The test pattern's color, as red, green and blue.
const PATTERN: [u8; 3] = [96, 64, 32];

fn started() -> Compositor {
    Compositor::started_with_env(DENSE_DISPLAY, None, &[("DOMICILE_CAST_TEST_PATTERN", "1")])
}

/// `grim` saves the monitor at its density, in the display capture's pixels.
#[test]
fn grim_saves_the_monitor_from_the_display_capture() {
    let compositor = started();

    let grim = compositor
        .command("grim")
        .arg("-")
        // The protocol trace, for when it fails.
        .env("WAYLAND_DEBUG", "1")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .expect("grim starts; it is in `nix develop .#full`");
    let trace = uncolored(&String::from_utf8_lossy(&grim.stderr));
    assert!(
        grim.status.success(),
        "grim failed; it said:\n{trace}\nThe compositor said:\n{}",
        compositor.complaint()
    );

    let decoder = png::Decoder::new(std::io::Cursor::new(grim.stdout));
    let mut reader = decoder.read_info().expect("grim wrote a PNG");
    let mut pixels = vec![0; reader.output_buffer_size().expect("a size")];
    let info = reader.next_frame(&mut pixels).expect("the PNG decodes");
    assert_eq!((info.width, info.height), (640, 480));
    let channels = info.line_size / info.width as usize;
    let center = (240 * info.width as usize + 320) * channels;
    assert_eq!(pixels[center..center + 3], PATTERN);
}

/// A `zwlr_screencopy_manager_v1` client copies a region of the monitor, cut
/// at its edge, at the monitor's density.
#[test]
fn a_wlr_screencopy_client_copies_a_region_of_the_monitor() {
    let compositor = started();
    let (mut queue, mut copier) = connected(&compositor, 3);
    let handle = queue.handle();

    let manager = copier.wlr.clone().expect("zwlr_screencopy_manager_v1");
    // Logical pixels: 300..320 across and 200..240 down, past the edge.
    manager.capture_output_region(0, copier.output(), 300, 200, 50, 100, &handle, ());
    while !copier.described {
        queue
            .blocking_dispatch(&mut copier)
            .expect("the frame described");
    }
    let (width, height, stride) = *copier.offers.first().expect("an shm buffer offered");
    assert_eq!((width, height), (40, 80), "20x40 logical pixels at 2x");
    assert_eq!(stride, width * 4);
    let (buffer, memory) = copier.buffer((width, height), &handle);
    copier
        .wlr_frame
        .clone()
        .expect("the frame")
        .copy_with_damage(&buffer);

    assert_eq!(
        copier.outcome(&mut queue),
        Outcome::Ready,
        "the compositor said:\n{}",
        compositor.complaint()
    );
    assert_eq!(copier.damage, Some((0, 0, 40, 80)));
    assert_eq!(center(&memory, (width, height)), PATTERN);
}

/// A client bound before version 3 is offered one buffer, with no
/// `buffer_done`, and copies into it. One bound at version 1 gets no `flags`.
/// `grim` 1.4 binds version 1.
#[test]
fn a_wlr_screencopy_client_before_version_3_is_offered_one_buffer() {
    let compositor = started();
    for version in [1, 2] {
        let (mut queue, mut copier) = connected(&compositor, version);
        let handle = queue.handle();

        let manager = copier.wlr.clone().expect("zwlr_screencopy_manager_v1");
        manager.capture_output(0, copier.output(), &handle, ());
        // Such a client waits for `buffer`; nothing says the list is done.
        while copier.offers.is_empty() {
            queue
                .blocking_dispatch(&mut copier)
                .expect("the frame described");
        }
        queue.roundtrip(&mut copier).expect("nothing more");
        assert_eq!(
            copier.offers,
            [(640, 480, 640 * 4)],
            "version {version} is offered one buffer"
        );
        assert!(!copier.described, "version {version} has no buffer_done");
        let (buffer, memory) = copier.buffer((640, 480), &handle);
        let frame = copier.wlr_frame.clone().expect("the frame");
        if version == 1 {
            frame.copy(&buffer);
        } else {
            frame.copy_with_damage(&buffer);
        }

        assert_eq!(
            copier.outcome(&mut queue),
            Outcome::Ready,
            "version {version}; the compositor said:\n{}",
            compositor.complaint()
        );
        assert_eq!(center(&memory, (640, 480)), PATTERN);
        assert_eq!(copier.flagged, version >= 2, "version {version}'s flags");
    }
}

/// A version 3 client is offered one shm buffer and at most one dmabuf,
/// each sent once as the protocol says, before `buffer_done`. `wf-recorder`
/// 0.6 copies on every `buffer` event: a second one makes its second copy a
/// protocol error.
#[test]
fn a_wlr_screencopy_client_at_version_3_is_offered_each_buffer_type_once() {
    let compositor = started();
    let (mut queue, mut copier) = connected(&compositor, 3);
    let handle = queue.handle();

    let manager = copier.wlr.clone().expect("zwlr_screencopy_manager_v1");
    manager.capture_output(0, copier.output(), &handle, ());
    while !copier.described {
        queue
            .blocking_dispatch(&mut copier)
            .expect("the frame described");
    }
    assert_eq!(copier.offers, [(640, 480, 640 * 4)], "one shm buffer");
    assert!(
        copier.dmabuf_offers <= 1,
        "{} dmabufs",
        copier.dmabuf_offers
    );
}

/// An ext capture copies into a buffer the session offered, and fails into
/// one it did not. After the monitor changes size, the session offers the new
/// size, and a buffer of the old one fails.
#[test]
fn an_ext_capture_session_offers_the_monitors_size_and_follows_it() {
    let compositor = started();
    let (mut queue, mut copier) = connected(&compositor, 3);
    let handle = queue.handle();
    let sources = copier.sources.clone().expect("the output source manager");
    let manager = copier
        .ext
        .clone()
        .expect("ext_image_copy_capture_manager_v1");
    let source = sources.create_source(copier.output(), &handle, ());
    let session = manager.create_session(&source, Options::empty(), &handle, ());
    while copier.sizes.is_empty() {
        queue
            .blocking_dispatch(&mut copier)
            .expect("the session's constraints");
    }
    assert_eq!(copier.sizes, [(640, 480)]);
    assert_eq!(
        copier.formats,
        [wl_shm::Format::Xrgb8888, wl_shm::Format::Argb8888]
    );

    let (small, _) = copier.buffer((320, 240), &handle);
    let frame = session.create_frame(&handle, ());
    frame.attach_buffer(&small);
    frame.capture();
    assert_eq!(
        copier.outcome(&mut queue),
        Outcome::Failed(FailureReason::BufferConstraints)
    );
    frame.destroy();

    let (fitting, memory) = copier.buffer((640, 480), &handle);
    let frame = session.create_frame(&handle, ());
    frame.attach_buffer(&fitting);
    frame.capture();
    assert_eq!(
        copier.outcome(&mut queue),
        Outcome::Ready,
        "the compositor said:\n{}",
        compositor.complaint()
    );
    assert_eq!(center(&memory, (640, 480)), PATTERN);
    frame.destroy();

    compositor.reconfigure(&DENSE_DISPLAY.replace("[320, 240]", "[400, 300]"));
    while copier.mode != Some((800, 600)) {
        queue.blocking_dispatch(&mut copier).expect("the new mode");
    }
    let frame = session.create_frame(&handle, ());
    frame.attach_buffer(&fitting);
    frame.capture();
    assert_eq!(
        copier.outcome(&mut queue),
        Outcome::Failed(FailureReason::BufferConstraints)
    );
    assert_eq!(copier.sizes, [(640, 480), (800, 600)]);
}

/// An ext session's frames follow one another from its cast: the first is
/// damaged whole, and each later one is ready once the monitor draws again.
#[test]
fn an_ext_session_captures_frame_after_frame() {
    let compositor = started();
    let (mut queue, mut copier) = connected(&compositor, 3);
    let handle = queue.handle();
    let source = copier
        .sources
        .clone()
        .expect("the output source manager")
        .create_source(copier.output(), &handle, ());
    let session = copier
        .ext
        .clone()
        .expect("ext_image_copy_capture_manager_v1")
        .create_session(&source, Options::empty(), &handle, ());
    while copier.sizes.is_empty() {
        queue
            .blocking_dispatch(&mut copier)
            .expect("the session's constraints");
    }
    let (buffer, memory) = copier.buffer((640, 480), &handle);

    for nth in 0..3 {
        copier.ext_damage.clear();
        let frame = session.create_frame(&handle, ());
        frame.attach_buffer(&buffer);
        frame.capture();
        assert_eq!(
            copier.outcome(&mut queue),
            Outcome::Ready,
            "frame {nth}; the compositor said:\n{}",
            compositor.complaint()
        );
        assert!(!copier.ext_damage.is_empty(), "frame {nth} is damaged");
        frame.destroy();
    }
    assert_eq!(center(&memory, (640, 480)), PATTERN);
}

/// A client may make a buffer per frame. The cast lets go of each one it
/// destroys, and still fills the one lent since.
#[test]
fn an_ext_session_captures_into_a_new_buffer_each_frame() {
    let compositor = started();
    let (mut queue, mut copier) = connected(&compositor, 3);
    let handle = queue.handle();
    let source = copier
        .sources
        .clone()
        .expect("the output source manager")
        .create_source(copier.output(), &handle, ());
    let session = copier
        .ext
        .clone()
        .expect("ext_image_copy_capture_manager_v1")
        .create_session(&source, Options::empty(), &handle, ());
    while copier.sizes.is_empty() {
        queue
            .blocking_dispatch(&mut copier)
            .expect("the session's constraints");
    }

    let mut last: Option<wl_buffer::WlBuffer> = None;
    for nth in 0..3 {
        let (buffer, memory) = copier.buffer((640, 480), &handle);
        let frame = session.create_frame(&handle, ());
        frame.attach_buffer(&buffer);
        frame.capture();
        if let Some(last) = last.replace(buffer) {
            last.destroy();
        }
        assert_eq!(
            copier.outcome(&mut queue),
            Outcome::Ready,
            "frame {nth}; the compositor said:\n{}",
            compositor.complaint()
        );
        assert_eq!(center(&memory, (640, 480)), PATTERN);
        frame.destroy();
    }
    compositor.wait_for_log_times("a capture's buffer went", 2);
}

/// A `zwlr_screencopy_manager_v1` client's frames of a monitor copy one
/// after another, `copy` at once and `copy_with_damage` once there is damage.
#[test]
fn a_wlr_screencopy_client_copies_frame_after_frame() {
    let compositor = started();
    let (mut queue, mut copier) = connected(&compositor, 3);
    let handle = queue.handle();
    let manager = copier.wlr.clone().expect("zwlr_screencopy_manager_v1");
    let (buffer, memory) = copier.buffer((640, 480), &handle);

    for nth in 0..4 {
        copier.described = false;
        manager.capture_output(0, copier.output(), &handle, ());
        while !copier.described {
            queue
                .blocking_dispatch(&mut copier)
                .expect("the frame described");
        }
        let frame = copier.wlr_frame.clone().expect("the frame");
        if nth % 2 == 0 {
            frame.copy(&buffer);
        } else {
            frame.copy_with_damage(&buffer);
        }
        assert_eq!(
            copier.outcome(&mut queue),
            Outcome::Ready,
            "frame {nth}; the compositor said:\n{}",
            compositor.complaint()
        );
        frame.destroy();
    }
    assert_eq!(center(&memory, (640, 480)), PATTERN);
}

/// A client that asks for a frame and goes without copying it does not keep
/// its cast, and one slow to copy keeps its own.
#[test]
fn a_wlr_screencopy_client_that_never_copies_does_not_keep_its_cast() {
    let compositor = started();
    let described = || {
        let (mut queue, mut copier) = connected(&compositor, 3);
        let manager = copier.wlr.clone().expect("zwlr_screencopy_manager_v1");
        manager.capture_output(0, copier.output(), &queue.handle(), ());
        while !copier.described {
            queue
                .blocking_dispatch(&mut copier)
                .expect("the frame described");
        }
        (queue, copier)
    };

    // Asked first, so its cast has idled as long once the other's ends.
    let (mut queue, mut slow) = described();
    drop(described());
    compositor.wait_for_log("a Wayland capture client's cast ended");

    let (buffer, _memory) = slow.buffer((640, 480), &queue.handle());
    slow.wlr_frame.clone().expect("the frame").copy(&buffer);
    assert_eq!(slow.outcome(&mut queue), Outcome::Ready);
}

/// The shell is told a window's identifier on the list, so it can name the
/// window to a capture tool.
#[test]
fn the_shell_is_told_the_identifier_a_window_is_listed_under() {
    let compositor = started();
    let mut chrome = compositor.chrome();
    let _client = compositor.client("name-me");
    let told = match chrome
        .wait_for(|message| matches!(message, HostMessage::AppAppeared { .. }))
        .expect("the window appeared")
    {
        HostMessage::AppAppeared { toplevel_id, .. } => toplevel_id,
        _ => unreachable!("waited for an AppAppeared"),
    };
    let (mut queue, mut copier) = connected(&compositor, 3);
    while copier.identifiers.is_empty() {
        queue
            .blocking_dispatch(&mut copier)
            .expect("the window listed");
    }

    assert_eq!(copier.identifiers, vec![told]);
}

/// A window is listed as a foreign toplevel, and a session of it captures
/// the window alone.
#[test]
fn a_listed_window_is_captured_alone() {
    let compositor = started();
    let mut chrome = compositor.chrome();
    let _client = compositor.client("capture-me");
    chrome
        .wait_for(|message| matches!(message, HostMessage::AppAppeared { .. }))
        .expect("the window appeared");
    let (mut queue, mut copier) = connected(&compositor, 3);
    let handle = queue.handle();
    let session = copier.window_session(&mut queue, "capture-me");
    let size = copier.sizes[0];

    let (buffer, memory) = copier.buffer(size, &handle);
    let frame = session.create_frame(&handle, ());
    frame.attach_buffer(&buffer);
    frame.capture();
    assert_eq!(
        copier.outcome(&mut queue),
        Outcome::Ready,
        "the compositor said:\n{}",
        compositor.complaint()
    );
    assert_ne!(
        center(&memory, size),
        PATTERN,
        "the window's pixels, not the monitor's"
    );
}

/// A capture of a window shows its subsurfaces where its frames draw them.
/// Without an engine a cast shows only the frames committed since it started,
/// so the bubble keeps committing.
#[test]
fn a_captured_window_shows_its_subsurfaces() {
    let compositor = started();
    let mut chrome = compositor.chrome();
    let _client = compositor.client_with("bubble-me", &["--redrawn-bubble"]);
    chrome
        .wait_for(|message| matches!(message, HostMessage::AppAppeared { .. }))
        .expect("the window appeared");
    let (mut queue, mut copier) = connected(&compositor, 3);
    let handle = queue.handle();
    let session = copier.window_session(&mut queue, "bubble-me");
    let size = copier.sizes[0];
    let (x, y, _, _) = BUBBLE_GROWN;
    let [_, red, green, blue] = POPUP_COLOR.to_be_bytes();

    // The window draws before its bubble does.
    let shown = (0..100).any(|_| {
        let (buffer, memory) = copier.buffer(size, &handle);
        let frame = session.create_frame(&handle, ());
        frame.attach_buffer(&buffer);
        frame.capture();
        assert_eq!(
            copier.outcome(&mut queue),
            Outcome::Ready,
            "the compositor said:\n{}",
            compositor.complaint()
        );
        frame.destroy();
        // The window draws two pixels a point on this monitor.
        let at = |x: i32, y: i32| pixel(&memory, size, (x as u32 * 2, y as u32 * 2));
        at(x + 5, y + 5) == [red, green, blue] && at(x - 5, y - 5) != [red, green, blue]
    });

    assert!(shown, "the compositor said:\n{}", compositor.complaint());
}

/// A cursor session of a monitor follows the pointer over it in the monitor's
/// pixels, and its capture session copies the pointer's image at the
/// monitor's density.
#[test]
fn a_cursor_session_follows_the_pointer_over_its_monitor() {
    let compositor = started();
    let mut chrome = compositor.chrome();
    let (mut queue, mut copier) = connected(&compositor, 3);
    let handle = queue.handle();
    let source = copier
        .sources
        .clone()
        .expect("the output source manager")
        .create_source(copier.output(), &handle, ());
    let pointer = copier
        .seat
        .clone()
        .expect("a seat")
        .get_pointer(&handle, ());
    let cursor = copier
        .ext
        .clone()
        .expect("ext_image_copy_capture_manager_v1")
        .create_pointer_cursor_session(&source, &pointer, &handle, ());
    let session = cursor.get_capture_session(&handle, ());

    // Two by two at one pixel a logical pixel, hotspot in its corner.
    let image = CursorImage {
        size: (2, 2),
        hotspot: (1, 1),
        scale: 1.0,
        bgra: STANDARD.encode([10, 20, 30, 255].repeat(4)),
    };
    chrome
        .say(&ChromeMessage::DeskCursor { image: Some(image) })
        .expect("the pointer's image");
    chrome
        .say(&ChromeMessage::DeskPointer {
            at: Some((10.0, 20.0)),
            windows: Vec::new(),
        })
        .expect("the pointer moved");
    while copier.cursor_at.is_none() || copier.sizes.is_empty() {
        queue.blocking_dispatch(&mut copier).expect("the pointer");
    }
    assert!(copier.cursor_entered);
    assert_eq!(copier.cursor_at, Some((20, 40)), "at the monitor's 2x");
    assert_eq!(copier.hotspot, Some((2, 2)));
    assert_eq!(copier.sizes.last(), Some(&(4, 4)));

    let (buffer, memory) = copier.buffer((4, 4), &handle);
    let frame = session.create_frame(&handle, ());
    frame.attach_buffer(&buffer);
    frame.capture();
    assert_eq!(
        copier.outcome(&mut queue),
        Outcome::Ready,
        "the compositor said:\n{}",
        compositor.complaint()
    );
    assert_eq!(center(&memory, (4, 4)), [30, 20, 10]);

    chrome
        .say(&ChromeMessage::DeskPointer {
            at: None,
            windows: Vec::new(),
        })
        .expect("the pointer left");
    while copier.cursor_entered {
        queue
            .blocking_dispatch(&mut copier)
            .expect("the pointer left");
    }
}

/// How a copy ended.
#[derive(Debug, PartialEq)]
enum Outcome {
    Ready,
    Failed(FailureReason),
}

/// A client's globals and what its capture objects were told.
#[derive(Default)]
struct Copier {
    wlr: Option<ZwlrScreencopyManagerV1>,
    ext: Option<ExtImageCopyCaptureManagerV1>,
    sources: Option<ExtOutputImageCaptureSourceManagerV1>,
    output: Option<wl_output::WlOutput>,
    shm: Option<wl_shm::WlShm>,
    seat: Option<wl_seat::WlSeat>,
    window_sources: Option<ExtForeignToplevelImageCaptureSourceManagerV1>,
    /// Each listed window, with its title.
    toplevels: Vec<(ExtForeignToplevelHandleV1, String)>,
    /// Each listed window's identifier, in the order they arrived.
    identifiers: Vec<String>,
    cursor_entered: bool,
    cursor_at: Option<(i32, i32)>,
    hotspot: Option<(i32, i32)>,
    /// The output's current mode, in pixels.
    mode: Option<(i32, i32)>,
    /// The `zwlr_screencopy_manager_v1` version to bind.
    wlr_version: u32,
    wlr_frame: Option<ZwlrScreencopyFrameV1>,
    /// Each shm buffer the wlr frame offered: width, height and stride.
    offers: Vec<(u32, u32, u32)>,
    /// How many `linux_dmabuf` events the wlr frame sent.
    dmabuf_offers: usize,
    described: bool,
    /// Whether the wlr frame sent `flags`.
    flagged: bool,
    damage: Option<(u32, u32, u32, u32)>,
    /// Each buffer size an ext session offered, in order.
    sizes: Vec<(u32, u32)>,
    formats: Vec<wl_shm::Format>,
    /// The damage the ext frame reported.
    ext_damage: Vec<(i32, i32, i32, i32)>,
    outcome: Option<Outcome>,
}

/// A client of `compositor`'s apps' display, with its globals bound, at
/// `wlr_version` for `zwlr_screencopy_manager_v1`, and its output described.
fn connected(compositor: &Compositor, wlr_version: u32) -> (EventQueue<Copier>, Copier) {
    let socket = UnixStream::connect(compositor.scratch_file(compositor.wayland_display()))
        .expect("the apps' display takes a connection");
    let connection = Connection::from_socket(socket).expect("a Wayland connection");
    let mut queue = connection.new_event_queue();
    connection.display().get_registry(&queue.handle(), ());
    let mut copier = Copier {
        wlr_version,
        ..Copier::default()
    };
    queue.roundtrip(&mut copier).expect("globals listed");
    queue.roundtrip(&mut copier).expect("the output described");
    (queue, copier)
}

impl Copier {
    fn output(&self) -> &wl_output::WlOutput {
        self.output.as_ref().expect("a wl_output")
    }

    /// An `argb8888` shm buffer of `size`, and its memory.
    fn buffer(
        &self,
        size: (u32, u32),
        handle: &QueueHandle<Self>,
    ) -> (wl_buffer::WlBuffer, OwnedFd) {
        let (width, height) = (size.0 as i32, size.1 as i32);
        let length = width * 4 * height;
        let memory = memory(length as u64);
        let pool =
            self.shm
                .as_ref()
                .expect("wl_shm")
                .create_pool(memory.as_fd(), length, handle, ());
        let buffer = pool.create_buffer(
            0,
            width,
            height,
            width * 4,
            wl_shm::Format::Argb8888,
            handle,
            (),
        );
        pool.destroy();
        (buffer, memory)
    }

    /// A capture session of the window titled `title`, once it is listed and
    /// the session has said a size.
    fn window_session(
        &mut self,
        queue: &mut EventQueue<Self>,
        title: &str,
    ) -> ExtImageCopyCaptureSessionV1 {
        let handle = queue.handle();
        let toplevel = loop {
            let listed = self.toplevels.iter().find(|(_, each)| each == title);
            if let Some((toplevel, _)) = listed {
                break toplevel.clone();
            }
            queue.blocking_dispatch(self).expect("the window listed");
        };
        let source = self
            .window_sources
            .clone()
            .expect("ext_foreign_toplevel_image_capture_source_manager_v1")
            .create_source(&toplevel, &handle, ());
        let session = self
            .ext
            .clone()
            .expect("ext_image_copy_capture_manager_v1")
            .create_session(&source, Options::empty(), &handle, ());
        while self.sizes.is_empty() {
            queue
                .blocking_dispatch(self)
                .expect("the session's constraints");
        }
        session
    }

    /// How the pending copy ends, waiting for it.
    fn outcome(&mut self, queue: &mut EventQueue<Self>) -> Outcome {
        while self.outcome.is_none() {
            queue.blocking_dispatch(self).expect("the copy ended");
        }
        self.outcome.take().expect("checked above")
    }
}

/// The red, green and blue of the center pixel of an `argb8888` buffer of
/// `size` in `memory`.
fn center(memory: &OwnedFd, size: (u32, u32)) -> [u8; 3] {
    pixel(memory, size, (size.0 / 2, size.1 / 2))
}

/// The red, green and blue of the pixel at `(x, y)` of an `argb8888` buffer of
/// `size` in `memory`.
fn pixel(memory: &OwnedFd, size: (u32, u32), (x, y): (u32, u32)) -> [u8; 3] {
    let mut pixel = [0; 4];
    File::from(memory.try_clone().expect("a duplicate"))
        .read_exact_at(&mut pixel, u64::from((y * size.0 + x) * 4))
        .expect("the copied pixels read back");
    let [blue, green, red, _] = pixel;
    [red, green, blue]
}

impl Dispatch<wl_registry::WlRegistry, ()> for Copier {
    fn event(
        copier: &mut Self,
        registry: &wl_registry::WlRegistry,
        event: wl_registry::Event,
        _: &(),
        _: &Connection,
        handle: &QueueHandle<Self>,
    ) {
        if let wl_registry::Event::Global {
            name, interface, ..
        } = event
        {
            match interface.as_str() {
                "zwlr_screencopy_manager_v1" => {
                    copier.wlr = Some(registry.bind(name, copier.wlr_version, handle, ()));
                }
                "ext_image_copy_capture_manager_v1" => {
                    copier.ext = Some(registry.bind(name, 1, handle, ()));
                }
                "ext_output_image_capture_source_manager_v1" => {
                    copier.sources = Some(registry.bind(name, 1, handle, ()));
                }
                "wl_output" => copier.output = Some(registry.bind(name, 4, handle, ())),
                "wl_shm" => copier.shm = Some(registry.bind(name, 1, handle, ())),
                "wl_seat" => copier.seat = Some(registry.bind(name, 1, handle, ())),
                "ext_foreign_toplevel_list_v1" => {
                    let _: ExtForeignToplevelListV1 = registry.bind(name, 1, handle, ());
                }
                "ext_foreign_toplevel_image_capture_source_manager_v1" => {
                    copier.window_sources = Some(registry.bind(name, 1, handle, ()));
                }
                _ => {}
            }
        }
    }
}

impl Dispatch<wl_output::WlOutput, ()> for Copier {
    fn event(
        copier: &mut Self,
        _: &wl_output::WlOutput,
        event: wl_output::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        if let wl_output::Event::Mode { width, height, .. } = event {
            copier.mode = Some((width, height));
        }
    }
}

impl Dispatch<ZwlrScreencopyFrameV1, ()> for Copier {
    fn event(
        copier: &mut Self,
        frame: &ZwlrScreencopyFrameV1,
        event: zwlr_screencopy_frame_v1::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        copier.wlr_frame = Some(frame.clone());
        match event {
            zwlr_screencopy_frame_v1::Event::Buffer {
                width,
                height,
                stride,
                ..
            } => copier.offers.push((width, height, stride)),
            zwlr_screencopy_frame_v1::Event::LinuxDmabuf { .. } => copier.dmabuf_offers += 1,
            zwlr_screencopy_frame_v1::Event::BufferDone => copier.described = true,
            zwlr_screencopy_frame_v1::Event::Flags { .. } => copier.flagged = true,
            zwlr_screencopy_frame_v1::Event::Damage {
                x,
                y,
                width,
                height,
            } => copier.damage = Some((x, y, width, height)),
            zwlr_screencopy_frame_v1::Event::Ready { .. } => copier.outcome = Some(Outcome::Ready),
            zwlr_screencopy_frame_v1::Event::Failed => {
                copier.outcome = Some(Outcome::Failed(FailureReason::Unknown));
            }
            _ => {}
        }
    }
}

impl Dispatch<ExtImageCopyCaptureSessionV1, ()> for Copier {
    fn event(
        copier: &mut Self,
        _: &ExtImageCopyCaptureSessionV1,
        event: ext_image_copy_capture_session_v1::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        match event {
            ext_image_copy_capture_session_v1::Event::BufferSize { width, height } => {
                copier.sizes.push((width, height));
                copier.formats.clear();
            }
            ext_image_copy_capture_session_v1::Event::ShmFormat {
                format: WEnum::Value(format),
            } => copier.formats.push(format),
            _ => {}
        }
    }
}

impl Dispatch<ExtImageCopyCaptureFrameV1, ()> for Copier {
    fn event(
        copier: &mut Self,
        _: &ExtImageCopyCaptureFrameV1,
        event: ext_image_copy_capture_frame_v1::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        match event {
            ext_image_copy_capture_frame_v1::Event::Ready => copier.outcome = Some(Outcome::Ready),
            ext_image_copy_capture_frame_v1::Event::Damage {
                x,
                y,
                width,
                height,
            } => copier.ext_damage.push((x, y, width, height)),
            ext_image_copy_capture_frame_v1::Event::Failed {
                reason: WEnum::Value(reason),
            } => copier.outcome = Some(Outcome::Failed(reason)),
            _ => {}
        }
    }
}

impl Dispatch<ExtForeignToplevelListV1, ()> for Copier {
    fn event(
        copier: &mut Self,
        _: &ExtForeignToplevelListV1,
        event: ext_foreign_toplevel_list_v1::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        if let ext_foreign_toplevel_list_v1::Event::Toplevel { toplevel } = event {
            copier.toplevels.push((toplevel, String::new()));
        }
    }

    wayland_client::event_created_child!(Copier, ExtForeignToplevelListV1, [
        ext_foreign_toplevel_list_v1::EVT_TOPLEVEL_OPCODE => (ExtForeignToplevelHandleV1, ()),
    ]);
}

impl Dispatch<ExtForeignToplevelHandleV1, ()> for Copier {
    fn event(
        copier: &mut Self,
        toplevel: &ExtForeignToplevelHandleV1,
        event: ext_foreign_toplevel_handle_v1::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        match event {
            ext_foreign_toplevel_handle_v1::Event::Title { title } => {
                for (listed, named) in &mut copier.toplevels {
                    if listed == toplevel {
                        *named = title.clone();
                    }
                }
            }
            ext_foreign_toplevel_handle_v1::Event::Identifier { identifier } => {
                copier.identifiers.push(identifier);
            }
            _ => {}
        }
    }
}

impl Dispatch<ExtImageCopyCaptureCursorSessionV1, ()> for Copier {
    fn event(
        copier: &mut Self,
        _: &ExtImageCopyCaptureCursorSessionV1,
        event: ext_image_copy_capture_cursor_session_v1::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        match event {
            ext_image_copy_capture_cursor_session_v1::Event::Enter => copier.cursor_entered = true,
            ext_image_copy_capture_cursor_session_v1::Event::Leave => {
                copier.cursor_entered = false;
            }
            ext_image_copy_capture_cursor_session_v1::Event::Position { x, y } => {
                copier.cursor_at = Some((x, y));
            }
            ext_image_copy_capture_cursor_session_v1::Event::Hotspot { x, y } => {
                copier.hotspot = Some((x, y));
            }
            _ => {}
        }
    }
}

/// Objects that send this test nothing it reads.
macro_rules! ignored {
    ($($interface:ty),*) => {
        $(impl Dispatch<$interface, ()> for Copier {
            fn event(
                _: &mut Self,
                _: &$interface,
                _: <$interface as wayland_client::Proxy>::Event,
                _: &(),
                _: &Connection,
                _: &QueueHandle<Self>,
            ) {
            }
        })*
    };
}

ignored!(
    ZwlrScreencopyManagerV1,
    ExtImageCopyCaptureManagerV1,
    ExtOutputImageCaptureSourceManagerV1,
    ExtImageCaptureSourceV1,
    wl_shm::WlShm,
    wl_shm_pool::WlShmPool,
    wl_buffer::WlBuffer,
    wl_seat::WlSeat,
    wl_pointer::WlPointer,
    ExtForeignToplevelImageCaptureSourceManagerV1
);

/// Shared memory `length` bytes long.
fn memory(length: u64) -> OwnedFd {
    // SAFETY: a fresh memfd, owned here.
    let fd = unsafe { libc::memfd_create(c"screencopy".as_ptr(), 0) };
    assert!(fd >= 0, "a memfd");
    // SAFETY: `fd` is open and owned by nothing else.
    let fd = unsafe { OwnedFd::from_raw_fd(fd) };
    File::from(fd.try_clone().expect("a duplicate"))
        .set_len(length)
        .expect("sized");
    fd
}

/// `said` without its terminal color codes, which libwayland's trace has.
fn uncolored(said: &str) -> String {
    let mut plain = String::new();
    let mut characters = said.chars();
    while let Some(character) = characters.next() {
        if character == '\u{1b}' {
            characters.by_ref().find(|&ending| ending == 'm');
        } else {
            plain.push(character);
        }
    }
    plain
}

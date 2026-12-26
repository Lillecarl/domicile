//! The compositor's own graphics: the driver it loads to take a client's
//! buffer, which a desktop with no native window has no use for.

mod misbehaving;
mod running;

use std::time::{Duration, Instant};

use crate::misbehaving::{memory, Client};
use crate::running::Compositor;

const ONE_DISPLAY: &str = r#"
{ "output": { "displays": [{ "name": "left", "size": [1920, 1080] }] } }
"#;

const PATIENCE: Duration = Duration::from_secs(20);

/// `DRM_FORMAT_ARGB8888`.
const ARGB8888: u32 = 0x3432_5241;

/// Whether the compositor has the graphics driver's front end loaded.
fn draws(compositor: &Compositor) -> bool {
    std::fs::read_to_string(format!("/proc/{}/maps", compositor.pid()))
        .expect("the compositor runs")
        .contains("libEGL")
}

/// An empty desktop offers clients the GPU without keeping its driver loaded,
/// and the first buffer drawn there loads it.
#[test]
fn the_driver_loads_with_the_first_buffer_a_client_draws_on_the_gpu() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut client = Client::with_everything(&compositor.wayland_socket(), PATIENCE);
    let dmabuf = client.one("zwp_linux_dmabuf_v1").expect("dmabufs");
    assert!(!draws(&compositor), "nothing has been drawn on the GPU yet");

    let params = client.call(dmabuf, "create_params", |_| {}).expect("sent");
    let params = client.known(params).expect("just made");
    client
        .call(params, "add", |body| {
            body.fds.push(memory(16 * 64));
            // The plane, its offset and stride, and the linear modifier.
            body.uint(0).uint(0).uint(64).uint(0).uint(0);
        })
        .expect("the plane is sent");
    client
        .call(params, "create", |body| {
            body.int(16).int(16).uint(ARGB8888).uint(0);
        })
        .expect("the request is sent");

    let until = Instant::now() + PATIENCE;
    while !draws(&compositor) {
        assert!(
            Instant::now() < until,
            "the buffer never reached the driver:\n{}",
            compositor.complaint()
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// The desktop starts without its windows, and the log says why.
#[test]
fn a_desktop_whose_driver_does_not_load_starts_and_says_so() {
    let compositor = Compositor::started_with_env(
        ONE_DISPLAY,
        None,
        &[("__EGL_VENDOR_LIBRARY_FILENAMES", "/nonexistent")],
    );

    compositor.wait_for_log("no EGL renderer");
}

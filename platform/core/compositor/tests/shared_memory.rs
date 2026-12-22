//! Shared memory a client gets wrong costs that client alone.

mod raw;
mod running;

use crate::raw::Raw;
use crate::running::Compositor;

const ONE_DISPLAY: &str = r#"
{ "output": { "displays": [{ "name": "left", "size": [1920, 1080] }] } }
"#;

/// `wl_shm.error.invalid_fd`.
const INVALID_FD: u32 = 2;

/// A pool resized to nothing disconnects its client, and the others go on.
#[test]
fn a_pool_resized_to_nothing_disconnects_only_its_client() {
    let compositor = Compositor::started_with(ONE_DISPLAY);
    let mut other = Raw::connected(&compositor);
    let mut client = Raw::connected(&compositor);

    client.pool(4096).resize(0);

    assert!(client.try_roundtrip().is_err());
    assert_eq!(client.protocol_error(), Some(INVALID_FD));
    other.roundtrip();
}

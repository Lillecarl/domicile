//! `wp_single_pixel_buffer_v1`: a client's buffer of one color. It is shown as
//! a frame of one pixel that the window's viewport stretches, copied the way
//! an shm frame is (see `crate::shm_upload`), from its four bytes instead of
//! a pool.

use smithay::backend::allocator::Fourcc;
use smithay::backend::renderer::gles::{GlesError, GlesRenderer, GlesTexture};
use smithay::backend::renderer::ImportMem as _;
use smithay::reexports::wayland_server::protocol::wl_buffer;
use smithay::wayland::single_pixel_buffer::get_single_pixel_buffer;

use crate::uploads::Shape;

/// A single-pixel buffer's color: one premultiplied `Argb8888` pixel, in
/// memory order (B, G, R, A), as an shm client draws it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SinglePixel([u8; 4]);

impl SinglePixel {
    /// The frame it is shown as.
    pub const SHAPE: Shape = Shape {
        width: 1,
        height: 1,
        fourcc: Fourcc::Argb8888 as u32,
    };

    /// `buffer`'s color, if it is a single-pixel buffer.
    pub fn of(buffer: &wl_buffer::WlBuffer) -> Option<SinglePixel> {
        get_single_pixel_buffer(buffer)
            .ok()
            .map(|pixel| SinglePixel::from_rgba(pixel.rgba8888()))
    }

    /// From Smithay's `rgba8888`. The protocol's channels are premultiplied
    /// already, as `Argb8888`'s are.
    fn from_rgba([r, g, b, a]: [u8; 4]) -> SinglePixel {
        SinglePixel([b, g, r, a])
    }

    /// The pixel, as a frame in memory holds it.
    pub fn bytes(&self) -> &[u8; 4] {
        &self.0
    }

    /// The pixel as a texture, to copy into a GPU buffer.
    pub fn import(&self, renderer: &mut GlesRenderer) -> Result<GlesTexture, GlesError> {
        renderer.import_memory(&self.0, Fourcc::Argb8888, (1, 1).into(), false)
    }
}

#[cfg(test)]
mod tests {
    use smithay::backend::allocator::Fourcc;
    use smithay::utils::Size;

    use crate::dmabuf_import::headless_renderer;
    use crate::shm_upload::tests::copied_back;

    use super::SinglePixel;

    #[test]
    fn the_color_is_laid_out_as_an_shm_client_draws_it() {
        let orange = SinglePixel::from_rgba([0xff, 0x80, 0x00, 0xff]);

        assert_eq!(orange.bytes(), &[0x00, 0x80, 0xff, 0xff]);
    }

    #[test]
    fn a_translucent_color_reaches_the_gpu_buffer_as_it_is() {
        let (mut renderer, _) = headless_renderer().expect("EGL: llvmpipe will do");
        // Premultiplied: half-transparent orange.
        let pixel = SinglePixel::from_rgba([0x80, 0x40, 0x00, 0x80]);
        let texture = pixel.import(&mut renderer).expect("the pixel imports");

        let copied = copied_back(
            &mut renderer,
            &texture,
            Size::from((1, 1)),
            Fourcc::Argb8888,
        );

        assert_eq!(copied, pixel.bytes());
    }
}

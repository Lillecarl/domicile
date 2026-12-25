//! Keeps a source's frame and draws it into stream buffers.
//!
//! Thin glue over Smithay's GLES renderer, which needs a GPU; the decisions
//! live in the modules beside it. Shm frames in `Argb8888` or `Xrgb8888` are
//! kept on the CPU, so a desktop without EGL still casts them.

use std::os::fd::OwnedFd;
use std::ptr::NonNull;

use smithay::backend::allocator::Fourcc;
use smithay::backend::egl::fence::EGLFence;
use smithay::backend::renderer::gles::{
    Capability, GlesError, GlesMapping, GlesRenderer, GlesTexture,
};
use smithay::backend::renderer::{
    Bind, Color32F, ExportMem as _, Frame, ImportDma as _, ImportMem as _, ImportMemWl as _,
    Offscreen as _, Renderer as _, Texture as _,
};
use smithay::reexports::wayland_server::protocol::{wl_buffer::WlBuffer, wl_shm};
use smithay::utils::{Physical, Rectangle, Size, Transform};
use smithay::wayland::dmabuf::get_dmabuf;
use smithay::wayland::shm::with_buffer_contents;
use thiserror::Error;

use crate::buffer_transform::{crop_in_buffer, upright_size, Sampled};
use crate::casting::cursor::{Plan, Sprite};
use crate::casting::pacing::within;
use crate::single_pixel::SinglePixel;
use domicile_casting::Rect;

/// A window's last frame, kept after its buffer is released.
pub enum Snapshot {
    /// A copy of an shm frame, rows packed with no padding.
    Pixels {
        bytes: Vec<u8>,
        stride: usize,
        alpha: bool,
        size: (u32, u32),
    },
    /// A frame on the GPU: an uploaded shm frame, or the client's dmabuf.
    Texture(GlesTexture),
}

impl Snapshot {
    /// In the buffer's own pixels.
    pub fn size(&self) -> (u32, u32) {
        match self {
            Snapshot::Pixels { size, .. } => *size,
            Snapshot::Texture(texture) => (texture.width(), texture.height()),
        }
    }
}

/// Part of a stream frame: `from` of `snapshot`, in its pixels, drawn over
/// `to`, in the stream's, turned upright by `transform`.
pub struct Layer<'a> {
    pub snapshot: &'a Snapshot,
    pub from: Rect,
    pub to: Rect,
    /// The buffer's `wl_surface.set_buffer_transform`.
    pub transform: Transform,
}

impl<'a> Layer<'a> {
    /// `sampled` of `snapshot`, upright over `to`.
    pub fn placed(snapshot: &'a Snapshot, sampled: Sampled, to: Rect) -> Self {
        Self {
            snapshot,
            from: sampled.crop,
            to,
            transform: sampled.transform,
        }
    }

    /// What of the layer falls in `part` of the stream, placed relative to
    /// `part`, or `None` if none of it does.
    pub fn cut(self, part: Rect) -> Option<Self> {
        let visible = within(self.to, part)?;
        let (from_width, from_height) =
            upright_size((self.from.2 as u32, self.from.3 as u32), self.transform);
        let (left, across) = sampled_span(
            (visible.0 + part.0 - self.to.0, visible.2),
            self.to.2,
            from_width,
        );
        let (top, down) = sampled_span(
            (visible.1 + part.1 - self.to.1, visible.3),
            self.to.3,
            from_height,
        );
        let (x, y, width, height) = crop_in_buffer(
            (left, top, across, down),
            (from_width, from_height),
            self.transform,
        );
        Some(Self {
            from: (self.from.0 + x, self.from.1 + y, width, height),
            to: visible,
            ..self
        })
    }
}

/// The pixels, of `from` of them drawn over `to`, that show in `shown`, a start
/// and a length inside `to`.
///
/// Both edges round outward: the span stays inside `from` and holds a pixel.
/// Rounding the start and the length could leave either untrue.
fn sampled_span(shown: (i32, i32), to: i32, from: u32) -> (i32, i32) {
    let (start, end) = (i64::from(shown.0), i64::from(shown.0) + i64::from(shown.1));
    let (to, from) = (i64::from(to), i64::from(from));
    let first = start * from / to;
    let last = (end * from + to - 1) / to;
    (first as i32, (last - first) as i32)
}

/// Why a frame could not be kept or filled.
#[derive(Debug, Error)]
pub enum FillError {
    #[error("the frame needs the GPU, and there is no EGL renderer")]
    NoGpu,
    #[error("the window's buffer is not shm, a single pixel or a dmabuf")]
    NotABuffer,
    #[error("the GPU would not draw the frame: {0}")]
    Gles(#[from] GlesError),
    #[error("the wait for the GPU to draw the frame was interrupted")]
    Interrupted,
    #[error("a captured frame is in DRM format {0:#x}, which streams do not read")]
    Format(u32),
    #[error("a captured frame's shared memory would not map: {0}")]
    Map(std::io::Error),
    #[error("a captured frame's dmabuf is malformed")]
    Dmabuf,
}

/// Keeps `buffer`'s frame.
pub fn snapshot(
    buffer: &WlBuffer,
    renderer: Option<&mut GlesRenderer>,
) -> Result<Snapshot, FillError> {
    let pixels = with_buffer_contents(buffer, |pool, length, data| {
        let alpha = match data.format {
            wl_shm::Format::Argb8888 => true,
            wl_shm::Format::Xrgb8888 => false,
            _ => return None,
        };
        let (width, height) = (data.width as usize, data.height as usize);
        let row = width * 4;
        // SAFETY: Smithay maps the pool for the length it passes.
        let pool = unsafe { std::slice::from_raw_parts(pool, length) };
        let bytes = (0..height)
            .flat_map(|y| {
                let from = data.offset as usize + y * data.stride as usize;
                &pool[from..from + row]
            })
            .copied()
            .collect();
        Some(Snapshot::Pixels {
            bytes,
            stride: row,
            alpha,
            size: (width as u32, height as u32),
        })
    });
    match pixels {
        Ok(Some(pixels)) => Ok(pixels),
        // Another shm format: the GPU converts it.
        Ok(None) => Ok(Snapshot::Texture(
            renderer
                .ok_or(FillError::NoGpu)?
                .import_shm_buffer(buffer, None, &[])?,
        )),
        Err(_) => match SinglePixel::of(buffer) {
            Some(pixel) => Ok(Snapshot::Pixels {
                bytes: pixel.bytes().to_vec(),
                stride: pixel.bytes().len(),
                alpha: true,
                size: (SinglePixel::SHAPE.width, SinglePixel::SHAPE.height),
            }),
            None => {
                let dmabuf = get_dmabuf(buffer).map_err(|_| FillError::NotABuffer)?;
                Ok(Snapshot::Texture(
                    renderer
                        .ok_or(FillError::NoGpu)?
                        .import_dmabuf(dmabuf, None)?,
                ))
            }
        },
    }
}

/// Draws `layers` into a frame `size` big and reads it into `target`, rows
/// `stride` bytes apart.
///
/// Waits for the GPU and copies here, for a screenshot. A stream's frame goes
/// through [`start_reading`].
pub fn read_drawn(
    renderer: &mut GlesRenderer,
    layers: &[Layer],
    size: (u32, u32),
    target: &mut [u8],
    stride: usize,
) -> Result<(), FillError> {
    let landing = read(renderer, layers, size, Plan::Nothing, &Sprite::hidden())?;
    let pixels = renderer.map_texture(&landing)?;
    let row = size.0 as usize * 4;
    for (y, from) in pixels.chunks_exact(row).enumerate() {
        target[y * stride..y * stride + row].copy_from_slice(from);
    }
    Ok(())
}

/// Asks the GPU to draw `layers`, and the pointer if `cursor` embeds it, into
/// a frame `size` big and read it, without waiting.
///
/// Returns what the frame lands in, and the fence that signals once it has,
/// when [`Landed::map`] will not wait. `None` when the driver makes none, and
/// mapping waits instead.
pub fn start_reading(
    renderer: &mut GlesRenderer,
    layers: &[Layer],
    size: (u32, u32),
    cursor: Plan,
    sprite: &Sprite,
) -> Result<(GlesMapping, Option<OwnedFd>), FillError> {
    let landing = read(renderer, layers, size, cursor, sprite)?;
    let display = renderer.egl_context().display().clone();
    let fences = renderer.capabilities().contains(&Capability::ExportFence)
        && EGLFence::supports_importing(&display);
    if !fences {
        return Ok((landing, None));
    }
    // The fence `draw` returns covers the draw, not the read after it.
    let fence = renderer.with_context(|gl| {
        let fence = EGLFence::create(&display)?;
        // A fence has no fd until its commands are flushed.
        // SAFETY: the context is current.
        unsafe { gl.Flush() };
        fence.export()
    })?;
    if let Err(why) = &fence {
        tracing::error!(%why, "no fence for a cast frame; waiting for the GPU instead");
    }
    Ok((landing, fence.ok()))
}

/// Draws `layers` and the pointer into a frame `size` big, and reads it into
/// a pixel buffer, packed rows top first.
///
/// Draws into a texture of its own: a dmabuf GLES imports as
/// `GL_TEXTURE_EXTERNAL_OES` cannot back the framebuffer a read needs, and
/// Smithay does not say which ones it imported that way.
fn read(
    renderer: &mut GlesRenderer,
    layers: &[Layer],
    size: (u32, u32),
    cursor: Plan,
    sprite: &Sprite,
) -> Result<GlesMapping, FillError> {
    let whole = Rectangle::from_size(Size::from((size.0 as i32, size.1 as i32)));
    let drawn: GlesTexture = renderer.create_buffer(Fourcc::Argb8888, whole.size)?;
    // The read waits for the draw on the GPU, so its fence is not needed.
    draw(renderer, layers, &drawn, size, cursor, sprite)?;
    // Rows come back top first: `draw` drew upright into a texture that is
    // not y-inverted.
    Ok(renderer.copy_texture(&drawn, whole, Fourcc::Argb8888)?)
}

/// A frame read off the GPU, mapped for any thread to copy from.
///
/// The renderer unmaps it at its next frame after this drops, so the renderer
/// must outlive it.
pub struct Landed {
    pixels: NonNull<[u8]>,
    /// Keeps `pixels` mapped.
    _mapping: GlesMapping,
}

// SAFETY: the pixels are only read, and stay mapped until `_mapping` drops,
// which only sends the renderer a message.
unsafe impl Send for Landed {}

impl Landed {
    /// Maps `landing`, waiting for the GPU if its fence has not signaled.
    pub fn map(renderer: &mut GlesRenderer, landing: GlesMapping) -> Result<Self, FillError> {
        let pixels = NonNull::from(renderer.map_texture(&landing)?);
        Ok(Self {
            pixels,
            _mapping: landing,
        })
    }
}

impl AsRef<[u8]> for Landed {
    fn as_ref(&self) -> &[u8] {
        // SAFETY: mapped for as long as `self` lives.
        unsafe { self.pixels.as_ref() }
    }
}

/// Draws `layers` over `target`, `size` big and cleared, and the pointer if
/// `cursor` embeds it.
///
/// Returns the fence that signals when the draw lands. A driver without
/// native fences is waited on here instead.
pub fn draw<T: Clone>(
    renderer: &mut GlesRenderer,
    layers: &[Layer],
    target: &T,
    size: (u32, u32),
    cursor: Plan,
    sprite: &Sprite,
) -> Result<Option<OwnedFd>, FillError>
where
    GlesRenderer: Bind<T>,
{
    let textures = layers
        .iter()
        .map(|layer| texture_of(renderer, layer.snapshot))
        .collect::<Result<Vec<_>, _>>()?;
    let arrow = match cursor {
        Plan::Embed { at } => Some((
            renderer.import_memory(
                &sprite.pixels,
                Fourcc::Argb8888,
                Size::from((sprite.size.0 as i32, sprite.size.1 as i32)),
                false,
            )?,
            at,
        )),
        Plan::Nothing | Plan::Metadata { .. } => None,
    };
    let mut target = target.clone();
    let size: Size<i32, Physical> = Size::from((size.0 as i32, size.1 as i32));
    let whole = Rectangle::from_size(size);
    let mut framebuffer = renderer.bind(&mut target)?;
    let mut frame = renderer.render(&mut framebuffer, size, Transform::Normal)?;
    frame.clear(Color32F::TRANSPARENT, &[whole])?;
    for (layer, texture) in layers.iter().zip(&textures) {
        let source = Rectangle::new(
            (f64::from(layer.from.0), f64::from(layer.from.1)).into(),
            (f64::from(layer.from.2), f64::from(layer.from.3)).into(),
        );
        let place = Rectangle::new(
            (layer.to.0, layer.to.1).into(),
            (layer.to.2, layer.to.3).into(),
        );
        Frame::render_texture_from_to(
            &mut frame,
            texture,
            source,
            place,
            // Damage is relative to `place`.
            &[Rectangle::from_size(place.size)],
            &[],
            // Smithay's GLES frame turns the texture by the inverse of the
            // transform it is given; `a_turned_frame_is_drawn_upright` says
            // which way.
            layer.transform.invert(),
            1.0,
        )?;
    }
    if let Some((arrow, at)) = &arrow {
        let (width, height) = (sprite.size.0 as i32, sprite.size.1 as i32);
        let place = Rectangle::new(
            (at.0 - sprite.hotspot.0, at.1 - sprite.hotspot.1).into(),
            (width, height).into(),
        );
        Frame::render_texture_from_to(
            &mut frame,
            arrow,
            Rectangle::from_size((f64::from(width), f64::from(height)).into()),
            place,
            &[Rectangle::from_size(place.size)],
            &[],
            Transform::Normal,
            1.0,
        )?;
    }
    let sync = frame.finish()?;
    drop(framebuffer);
    match sync.export() {
        Some(fence) => Ok(Some(fence)),
        None => {
            sync.wait().map_err(|_| FillError::Interrupted)?;
            Ok(None)
        }
    }
}

/// `snapshot` as a texture, uploading a frame kept on the CPU.
fn texture_of(renderer: &mut GlesRenderer, snapshot: &Snapshot) -> Result<GlesTexture, FillError> {
    match snapshot {
        Snapshot::Pixels {
            bytes, alpha, size, ..
        } => Ok(renderer.import_memory(
            bytes,
            if *alpha {
                Fourcc::Argb8888
            } else {
                Fourcc::Xrgb8888
            },
            Size::from((size.0 as i32, size.1 as i32)),
            false,
        )?),
        Snapshot::Texture(texture) => Ok(texture.clone()),
    }
}

#[cfg(test)]
mod tests {
    use smithay::backend::renderer::gles::ffi;

    use super::*;
    use crate::casting::cursor::arrow;
    use crate::dmabuf_import::test_renderer;

    /// Four opaque pixels in `Argb8888` byte order, one color per corner, so
    /// a flip on either axis changes the result.
    const CORNERS: [u8; 16] = [
        0, 0, 255, 255, // top left: red
        0, 255, 0, 255, // top right: green
        255, 0, 0, 255, // bottom left: blue
        255, 255, 255, 255, // bottom right: white
    ];

    /// [`CORNERS`], kept on the CPU.
    fn corners() -> Snapshot {
        Snapshot::Pixels {
            bytes: CORNERS.to_vec(),
            stride: 8,
            alpha: true,
            size: (2, 2),
        }
    }

    /// All of a `size` buffer drawn over `to`, cut to `part`: what is sampled
    /// and where it is drawn.
    fn cut(size: (u32, u32), to: Rect, part: Rect) -> Option<(Rect, Rect)> {
        let snapshot = Snapshot::Pixels {
            bytes: Vec::new(),
            stride: size.0 as usize * 4,
            alpha: true,
            size,
        };
        Layer {
            snapshot: &snapshot,
            from: (0, 0, size.0 as i32, size.1 as i32),
            to,
            transform: Transform::Normal,
        }
        .cut(part)
        .map(|layer| (layer.from, layer.to))
    }

    #[test]
    fn a_scaled_layer_cut_at_the_top_left_samples_inside_its_buffer() {
        assert_eq!(
            cut((5, 5), (-5, -5, 10, 10), (0, 0, 10, 10)),
            Some(((2, 2, 3, 3), (0, 0, 5, 5)))
        );
    }

    #[test]
    fn a_pixel_stretched_past_the_edge_is_sampled_whole() {
        assert_eq!(
            cut((1, 1), (-60, -60, 100, 100), (0, 0, 100, 100)),
            Some(((0, 0, 1, 1), (0, 0, 40, 40)))
        );
    }

    /// Reads `crop` of `texture` into `target`, rows `stride` bytes apart.
    fn read_back(
        renderer: &mut GlesRenderer,
        texture: &GlesTexture,
        crop: Rect,
        target: &mut [u8],
        stride: usize,
    ) -> Result<(), FillError> {
        let snapshot = Snapshot::Texture(texture.clone());
        let layer = Layer {
            snapshot: &snapshot,
            from: crop,
            to: (0, 0, crop.2, crop.3),
            transform: Transform::Normal,
        };
        read_drawn(
            renderer,
            &[layer],
            (crop.2 as u32, crop.3 as u32),
            target,
            stride,
        )
    }

    #[test]
    fn a_texture_reads_back_the_right_way_up() {
        let mut renderer = test_renderer();
        let texture = renderer
            .import_memory(&CORNERS, Fourcc::Argb8888, Size::from((2, 2)), false)
            .expect("the pixels import");
        let mut target = [0; 16];

        read_back(&mut renderer, &texture, (0, 0, 2, 2), &mut target, 8).expect("read back");

        assert_eq!(target, CORNERS);
    }

    /// A texture that cannot back a framebuffer, as a dmabuf imported as
    /// `GL_TEXTURE_EXTERNAL_OES` cannot, still reads back.
    #[test]
    fn a_texture_that_cannot_be_drawn_into_reads_back() {
        let mut renderer = test_renderer();
        // Luminance is not color-renderable in GLES.
        let id = renderer
            .with_context(|gl| {
                let mut id = 0;
                // SAFETY: the context is current, and the pixels outlive the
                // upload.
                unsafe {
                    gl.GenTextures(1, &mut id);
                    gl.BindTexture(ffi::TEXTURE_2D, id);
                    gl.TexImage2D(
                        ffi::TEXTURE_2D,
                        0,
                        ffi::LUMINANCE as i32,
                        2,
                        1,
                        0,
                        ffi::LUMINANCE,
                        ffi::UNSIGNED_BYTE,
                        [10u8, 20].as_ptr().cast(),
                    );
                    gl.BindTexture(ffi::TEXTURE_2D, 0);
                }
                id
            })
            .expect("the context is current");
        // SAFETY: `id` is the texture made above, and the renderer owns it
        // from here. Smithay has no shader for luminance; its `RGBA` one
        // samples it the same.
        let texture = unsafe {
            GlesTexture::from_raw(&renderer, Some(ffi::RGBA), true, id, Size::from((2, 1)))
        };
        let mut target = [0; 8];

        read_back(&mut renderer, &texture, (0, 0, 2, 1), &mut target, 8).expect("read back");

        assert_eq!(target, [10, 10, 10, 255, 20, 20, 20, 255]);
    }

    /// [`CORNERS`] drawn a quarter turn counterclockwise: the upright frame's
    /// top row is the buffer's right column.
    #[test]
    fn a_turned_frame_is_drawn_upright() {
        let mut renderer = test_renderer();
        let snapshot = corners();
        let turned = Sampled {
            crop: (0, 0, 2, 2),
            transform: Transform::_90,
        };
        let target: GlesTexture = renderer
            .create_buffer(Fourcc::Argb8888, Size::from((2, 2)))
            .expect("a texture to draw into");

        draw(
            &mut renderer,
            &[Layer::placed(&snapshot, turned, (0, 0, 2, 2))],
            &target,
            (2, 2),
            Plan::Nothing,
            &arrow(),
        )
        .expect("drawn");

        let mut drawn = [0; 16];
        read_back(&mut renderer, &target, (0, 0, 2, 2), &mut drawn, 8).expect("read back");
        let [red, green, blue, white] = [0, 1, 2, 3].map(|corner| &CORNERS[corner * 4..][..4]);
        assert_eq!(drawn, [green, white, red, blue].concat()[..]);
    }

    /// A layer and the arrow placed away from the frame's corner are drawn
    /// where they are placed.
    #[test]
    fn a_layer_and_the_arrow_away_from_the_corner_are_drawn() {
        let mut renderer = test_renderer();
        let snapshot = corners();
        let layer = Layer {
            snapshot: &snapshot,
            from: (0, 0, 2, 2),
            to: (30, 0, 2, 2),
            transform: Transform::Normal,
        };
        let target: GlesTexture = renderer
            .create_buffer(Fourcc::Argb8888, Size::from((32, 32)))
            .expect("a texture to draw into");

        draw(
            &mut renderer,
            &[layer],
            &target,
            (32, 32),
            Plan::Embed { at: (20, 10) },
            &arrow(),
        )
        .expect("drawn");

        let mut drawn = [0; 32 * 32 * 4];
        read_back(&mut renderer, &target, (0, 0, 32, 32), &mut drawn, 32 * 4).expect("read back");
        let pixel = |x: usize, y: usize| &drawn[(y * 32 + x) * 4..][..4];
        assert_eq!(pixel(30, 0), &CORNERS[..4], "the layer's top left");
        // The arrow's tip is black, and white below its outline.
        assert_eq!(pixel(20, 10), [0, 0, 0, 255]);
        assert_eq!(pixel(21, 12), [255, 255, 255, 255]);
    }

    /// A stream's frame is read whole: clear where no layer is, with the
    /// pointer over it.
    #[test]
    fn a_frame_read_for_a_stream_has_the_pointer_and_is_clear_past_its_layers() {
        let mut renderer = test_renderer();
        let snapshot = corners();
        let layer = Layer {
            snapshot: &snapshot,
            from: (0, 0, 2, 2),
            to: (0, 0, 2, 2),
            transform: Transform::Normal,
        };

        let (landing, _) = start_reading(
            &mut renderer,
            &[layer],
            (32, 32),
            Plan::Embed { at: (20, 10) },
            &arrow(),
        )
        .expect("the GPU reads");
        let landed = Landed::map(&mut renderer, landing).expect("it maps");

        let pixels = landed.as_ref();
        assert_eq!(pixels.len(), 32 * 32 * 4);
        let pixel = |x: usize, y: usize| &pixels[(y * 32 + x) * 4..][..4];
        assert_eq!(pixel(1, 0), &CORNERS[4..8], "the layer");
        assert_eq!(pixel(20, 10), [0, 0, 0, 255], "the pointer's tip");
        assert_eq!(pixel(31, 31), [0; 4], "no layer");
    }
}

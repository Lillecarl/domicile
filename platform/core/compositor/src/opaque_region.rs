//! Whether a client declared its whole window opaque
//! (`wl_surface.set_opaque_region`), so the engine draws it opaque though its
//! buffer has alpha.
//!
//! Blended, a window's quad hides nothing, and viz draws the page's tiles
//! under it on every frame it changes. Measured on an Arc A380 at 2560x1440
//! (2026-12-01): a kitty window, ARGB with an opaque region, was drawn three
//! times a frame, and the engine's GPU time per update was ten times niri's.

use smithay::reexports::wayland_server::protocol::wl_surface::WlSurface;
use smithay::utils::{Logical, Rectangle};
use smithay::wayland::compositor::{
    with_states, RectangleKind, RegionAttributes, SurfaceAttributes,
};

/// Whether `surface`'s committed opaque region covers its window, at a
/// `size`-sized surface. See [`covers_window`].
pub fn declared_opaque(
    surface: &WlSurface,
    geometry: Option<(i32, i32, i32, i32)>,
    size: (u32, u32),
) -> bool {
    with_states(surface, |states| {
        let mut attributes = states.cached_state.get::<SurfaceAttributes>();
        covers_window(attributes.current().opaque_region.as_ref(), geometry, size)
    })
}

/// Whether `region` covers every point of the window on a `surface`-sized
/// surface, in surface-local logical coordinates.
///
/// The window is the `geometry` clipped to the surface, or the whole surface
/// without one, as `crate::window_geometry::crop` takes it. No region is no
/// opaque part.
fn covers_window(
    region: Option<&RegionAttributes>,
    geometry: Option<(i32, i32, i32, i32)>,
    surface: (u32, u32),
) -> bool {
    let Some(region) = region else {
        return false;
    };
    let size = (
        i32::try_from(surface.0).expect("a buffer's width fits wl_buffer's i32"),
        i32::try_from(surface.1).expect("a buffer's height fits wl_buffer's i32"),
    );
    let whole = Rectangle::<i32, Logical>::new((0, 0).into(), size.into());
    let window = geometry
        .map(|(x, y, width, height)| Rectangle::new((x, y).into(), (width, height).into()))
        .and_then(|geometry| geometry.intersection(whole))
        .unwrap_or(whole);
    if window.is_empty() {
        return false;
    }
    covers(region, window)
}

/// Whether `region` covers every point of `area`. Its rectangles apply in
/// order: a subtracted one takes back what earlier ones added.
fn covers(region: &RegionAttributes, area: Rectangle<i32, Logical>) -> bool {
    let mut opaque: Vec<Rectangle<i32, Logical>> = Vec::new();
    for (kind, rect) in &region.rects {
        match kind {
            RectangleKind::Add => opaque.push(*rect),
            RectangleKind::Subtract => {
                opaque = opaque
                    .into_iter()
                    .flat_map(|added| added.subtract_rect(*rect))
                    .collect();
            }
        }
    }
    area.subtract_rects(opaque)
        .into_iter()
        .all(|left| left.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A rectangle as `(x, y, width, height)`, added or subtracted.
    type Part = (RectangleKind, (i32, i32, i32, i32));

    fn region(rects: &[Part]) -> RegionAttributes {
        RegionAttributes {
            rects: rects
                .iter()
                .map(|(kind, (x, y, width, height))| {
                    (
                        *kind,
                        Rectangle::new((*x, *y).into(), (*width, *height).into()),
                    )
                })
                .collect(),
        }
    }

    #[test]
    fn no_region_is_not_opaque() {
        assert!(!covers_window(None, None, (100, 100)));
    }

    #[test]
    fn a_region_over_the_whole_surface_is_opaque() {
        let whole = region(&[(RectangleKind::Add, (0, 0, 100, 100))]);
        assert!(covers_window(Some(&whole), None, (100, 100)));
    }

    #[test]
    fn a_region_past_the_surface_still_covers_it() {
        // kitty and GTK declare the opaque region larger than the surface.
        let larger = region(&[(RectangleKind::Add, (0, 0, i32::MAX, i32::MAX))]);
        assert!(covers_window(Some(&larger), None, (1268, 1392)));
    }

    #[test]
    fn a_region_short_of_the_surface_is_not_opaque() {
        let short = region(&[(RectangleKind::Add, (0, 0, 100, 99))]);
        assert!(!covers_window(Some(&short), None, (100, 100)));
    }

    #[test]
    fn pieces_that_tile_the_surface_cover_it() {
        let halves = region(&[
            (RectangleKind::Add, (0, 0, 100, 50)),
            (RectangleKind::Add, (0, 50, 100, 50)),
        ]);
        assert!(covers_window(Some(&halves), None, (100, 100)));
    }

    #[test]
    fn a_subtracted_hole_makes_it_blend() {
        let holed = region(&[
            (RectangleKind::Add, (0, 0, 100, 100)),
            (RectangleKind::Subtract, (40, 40, 10, 10)),
        ]);
        assert!(!covers_window(Some(&holed), None, (100, 100)));
    }

    #[test]
    fn a_rectangle_added_after_a_hole_fills_it() {
        let filled = region(&[
            (RectangleKind::Add, (0, 0, 100, 100)),
            (RectangleKind::Subtract, (40, 40, 10, 10)),
            (RectangleKind::Add, (40, 40, 10, 10)),
        ]);
        assert!(covers_window(Some(&filled), None, (100, 100)));
    }

    #[test]
    fn only_the_window_inside_a_shadow_must_be_opaque() {
        // A client-drawn shadow 10 wide around a 100x100 window: the shadow is
        // translucent and cropped away, the window is opaque.
        let window = region(&[(RectangleKind::Add, (10, 10, 100, 100))]);
        assert!(covers_window(
            Some(&window),
            Some((10, 10, 100, 100)),
            (120, 120)
        ));
        assert!(!covers_window(Some(&window), None, (120, 120)));
    }

    #[test]
    fn rounded_corners_left_out_make_it_blend() {
        // GTK leaves its rounded top corners out of the region.
        let rounded = region(&[
            (RectangleKind::Add, (8, 0, 84, 8)),
            (RectangleKind::Add, (0, 8, 100, 92)),
        ]);
        assert!(!covers_window(Some(&rounded), None, (100, 100)));
    }
}

//! Finds what lies on the glass.
//!
//! The scanner's lid shows round it. What differs from the lid is grouped,
//! and each group whose outline is a box, such as a page or a photo, is one
//! thing. Text on paper as white as the lid is not: its outline has the lid's
//! color between the letters.

use std::collections::BTreeMap;

use super::filters::blurred;
use super::geometry::shrunk;
use super::Picture;
use crate::wire::Area;

/// The detail looked at. More finds no more.
const DPI: f64 = 75.0;
/// How far from the lid's color counts, of 65535.
const DIFFERENT: u16 = 4600;
/// The least a thing's side is, in inches.
const LEAST: f64 = 0.4;
/// How much of a box's outline must be there.
const OUTLINED: f64 = 0.7;
/// The least a stretch of outline is, in inches: more than a line of text is
/// tall.
const STRETCH: f64 = 0.25;
/// How far inside a box its outline is looked at, in inches: past a line
/// printed round text.
const INSIDE: f64 = 0.08;
/// The most a speck of dust is across once blurred, in inches: less than a
/// small digit is tall. Leaving out more would lose part of a page. The
/// glass's rim shows as a strip no wider.
const SPECK: f64 = 0.1;
/// How far, in pixels, a gap is closed over.
const GAP: usize = 3;

/// Each thing on `glass`, scanned at `dpi`, from the top down. Empty when
/// nothing tells it from the lid, or when more than dust lies outside the
/// boxes, as on a page as white as the lid with a photo printed on it.
pub fn things(glass: &Picture, dpi: f64) -> Vec<Area> {
    let side = glass.width.max(glass.height) as f64;
    let (small, scale) = shrunk(glass.clone(), Some((side * DPI / dpi).ceil() as u32));
    let differs = Mask::new(&blurred(&small, 0.8));
    let inch = dpi * scale;
    let speck = SPECK * inch;
    let least = LEAST * inch;
    let mut boxes: Vec<Tilted> = differs
        // Dust close to a page would widen its box.
        .without_specks(speck)
        .closed()
        .groups()
        .iter()
        .filter_map(|group| Tilted::round(&group.points()))
        .filter(|found| found.width.min(found.height) >= least)
        .filter(|found| {
            let inside = found.grown(-2.0 * INSIDE * inch);
            differs.outlines(&inside, (STRETCH * inch) as usize) >= OUTLINED
        })
        .collect();
    boxes.sort_by(|a, b| b.area().total_cmp(&a.area()));
    // A picture on a page is part of the page.
    let mut things: Vec<Tilted> = Vec::new();
    for found in boxes {
        if !things.iter().any(|thing| thing.holds(found.middle)) {
            things.push(found);
        }
    }
    if differs.closed().loses(&things, speck) {
        things.clear();
    }
    // Rows an inch deep, so two photos side by side go left to right.
    let row = |thing: &Tilted| ((thing.middle.1 - thing.height / 2.0) / inch).round();
    things.sort_by(|a, b| {
        row(a)
            .total_cmp(&row(b))
            .then(a.middle.0.total_cmp(&b.middle.0))
    });
    let (width, height) = (small.width as f64, small.height as f64);
    things
        .iter()
        .map(|thing| Area {
            x: (thing.middle.0 - thing.width / 2.0) / width,
            y: (thing.middle.1 - thing.height / 2.0) / height,
            width: thing.width / width,
            height: thing.height / height,
            angle: thing.angle.to_degrees(),
        })
        .collect()
}

type Point = (f64, f64);

/// The pixels that are not the lid.
struct Mask {
    width: usize,
    height: usize,
    set: Vec<bool>,
}

impl Mask {
    fn new(glass: &Picture) -> Self {
        let lid = lid(glass);
        let (width, height) = (glass.width, glass.height);
        Self {
            width,
            height,
            set: glass
                .samples
                .chunks_exact(glass.channels)
                .map(|pixel| {
                    pixel
                        .iter()
                        .zip(&lid)
                        .any(|(sample, lid)| sample.abs_diff(*lid) > DIFFERENT)
                })
                .collect(),
        }
    }

    /// With those within [`GAP`] of one too.
    fn closed(&self) -> Self {
        self.grown(1, 0).grown(0, 1)
    }

    fn at(&self, x: usize, y: usize) -> bool {
        self.set[y * self.width + x]
    }

    /// With [`GAP`] more pixels set each way across or down.
    fn grown(&self, across: usize, down: usize) -> Self {
        let near = |x: usize, y: usize| {
            (0..=GAP).any(|step| {
                let (over, under) = (across * step, down * step);
                (x >= over && y >= under && self.at(x - over, y - under))
                    || (x + over < self.width
                        && y + under < self.height
                        && self.at(x + over, y + under))
            })
        };
        Self {
            width: self.width,
            height: self.height,
            set: (0..self.width * self.height)
                .map(|index| near(index % self.width, index / self.width))
                .collect(),
        }
    }

    /// Its groups of touching pixels.
    fn groups(&self) -> Vec<Group> {
        let mut seen = vec![false; self.set.len()];
        let mut groups = Vec::new();
        for start in 0..self.set.len() {
            if self.set[start] && !seen[start] {
                seen[start] = true;
                let mut pixels = vec![(start % self.width, start / self.width)];
                let mut next = 0;
                while let Some(&(x, y)) = pixels.get(next) {
                    next += 1;
                    for (x, y) in [
                        (x.wrapping_sub(1), y),
                        (x + 1, y),
                        (x, y.wrapping_sub(1)),
                        (x, y + 1),
                    ] {
                        if x < self.width && y < self.height {
                            let index = y * self.width + x;
                            if self.set[index] && !seen[index] {
                                seen[index] = true;
                                pixels.push((x, y));
                            }
                        }
                    }
                }
                groups.push(Group { pixels });
            }
        }
        groups
    }

    /// Without the groups at most `speck` pixels across and down.
    fn without_specks(&self, speck: f64) -> Self {
        let mut set = vec![false; self.set.len()];
        for group in self.groups() {
            if group.size() > speck {
                for (x, y) in group.pixels {
                    set[y * self.width + x] = true;
                }
            }
        }
        Self { set, ..*self }
    }

    /// Whether more than a speck of a closed mask is outside `things`. The
    /// gaps closed over reach past a thing's edge. The glass's rim, a speck
    /// wide, is left out.
    fn loses(&self, things: &[Tilted], speck: f64) -> bool {
        let gap = GAP as f64;
        let things: Vec<Tilted> = things.iter().map(|thing| thing.grown(4.0 * gap)).collect();
        let rim = speck + gap;
        let across = rim..=self.width as f64 - rim;
        let down = rim..=self.height as f64 - rim;
        let outside = Self {
            set: (0..self.set.len())
                .map(|index| {
                    let (x, y) = (index % self.width, index / self.width);
                    let point = (x as f64 + 0.5, y as f64 + 0.5);
                    self.set[index]
                        && across.contains(&point.0)
                        && down.contains(&point.1)
                        && !things.iter().any(|thing| thing.holds(point))
                })
                .collect(),
            ..*self
        };
        outside
            .groups()
            .iter()
            .any(|group| group.size() - 2.0 * gap > speck)
    }

    /// The share of the outline of `found` in stretches at least `least`
    /// points long that are set. What lies off the glass counts: the thing
    /// goes on past it.
    fn outlines(&self, found: &Tilted, least: usize) -> f64 {
        let sides = found.sides();
        let there = |(x, y): &Point| {
            let (x, y) = (x.floor(), y.floor());
            x < 0.0
                || y < 0.0
                || x >= self.width as f64
                || y >= self.height as f64
                || self.at(x as usize, y as usize)
        };
        let long: usize = sides
            .iter()
            .flat_map(|side| side.chunk_by(|a, b| there(a) == there(b)))
            .filter(|stretch| stretch.len() >= least && there(&stretch[0]))
            .map(<[Point]>::len)
            .sum();
        long as f64 / sides.iter().map(Vec::len).sum::<usize>() as f64
    }
}

/// Touching pixels of a [`Mask`].
struct Group {
    pixels: Vec<(usize, usize)>,
}

impl Group {
    /// How many pixels it is across or down, whichever is more.
    fn size(&self) -> f64 {
        let (left, right) = ends(self.pixels.iter().map(|(x, _)| *x as f64));
        let (top, bottom) = ends(self.pixels.iter().map(|(_, y)| *y as f64));
        (right - left).max(bottom - top) + 1.0
    }

    /// The points round it: the ends of its rows.
    fn points(&self) -> Vec<Point> {
        let mut rows: BTreeMap<usize, (usize, usize)> = BTreeMap::new();
        for (x, y) in &self.pixels {
            let (left, right) = rows.entry(*y).or_insert((*x, *x));
            (*left, *right) = ((*left).min(*x), (*right).max(*x));
        }
        rows.into_iter()
            .flat_map(|(y, (left, right))| {
                let (top, bottom) = (y as f64, y as f64 + 1.0);
                let (left, right) = (left as f64, right as f64 + 1.0);
                [(left, top), (right, top), (left, bottom), (right, bottom)]
            })
            .collect()
    }
}

/// The lid's color: that of the corner across from where pages are laid.
fn lid(glass: &Picture) -> Vec<u16> {
    let side = (glass.width.min(glass.height) / 30).max(1);
    (0..glass.channels)
        .map(|channel| {
            let mut samples: Vec<u16> = (glass.height - side..glass.height)
                .flat_map(|y| (glass.width - side..glass.width).map(move |x| (x, y)))
                .map(|(x, y)| glass.pixel(x, y)[channel])
                .collect();
            let half = samples.len() / 2;
            *samples.select_nth_unstable(half).1
        })
        .collect()
}

/// A box turned about its middle by `angle` radians, clockwise.
struct Tilted {
    middle: Point,
    width: f64,
    height: f64,
    angle: f64,
}

impl Tilted {
    /// The smallest box round `points`, less the gap they were grown by.
    /// `None` for no more than that.
    fn round(points: &[Point]) -> Option<Self> {
        let hull = hull(points);
        let quarter = std::f64::consts::FRAC_PI_2;
        // One side of the smallest box lies along the hull.
        hull.iter()
            .zip(hull.iter().cycle().skip(1))
            .map(|(from, to)| (to.1 - from.1).atan2(to.0 - from.0))
            .map(|angle| angle - (angle / quarter).round() * quarter)
            .map(|angle| {
                let (sin, cos) = angle.sin_cos();
                let along = hull.iter().map(|(x, y)| x * cos + y * sin);
                let across = hull.iter().map(|(x, y)| y * cos - x * sin);
                let (left, right) = ends(along);
                let (top, bottom) = ends(across);
                let (u, v) = ((left + right) / 2.0, (top + bottom) / 2.0);
                let grown = 2.0 * GAP as f64;
                Self {
                    middle: (u * cos - v * sin, u * sin + v * cos),
                    width: right - left - grown,
                    height: bottom - top - grown,
                    angle,
                }
            })
            .filter(|found| found.width > 0.0 && found.height > 0.0)
            .min_by(|a, b| a.area().total_cmp(&b.area()))
    }

    /// With its sides `by` pixels longer.
    fn grown(&self, by: f64) -> Self {
        Self {
            width: self.width + by,
            height: self.height + by,
            ..*self
        }
    }

    fn area(&self) -> f64 {
        self.width * self.height
    }

    fn holds(&self, (x, y): Point) -> bool {
        let (sin, cos) = self.angle.sin_cos();
        let (x, y) = (x - self.middle.0, y - self.middle.1);
        (x * cos + y * sin).abs() * 2.0 <= self.width
            && (y * cos - x * sin).abs() * 2.0 <= self.height
    }

    /// Points along each of its four sides, a pixel or so apart.
    fn sides(&self) -> Vec<Vec<Point>> {
        let (sin, cos) = self.angle.sin_cos();
        let (across, down) = (self.width / 2.0, self.height / 2.0);
        let steps = |length: f64| {
            let count = length.ceil().max(1.0) as usize;
            (0..=count).map(move |step| length * (step as f64 / count as f64 - 0.5))
        };
        let placed = |x: f64, y: f64| {
            (
                self.middle.0 + x * cos - y * sin,
                self.middle.1 + x * sin + y * cos,
            )
        };
        let level = [-down, down].map(|y| steps(self.width).map(|x| placed(x, y)).collect());
        let upright = [-across, across].map(|x| steps(self.height).map(|y| placed(x, y)).collect());
        level.into_iter().chain(upright).collect()
    }
}

fn ends(values: impl Iterator<Item = f64>) -> (f64, f64) {
    values.fold(
        (f64::INFINITY, f64::NEG_INFINITY),
        |(least, most), value| (least.min(value), most.max(value)),
    )
}

/// The corners of the smallest convex shape round `points`, in order.
fn hull(points: &[Point]) -> Vec<Point> {
    let mut sorted = points.to_vec();
    sorted.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.total_cmp(&b.1)));
    let half = |points: &mut dyn Iterator<Item = &Point>| {
        let mut chain: Vec<Point> = Vec::new();
        for point in points {
            while let [.., before, last] = chain[..] {
                let turn = (last.0 - before.0) * (point.1 - before.1)
                    - (last.1 - before.1) * (point.0 - before.0);
                if turn > 0.0 {
                    break;
                }
                chain.pop();
            }
            chain.push(*point);
        }
        // The other half starts with it.
        chain.pop();
        chain
    };
    let mut hull = half(&mut sorted.iter());
    hull.extend(half(&mut sorted.iter().rev()));
    hull
}

#[cfg(test)]
mod tests {
    use super::*;

    const LID: u16 = 58_000;

    /// Glass 8 by 10 inches at 75 dpi, with `drawn` over the lid.
    fn glass(drawn: impl Fn(f64, f64) -> Option<u16> + Sync) -> Picture {
        Picture::made(600, 750, 1, |y, row| {
            for (x, sample) in row.iter_mut().enumerate() {
                *sample = drawn(x as f64 / 75.0, y as f64 / 75.0).unwrap_or(LID);
            }
        })
    }

    /// Whether the point is in a box of `size` inches about `middle`, turned
    /// by `degrees`.
    fn within(point: Point, middle: Point, size: Point, degrees: f64) -> bool {
        Tilted {
            middle,
            width: size.0,
            height: size.1,
            angle: degrees.to_radians(),
        }
        .holds(point)
    }

    #[track_caller]
    fn is_near(found: &Area, expected: [f64; 5]) {
        let inches = [
            (found.x + found.width / 2.0) * 8.0,
            (found.y + found.height / 2.0) * 10.0,
            found.width * 8.0,
            found.height * 10.0,
            found.angle,
        ];
        for (found, expected) in inches.iter().zip(expected) {
            assert!(
                (found - expected).abs() < 0.12,
                "{inches:?} is not near {expected:?}"
            );
        }
    }

    #[test]
    fn each_photo_is_found_with_its_tilt() {
        let page = glass(|x, y| {
            (within((x, y), (2.0, 2.0), (3.0, 2.0), 4.0)
                || within((x, y), (5.8, 2.2), (2.0, 3.0), -7.0)
                || within((x, y), (4.0, 7.0), (6.0, 4.0), 0.0))
            .then_some(20_000)
        });
        let found = things(&page, 75.0);
        assert_eq!(found.len(), 3, "{found:?}");
        is_near(&found[0], [2.0, 2.0, 3.0, 2.0, 4.0]);
        is_near(&found[1], [5.8, 2.2, 2.0, 3.0, -7.0]);
        is_near(&found[2], [4.0, 7.0, 6.0, 4.0, 0.0]);
    }

    #[test]
    fn a_page_laid_in_the_corner_is_found_with_what_is_on_it() {
        let page = glass(|x, y| {
            let on_page = x < 7.0 && y < 9.0;
            let ink = on_page && (y * 4.0).fract() < 0.4 && x > 1.0 && x < 6.0;
            if ink {
                Some(9_000)
            } else {
                on_page.then_some(65_000)
            }
        });
        let found = things(&page, 75.0);
        assert_eq!(found.len(), 1, "{found:?}");
        is_near(&found[0], [3.5, 4.5, 7.0, 9.0, 0.0]);
    }

    #[test]
    fn text_on_paper_like_the_lid_is_not_a_thing() {
        let page = glass(|x, y| {
            let line = (y * 4.0).fract() < 0.4 && y > 1.0 && y < 8.0;
            let word = (x * 2.0).fract() < 0.7 && x > 1.0 && x < 5.0 + (y * 1.7).fract() * 2.0;
            (line && word).then_some(9_000)
        });
        assert_eq!(things(&page, 75.0), []);
    }

    #[test]
    fn a_photo_printed_on_paper_like_the_lid_does_not_lose_its_text() {
        let page = glass(|x, y| {
            let photo = within((x, y), (4.0, 7.0), (4.0, 3.0), 0.0);
            let line = (y * 4.0).fract() < 0.4 && y > 1.0 && y < 5.0;
            let word = (x * 2.0).fract() < 0.7 && x > 1.0 && x < 5.0 + (y * 1.7).fract() * 2.0;
            (photo || (line && word)).then_some(9_000)
        });
        assert_eq!(things(&page, 75.0), []);
    }

    #[test]
    fn a_dense_block_of_text_is_not_a_thing() {
        let page = glass(|x, y| {
            // Each as wide as the next.
            let line = (2.0..6.0).contains(&y) && (y * 4.0).fract() < 0.5;
            let word = (1.0..6.9).contains(&x) && (x * 2.0).fract() < 0.8;
            (line && word).then_some(9_000)
        });
        assert_eq!(things(&page, 75.0), []);
    }

    #[test]
    fn a_photo_does_not_lose_a_page_number() {
        let page = glass(|x, y| {
            let photo = within((x, y), (4.0, 4.0), (6.0, 6.0), 0.0);
            let number = within((x, y), (4.0, 9.0), (0.05, 0.08), 0.0);
            (photo || number).then_some(9_000)
        });
        assert_eq!(things(&page, 75.0), []);
    }

    #[test]
    fn a_page_among_dust_beside_the_rim_of_the_glass_is_found() {
        let page = glass(|x, y| {
            let page = within((x, y), (3.5, 4.5), (6.0, 8.0), 0.0);
            let dust = (x * 2.0 + 0.2).fract() < 0.04 && (y * 2.0 + 0.2).fract() < 0.04;
            let rim = x > 7.95 && y < 9.0;
            (page || dust || rim).then_some(20_000)
        });
        let found = things(&page, 75.0);
        assert_eq!(found.len(), 1, "{found:?}");
        is_near(&found[0], [3.5, 4.5, 6.0, 8.0, 0.0]);
    }

    #[test]
    fn bare_glass_and_a_speck_have_nothing() {
        assert_eq!(things(&glass(|_, _| None), 75.0), []);
        let speck = glass(|x, y| within((x, y), (3.0, 3.0), (0.1, 0.1), 0.0).then_some(0));
        assert_eq!(things(&speck, 75.0), []);
    }
}

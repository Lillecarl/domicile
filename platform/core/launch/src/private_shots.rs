//! Blacks out private windows in a shot of the desk taken for an agent, with
//! a label saying why: `domicile screenshot --fit --hide-private`. See
//! `docs/AGENTS.md`.

use std::fs::File;
use std::io::{BufReader, BufWriter};
use std::path::Path;

use domicile_protocol::DeskShot;

use crate::command::PrivateArea;

/// What a hidden area says, longest first: the first that fits is drawn.
const LABELS: [&str; 3] = [
    "Contents hidden: private window",
    "Private window",
    "Private",
];

const BLACK: [u8; 4] = [0, 0, 0, 255];

/// The label's color, on black.
const INK: [u8; 4] = [200, 200, 200, 255];

/// The most each glyph pixel is scaled up.
const LARGEST: u32 = 3;

/// A glyph's columns and rows, and the column after each one.
const GLYPH_WIDTH: u32 = 5;
const GLYPH_HEIGHT: u32 = 7;
const ADVANCE: u32 = GLYPH_WIDTH + 1;

/// Blacks out each of `areas`, in the desk's logical pixels, in the PNG at
/// `file`, which shows what `shot` says, and labels each that has room.
/// Writes it back as RGBA.
pub fn hide_private(file: &Path, shot: &DeskShot, areas: &[PrivateArea]) -> Result<(), String> {
    let (mut rgba, width, height) = read(file)?;
    for area in areas {
        if let Some(rect) = in_shot(shot, area) {
            fill(&mut rgba, width, rect, BLACK);
            label(&mut rgba, width, rect);
        }
    }
    write(file, &rgba, width, height)
}

/// `area` in `shot`'s pixels as `(x, y, width, height)`, grown to whole
/// pixels and cut to the shot, or `None` where it is off the shot.
fn in_shot(shot: &DeskShot, area: &PrivateArea) -> Option<(u32, u32, u32, u32)> {
    let across = f64::from(shot.width) / f64::from(shot.place.size.0);
    let down = f64::from(shot.height) / f64::from(shot.place.size.1);
    let left = f64::from(area.x - shot.place.position.0) * across;
    let top = f64::from(area.y - shot.place.position.1) * down;
    let right = left + f64::from(area.width) * across;
    let bottom = top + f64::from(area.height) * down;
    let clamp = |value: f64, most: u32| value.clamp(0.0, f64::from(most)) as u32;
    let (left, right) = (
        clamp(left.floor(), shot.width),
        clamp(right.ceil(), shot.width),
    );
    let (top, bottom) = (
        clamp(top.floor(), shot.height),
        clamp(bottom.ceil(), shot.height),
    );
    (right > left && bottom > top).then_some((left, top, right - left, bottom - top))
}

/// Paints `rect` of `rgba`, `across` pixels wide, `color`.
fn fill(rgba: &mut [u8], across: u32, (x, y, width, height): (u32, u32, u32, u32), color: [u8; 4]) {
    for row in y..y + height {
        let start = (row * across + x) as usize * 4;
        for pixel in rgba[start..start + width as usize * 4]
            .as_chunks_mut::<4>()
            .0
        {
            *pixel = color;
        }
    }
}

/// Draws the longest of [`LABELS`] that fits in `rect`, centered, as large as
/// fits up to [`LARGEST`]. Draws none where none fits.
fn label(rgba: &mut [u8], across: u32, (x, y, width, height): (u32, u32, u32, u32)) {
    // A margin of one glyph pixel all round.
    let fitting = LABELS.iter().find_map(|text| {
        let wide = text.len() as u32 * ADVANCE + 1;
        let scale = ((width / wide).min(height / (GLYPH_HEIGHT + 2))).min(LARGEST);
        (scale > 0).then_some((*text, scale))
    });
    let Some((text, scale)) = fitting else {
        return;
    };
    let text_width = (text.len() as u32 * ADVANCE - 1) * scale;
    let left = x + (width - text_width) / 2;
    let top = y + (height - GLYPH_HEIGHT * scale) / 2;
    for (index, character) in text.chars().enumerate() {
        let origin = left + index as u32 * ADVANCE * scale;
        for (row, line) in glyph(character).iter().enumerate() {
            for (column, mark) in line.bytes().enumerate() {
                if mark != b'#' {
                    continue;
                }
                let (px, py) = (origin + column as u32 * scale, top + row as u32 * scale);
                fill(rgba, across, (px, py, scale, scale), INK);
            }
        }
    }
}

/// `character`'s glyph, five columns by seven rows. Only the labels'
/// characters have one.
fn glyph(character: char) -> [&'static str; 7] {
    match character {
        'C' => [
            ".###.", "#...#", "#....", "#....", "#....", "#...#", ".###.",
        ],
        'P' => [
            "####.", "#...#", "#...#", "####.", "#....", "#....", "#....",
        ],
        'a' => [
            ".....", ".....", ".###.", "....#", ".####", "#...#", ".####",
        ],
        'd' => [
            "....#", "....#", ".####", "#...#", "#...#", "#...#", ".####",
        ],
        'e' => [
            ".....", ".....", ".###.", "#...#", "#####", "#....", ".###.",
        ],
        'h' => [
            "#....", "#....", "####.", "#...#", "#...#", "#...#", "#...#",
        ],
        'i' => [
            "..#..", ".....", ".##..", "..#..", "..#..", "..#..", ".###.",
        ],
        'n' => [
            ".....", ".....", "####.", "#...#", "#...#", "#...#", "#...#",
        ],
        'o' => [
            ".....", ".....", ".###.", "#...#", "#...#", "#...#", ".###.",
        ],
        'p' => [
            ".....", ".....", "####.", "#...#", "####.", "#....", "#....",
        ],
        'r' => [
            ".....", ".....", "#.##.", "##..#", "#....", "#....", "#....",
        ],
        's' => [
            ".....", ".....", ".####", "#....", ".###.", "....#", "####.",
        ],
        't' => [
            ".#...", ".#...", "####.", ".#...", ".#...", ".#..#", "..##.",
        ],
        'v' => [
            ".....", ".....", "#...#", "#...#", "#...#", ".#.#.", "..#..",
        ],
        'w' => [
            ".....", ".....", "#...#", "#...#", "#.#.#", "#.#.#", ".#.#.",
        ],
        ':' => [
            ".....", "..#..", "..#..", ".....", "..#..", "..#..", ".....",
        ],
        ' ' => ["....."; 7],
        other => unreachable!("no label has {other:?}"),
    }
}

/// The PNG at `file` as RGBA, and its size.
fn read(file: &Path) -> Result<(Vec<u8>, u32, u32), String> {
    let failed =
        |why: &dyn std::fmt::Display| format!("cannot read the shot {}: {why}", file.display());
    let mut decoder = png::Decoder::new(BufReader::new(
        File::open(file).map_err(|why| failed(&why))?,
    ));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().map_err(|why| failed(&why))?;
    let size = reader
        .output_buffer_size()
        .ok_or_else(|| failed(&"it is too big"))?;
    let mut pixels = vec![0; size];
    let info = reader.next_frame(&mut pixels).map_err(|why| failed(&why))?;
    pixels.truncate(info.buffer_size());
    let rgba = match info.color_type {
        png::ColorType::Rgba => pixels,
        png::ColorType::Rgb => pixels
            .as_chunks::<3>()
            .0
            .iter()
            .flat_map(|[red, green, blue]| [*red, *green, *blue, 255])
            .collect(),
        other => return Err(failed(&format!("its pixels are {other:?}, not RGB"))),
    };
    Ok((rgba, info.width, info.height))
}

fn write(file: &Path, rgba: &[u8], width: u32, height: u32) -> Result<(), String> {
    let failed =
        |why: &dyn std::fmt::Display| format!("cannot write the shot {}: {why}", file.display());
    let mut encoder = png::Encoder::new(
        BufWriter::new(File::create(file).map_err(|why| failed(&why))?),
        width,
        height,
    );
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder
        .write_header()
        .and_then(|mut writer| writer.write_image_data(rgba))
        .map_err(|why| failed(&why))
}

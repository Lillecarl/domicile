//! Tests for blacking out private windows in a shot of the desk.

use std::path::Path;

use domicile_launch::command::PrivateArea;
use domicile_launch::private_shots::hide_private;
use domicile_protocol::{DeskRect, DeskShot};

/// Writes a white `width` by `height` RGB PNG to `file`.
fn white_png(file: &Path, width: u32, height: u32) {
    let mut encoder = png::Encoder::new(
        std::fs::File::create(file).expect("a scratch file opens"),
        width,
        height,
    );
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_depth(png::BitDepth::Eight);
    encoder
        .write_header()
        .and_then(|mut writer| writer.write_image_data(&vec![255; (width * height * 3) as usize]))
        .expect("a PNG writes");
}

/// The PNG at `file` as RGBA rows, and its width.
fn pixels(file: &Path) -> (Vec<u8>, u32) {
    let mut reader = png::Decoder::new(std::io::BufReader::new(
        std::fs::File::open(file).expect("the shot is there"),
    ))
    .read_info()
    .expect("the shot is a PNG");
    let mut rgba = vec![0; reader.output_buffer_size().expect("it fits")];
    let info = reader.next_frame(&mut rgba).expect("the shot reads");
    assert_eq!(info.color_type, png::ColorType::Rgba);
    (rgba, info.width)
}

/// The colors in the rectangle `x`, `y`, `width` by `height` of `rgba`.
fn colors_in(
    rgba: &[u8],
    across: u32,
    (x, y, width, height): (u32, u32, u32, u32),
) -> Vec<[u8; 4]> {
    let mut colors = Vec::new();
    for row in y..y + height {
        for column in x..x + width {
            let at = (row * across + column) as usize * 4;
            let color = [rgba[at], rgba[at + 1], rgba[at + 2], rgba[at + 3]];
            if !colors.contains(&color) {
                colors.push(color);
            }
        }
    }
    colors
}

/// A shot of a 1000 by 500 desk at 500 by 250 pixels.
const HALF: DeskShot = DeskShot {
    place: DeskRect {
        position: (0, 0),
        size: (1000, 500),
    },
    width: 500,
    height: 250,
};

const BLACK: [u8; 4] = [0, 0, 0, 255];
const WHITE: [u8; 4] = [255, 255, 255, 255];

#[test]
fn a_private_window_is_black_with_a_label_saying_why() {
    let scratch = tempfile::tempdir().expect("a scratch directory");
    let file = scratch.path().join("desk.png");
    white_png(&file, 500, 250);

    hide_private(
        &file,
        &HALF,
        &[PrivateArea {
            x: 100,
            y: 100,
            width: 800,
            height: 300,
        }],
    )
    .expect("hidden");

    let (rgba, across) = pixels(&file);
    // Its edges are black, and the label is drawn in its middle.
    assert_eq!(colors_in(&rgba, across, (50, 50, 400, 10)), [BLACK]);
    assert_eq!(colors_in(&rgba, across, (50, 50, 10, 150)), [BLACK]);
    assert!(colors_in(&rgba, across, (50, 115, 400, 20)).len() > 1);
    // Nothing around it changes.
    assert_eq!(colors_in(&rgba, across, (0, 0, 500, 50)), [WHITE]);
    assert_eq!(colors_in(&rgba, across, (450, 0, 50, 250)), [WHITE]);
}

#[test]
fn an_area_too_small_for_a_label_is_only_black() {
    let scratch = tempfile::tempdir().expect("a scratch directory");
    let file = scratch.path().join("desk.png");
    white_png(&file, 500, 250);

    hide_private(
        &file,
        &HALF,
        &[PrivateArea {
            x: 10,
            y: 10,
            width: 6,
            height: 4,
        }],
    )
    .expect("hidden");

    let (rgba, across) = pixels(&file);
    assert_eq!(colors_in(&rgba, across, (5, 5, 3, 2)), [BLACK]);
}

#[test]
fn an_area_partly_off_the_shot_is_hidden_where_it_is_on_it() {
    let scratch = tempfile::tempdir().expect("a scratch directory");
    let file = scratch.path().join("desk.png");
    white_png(&file, 500, 250);
    // A shot of the desk's bottom-right quarter.
    let quarter = DeskShot {
        place: DeskRect {
            position: (500, 250),
            size: (500, 250),
        },
        width: 500,
        height: 250,
    };

    hide_private(
        &file,
        &quarter,
        &[
            PrivateArea {
                x: 400,
                y: 200,
                width: 200,
                height: 100,
            },
            PrivateArea {
                x: 0,
                y: 0,
                width: 100,
                height: 100,
            },
        ],
    )
    .expect("hidden");

    let (rgba, across) = pixels(&file);
    // Black, and labeled, where it is on the shot.
    assert!(!colors_in(&rgba, across, (0, 0, 100, 50)).contains(&WHITE));
    assert_eq!(colors_in(&rgba, across, (100, 0, 400, 250)), [WHITE]);
    assert_eq!(colors_in(&rgba, across, (0, 50, 100, 200)), [WHITE]);
}

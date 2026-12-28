//! Reads the files a user adds to their pages: pictures and PDFs.

use std::fs::File;
use std::io::{BufRead, BufReader, ErrorKind, Read as _, Seek};
use std::path::{Path, PathBuf};
use std::process::Command;

use thiserror::Error;
use tiff::decoder::ifd::Value;
use tiff::decoder::{Decoder, DecodingResult};
use tiff::tags::Tag;
use tiff::ColorType;
use zune_jpeg::zune_core::bytestream::ZCursor;
use zune_jpeg::zune_core::colorspace::ColorSpace;
use zune_jpeg::zune_core::options::DecoderOptions;
use zune_jpeg::JpegDecoder;

use crate::picture::{fits, BadPicture, Picture};
use crate::wire::{Trouble, Turns, DPI};

/// The detail a PDF's pages are drawn at.
const PDF_DPI: f64 = 300.0;

/// A picture that claims less than this was not scanned, and its size on
/// paper means nothing.
const LEAST_DPI: f64 = 100.0;

/// The most pixels a picture may have: as many as the largest JPEG read. A
/// file of a few kilobytes can claim enough to fill the memory.
const MOST_PIXELS: usize = 1 << 28;

/// A page read from a file.
pub struct Added {
    pub picture: Picture,
    pub dpi: f64,
}

#[derive(Debug, Error)]
pub enum BadFile {
    #[error("the file could not be read: {0}")]
    Read(#[from] std::io::Error),
    #[error("the file is not a PDF or a PNG, JPEG, WebP or TIFF picture")]
    Kind,
    #[error(transparent)]
    Picture(#[from] BadPicture),
    #[error("the JPEG could not be read: {0}")]
    Jpeg(#[from] zune_jpeg::errors::DecodeErrors),
    #[error("the WebP could not be read: {0}")]
    Webp(#[from] image_webp::DecodingError),
    #[error("the TIFF could not be read: {0}")]
    Tiff(#[from] tiff::TiffError),
    #[error("the TIFF has {0:?} pixels; gray and RGB are read")]
    Colors(ColorType),
    #[error("pdftoppm, from Poppler, is not installed")]
    NoPdfReader,
    #[error("the PDF could not be read: {0}")]
    Pdf(String),
}

impl BadFile {
    pub fn trouble(&self) -> Trouble {
        match self {
            Self::Kind
            | Self::Jpeg(_)
            | Self::Webp(_)
            | Self::Tiff(_)
            | Self::Pdf(_)
            | Self::Picture(BadPicture::Read(_)) => Trouble::NotAPicture,
            Self::Read(_) | Self::Picture(_) | Self::Colors(_) | Self::NoPdfReader => {
                Trouble::Other
            }
        }
    }
}

/// Gives `keep` each page of the file at `path`, by what its first bytes say
/// it is, until it fails.
///
/// One page is in memory at a time: a file can have thousands.
pub fn read<E: From<BadFile>>(
    path: &Path,
    mut keep: impl FnMut(Added) -> Result<(), E>,
) -> Result<(), E> {
    let (start, input) = opened(path)?;
    match start.as_slice() {
        start if start.starts_with(b"%PDF") => pdf(path, keep),
        [0x89, b'P', b'N', b'G', ..] => keep(png(input)?),
        [0xff, 0xd8, ..] => keep(jpeg(input)?),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P'] => keep(webp(input)?),
        [b'I', b'I', 42, 0, ..] | [b'M', b'M', 0, 42, ..] => tiff(input, keep),
        _ => Err(BadFile::Kind.into()),
    }
}

/// The first bytes of the file at `path`, and all of it.
fn opened(path: &Path) -> Result<(Vec<u8>, BufReader<File>), BadFile> {
    let mut input = BufReader::new(File::open(path)?);
    let mut start = Vec::new();
    input.by_ref().take(12).read_to_end(&mut start)?;
    input.rewind()?;
    Ok((start, input))
}

/// Gives `keep` a PDF's pages, drawn by Poppler.
fn pdf<E: From<BadFile>>(
    path: &Path,
    mut keep: impl FnMut(Added) -> Result<(), E>,
) -> Result<(), E> {
    let folder = tempfile::tempdir().map_err(BadFile::Read)?;
    for page in drawn(path, folder.path())? {
        let page = BufReader::new(File::open(page).map_err(BadFile::Read)?);
        keep(drawing(page)?)?;
    }
    Ok(())
}

/// Draws each page of the PDF at `path` in `folder`, and gives their files in
/// order.
fn drawn(path: &Path, folder: &Path) -> Result<Vec<PathBuf>, BadFile> {
    let output = Command::new("pdftoppm")
        .args(["-png", "-r"])
        .arg(PDF_DPI.to_string())
        .arg(path)
        .arg(folder.join("page"))
        .output()
        .map_err(|why| match why.kind() {
            ErrorKind::NotFound => BadFile::NoPdfReader,
            _ => BadFile::Read(why),
        })?;
    if output.status.success() {
        let mut pages = std::fs::read_dir(folder)?
            .map(|entry| Ok(entry?.path()))
            .collect::<std::io::Result<Vec<_>>>()?;
        // Their numbers all have as many digits.
        pages.sort();
        Ok(pages)
    } else {
        Err(BadFile::Pdf(
            String::from_utf8_lossy(&output.stderr).trim().to_owned(),
        ))
    }
}

/// A page Poppler drew. It draws one dot for a page too large for it, and says
/// it succeeded.
fn drawing(page: impl BufRead + Seek) -> Result<Added, BadFile> {
    let picture = Picture::read_png(page)?;
    if (picture.width(), picture.height()) == (1, 1) {
        Err(BadPicture::Large.into())
    } else {
        Ok(Added {
            picture,
            dpi: PDF_DPI,
        })
    }
}

/// Whether a file's picture may be as large as it claims.
fn may_be(width: usize, height: usize) -> Result<(), BadPicture> {
    fits(width, height)?;
    if width * height > MOST_PIXELS {
        Err(BadPicture::Large)
    } else {
        Ok(())
    }
}

fn png(mut input: BufReader<File>) -> Result<Added, BadFile> {
    let (width, height) = png::Decoder::new(&mut input)
        .read_info()
        .map_err(BadPicture::Read)?
        .info()
        .size();
    may_be(width as usize, height as usize)?;
    input.rewind()?;
    let (picture, dots_a_meter) = Picture::read_any_png(input)?;
    Ok(added(
        picture,
        dots_a_meter.map(|dots| f64::from(dots) * 0.0254),
    ))
}

fn jpeg(mut input: BufReader<File>) -> Result<Added, BadFile> {
    let mut bytes = Vec::new();
    input.read_to_end(&mut bytes)?;
    let mut decoder = JpegDecoder::new(ZCursor::new(&bytes));
    decoder.decode_headers()?;
    let (width, height) = decoder.dimensions().ok_or(BadFile::Kind)?;
    may_be(width, height)?;
    let gray = decoder.input_colorspace() == Some(ColorSpace::Luma);
    let (wanted, channels) = if gray {
        (ColorSpace::Luma, 1)
    } else {
        (ColorSpace::RGB, 3)
    };
    decoder.set_options(DecoderOptions::default().jpeg_set_out_colorspace(wanted));
    let samples = decoder.decode()?;
    let turns = decoder.exif().map_or(Turns::None, |exif| exif_turns(exif));
    let picture = Picture::of_bytes(width, height, channels, &samples).turned(turns);
    Ok(added(picture, jfif_dpi(&bytes)))
}

fn webp(input: BufReader<File>) -> Result<Added, BadFile> {
    let mut decoder = image_webp::WebPDecoder::new(input)?;
    let (width, height) = decoder.dimensions();
    may_be(width as usize, height as usize)?;
    let channels = if decoder.has_alpha() { 4 } else { 3 };
    let mut samples = vec![0; decoder.output_buffer_size().ok_or(BadPicture::Large)?];
    decoder.read_image(&mut samples)?;
    let picture = Picture::of_bytes(width as usize, height as usize, channels, &samples);
    Ok(added(picture, None))
}

fn tiff<E: From<BadFile>>(
    input: BufReader<File>,
    mut keep: impl FnMut(Added) -> Result<(), E>,
) -> Result<(), E> {
    let mut decoder = Decoder::new(input).map_err(BadFile::Tiff)?;
    loop {
        keep(tiff_page(&mut decoder)?)?;
        if decoder.more_images() {
            decoder.next_image().map_err(BadFile::Tiff)?;
        } else {
            return Ok(());
        }
    }
}

/// The page `decoder` is at.
fn tiff_page(decoder: &mut Decoder<BufReader<File>>) -> Result<Added, BadFile> {
    let (width, height) = decoder.dimensions()?;
    let (width, height) = (width as usize, height as usize);
    may_be(width, height)?;
    let colors = decoder.colortype()?;
    let dpi = match decoder.find_tag(Tag::XResolution)? {
        Some(Value::Rational(over, under)) if under > 0 => Some(f64::from(over) / f64::from(under)),
        _ => None,
    };
    // 3 is dots a centimeter, and nothing is an inch.
    let unit = decoder.find_tag_unsigned::<u16>(Tag::ResolutionUnit)?;
    let dpi = dpi.map(|dots| if unit == Some(3) { dots * 2.54 } else { dots });
    let channels = match colors {
        ColorType::Gray(_) => Ok(1),
        ColorType::GrayA(_) => Ok(2),
        ColorType::RGB(_) => Ok(3),
        ColorType::RGBA(_) => Ok(4),
        _ => Err(BadFile::Colors(colors)),
    }?;
    let picture = match (decoder.read_image()?, colors.bit_depth()) {
        (DecodingResult::U8(bits), 1) => {
            let row = width.div_ceil(8);
            let samples: Vec<u8> = (0..width * height)
                .map(|at| {
                    let (x, y) = (at % width, at / width);
                    if bits[y * row + x / 8] & (0x80 >> (x % 8)) == 0 {
                        0
                    } else {
                        255
                    }
                })
                .collect();
            Ok(Picture::of_bytes(width, height, 1, &samples))
        }
        (DecodingResult::U8(samples), 8) => {
            Ok(Picture::of_bytes(width, height, channels, &samples))
        }
        (DecodingResult::U16(samples), 16) => {
            Ok(Picture::of_samples(width, height, channels, samples))
        }
        _ => Err(BadFile::Colors(colors)),
    }?;
    Ok(added(picture, dpi))
}

/// `picture` at the detail it was scanned at, or else as large as a letter
/// page holds.
fn added(picture: Picture, dpi: Option<f64>) -> Added {
    let claimed = LEAST_DPI..=*DPI.end();
    let dpi = dpi.filter(|dpi| claimed.contains(dpi)).unwrap_or_else(|| {
        let (width, height) = (f64::from(picture.width()), f64::from(picture.height()));
        (width.min(height) / 8.5).max(width.max(height) / 11.0)
    });
    Added { picture, dpi }
}

/// The dots an inch in a JPEG's JFIF header, which comes first if there is
/// one.
fn jfif_dpi(bytes: &[u8]) -> Option<f64> {
    match bytes.get(2..16)? {
        [0xff, 0xe0, _, _, b'J', b'F', b'I', b'F', 0, _, _, unit, high, low] => {
            let dots = f64::from(u16::from_be_bytes([*high, *low]));
            match unit {
                1 => Some(dots),
                // A centimeter.
                2 => Some(dots * 2.54),
                _ => None,
            }
        }
        _ => None,
    }
}

/// How a camera held on its side says its picture is turned.
fn exif_turns(exif: &[u8]) -> Turns {
    orientation(exif).map_or(Turns::None, |orientation| match orientation {
        3 => Turns::Half,
        6 => Turns::Right,
        8 => Turns::Left,
        _ => Turns::None,
    })
}

/// EXIF's orientation, from the first directory of the TIFF it is.
fn orientation(exif: &[u8]) -> Option<u16> {
    let is_little = exif.starts_with(b"II");
    let short = |at: usize| {
        let bytes = <[u8; 2]>::try_from(exif.get(at..at + 2)?).ok()?;
        Some(if is_little {
            u16::from_le_bytes(bytes)
        } else {
            u16::from_be_bytes(bytes)
        })
    };
    let long = |at: usize| {
        let bytes = <[u8; 4]>::try_from(exif.get(at..at + 4)?).ok()?;
        Some(if is_little {
            u32::from_le_bytes(bytes)
        } else {
            u32::from_be_bytes(bytes)
        } as usize)
    };
    let directory = long(4)?;
    (0..usize::from(short(directory)?))
        .map(|entry| directory + 2 + entry * 12)
        .find(|entry| short(*entry) == Some(ORIENTATION))
        .and_then(|entry| short(entry + 8))
}

const ORIENTATION: u16 = 0x0112;

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use super::*;

    /// The pages of a file of `bytes`.
    fn read_bytes(bytes: &[u8]) -> Result<Vec<Added>, BadFile> {
        let folder = tempfile::tempdir().expect("a folder");
        let path = folder.path().join("file");
        std::fs::write(&path, bytes).expect("the folder takes a file");
        let mut pages = Vec::new();
        read(&path, |page| {
            pages.push(page);
            Ok::<_, BadFile>(())
        })?;
        Ok(pages)
    }

    fn png(colors: png::ColorType, samples: &[u8], dots_a_meter: Option<u32>) -> Vec<u8> {
        let mut made = Vec::new();
        let width = u32::try_from(samples.len() / colors.samples()).expect("small");
        let mut encoder = png::Encoder::new(&mut made, width, 1);
        encoder.set_color(colors);
        encoder.set_pixel_dims(dots_a_meter.map(|dots| png::PixelDimensions {
            xppu: dots,
            yppu: dots,
            unit: png::Unit::Meter,
        }));
        encoder
            .write_header()
            .and_then(|mut writer| writer.write_image_data(samples))
            .expect("a Vec takes it");
        made
    }

    #[test]
    fn what_is_see_through_is_white() {
        let file = png(
            png::ColorType::Rgba,
            &[9, 9, 9, 255, 0, 0, 0, 0],
            Some(11_811),
        );
        let pages = read_bytes(&file).expect("a PNG");
        assert_eq!(pages[0].picture.bytes(), [9, 9, 9, 255, 255, 255]);
        assert_eq!(pages[0].dpi.round(), 300.0);
    }

    #[test]
    fn a_pdf_page_too_large_to_draw_is_refused() {
        let page = |dots: &[u8]| drawing(Cursor::new(png(png::ColorType::Grayscale, dots, None)));
        assert!(matches!(
            page(&[255]),
            Err(BadFile::Picture(BadPicture::Large))
        ));
        assert!(page(&[255, 255]).is_ok());
    }

    #[test]
    fn a_picture_for_a_screen_fills_a_page() {
        let file = png(png::ColorType::Grayscale, &[0; 2200], Some(2_835));
        assert_eq!(read_bytes(&file).expect("a PNG")[0].dpi, 200.0);
    }

    #[test]
    fn a_picture_that_claims_more_detail_than_a_scanner_sees_fills_a_page() {
        let file = png(png::ColorType::Grayscale, &[0; 2200], Some(u32::MAX));
        assert_eq!(read_bytes(&file).expect("a PNG")[0].dpi, 200.0);
    }

    #[test]
    fn a_jpeg_keeps_its_size_and_is_the_right_way_up() {
        let mut file = Vec::new();
        let mut encoder = jpeg_encoder::Encoder::new(&mut file, 95);
        encoder.set_density(jpeg_encoder::PixelDensity::dpi(200));
        // Orientation 6, in the first directory of a big-endian TIFF.
        let exif = b"Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0";
        encoder
            .add_app_segment(1, exif.to_vec())
            .expect("it is short");
        encoder
            .encode(&[128; 16 * 8], 16, 8, jpeg_encoder::ColorType::Luma)
            .expect("a Vec takes it");
        let pages = read_bytes(&file).expect("a JPEG");
        let Added { picture, dpi } = &pages[0];
        assert_eq!((picture.width(), picture.height()), (8, 16));
        assert!(picture.is_gray());
        assert_eq!(*dpi, 200.0);
    }

    #[test]
    fn a_page_is_given_before_the_next_is_read() {
        use tiff::encoder::{colortype, TiffEncoder};

        let folder = tempfile::tempdir().expect("a folder");
        let path = folder.path().join("two.tif");
        let mut file =
            TiffEncoder::new(File::create(&path).expect("a file")).expect("it is written");
        file.write_image::<colortype::Gray8>(1, 1, &[0])
            .expect("it is written");
        // CMYK is not read.
        file.write_image::<colortype::CMYK8>(1, 1, &[0; 4])
            .expect("it is written");
        drop(file);
        let mut given = 0;
        let ended = read(&path, |_| {
            given += 1;
            Ok(())
        });
        assert!(matches!(ended, Err(BadFile::Colors(_))));
        assert_eq!(given, 1);
    }

    #[test]
    fn a_picture_that_claims_too_many_pixels_is_refused() {
        let mut file = Vec::new();
        png::Encoder::new(&mut file, 60_000, 60_000)
            .write_header()
            .and_then(|mut writer| writer.write_chunk(png::chunk::IDAT, &[]))
            .expect("a Vec takes it");
        assert!(matches!(
            read_bytes(&file),
            Err(BadFile::Picture(BadPicture::Large))
        ));
    }

    #[test]
    fn anything_else_is_refused() {
        for file in [b"Dear Ann,".as_slice(), b"", b"\x89PNG\r\n", b"\xff\xd8"] {
            let refused = read_bytes(file).err().map(|why| why.trouble());
            assert_eq!(refused, Some(Trouble::NotAPicture), "{file:?}");
        }
    }
}

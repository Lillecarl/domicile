//! What the app and the service say. Each request is a [`ScannerRequest`] beside an
//! `id`, which its [`ScannerReply`] carries; an [`ScannerEvent`] comes unasked, with none.
//! `wire/scanner.schema.json` is their schema.

use std::path::PathBuf;

use domicile_control::wire_schema::both_ways;
use schemars::{JsonSchema, Schema};
use serde::{Deserialize, Deserializer, Serialize};

/// A request from the app. Requests are answered in order, except
/// [`ScannerRequest::Cancel`], which stops the scan under way.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ScannerRequest {
    /// Looks for scanners. Takes seconds when it searches the network.
    Devices,
    /// Opens the scanner with this [`Device::name`], closing the one open.
    /// A name no search found works too, such as a network scanner's address.
    Open { device: String },
    /// Sets one option. The others can change with it, so the reply holds
    /// them all.
    Set { option: u32, value: Value },
    /// Lets the driver choose an option's value.
    SetAutomatic { option: u32 },
    /// Presses an option of [`Kind::Button`].
    Press { option: u32 },
    /// Scans one page to a new PNG file, kept until it is removed.
    Scan,
    /// Stops the scan the request with the id `scan` asked for.
    Cancel { scan: u64 },
    /// Ends the scan, or the run of scans from a feeder. A feeder gives its
    /// next page to the next [`ScannerRequest::Scan`] until then.
    Finish,
    /// Closes the open scanner, so another program can use it.
    Close,
    /// Deletes the files of pages the app is done with.
    Remove { pages: Vec<PathBuf> },
    /// Makes the PNG at `from`, a scanned page, into a new one, kept as
    /// scanned ones are.
    Develop {
        from: PathBuf,
        recipe: Recipe,
        /// The most pixels a side, for a preview. The page's own size if
        /// unset.
        longest: Option<u32>,
    },
    /// Finds the pages and photos in the PNG at `from`, a scan of the glass
    /// at `dpi`.
    FindThings {
        from: PathBuf,
        #[serde(deserialize_with = "dpi")]
        dpi: f64,
    },
    /// Finds which way is up on the page at `from`, by its text.
    FindUpright {
        from: PathBuf,
        #[serde(deserialize_with = "dpi")]
        dpi: f64,
    },
    /// Looks for an IT8 color card on the page at `from`, whose maker's data
    /// file is at `data`.
    FindCard { from: PathBuf, data: PathBuf },
    /// Measures the card on the page at `from`, as a profile made from it
    /// would put it right. `corners` go round the card's frame,
    /// gray strip included, clockwise from the corner by its first color.
    MeasureCard {
        from: PathBuf,
        data: PathBuf,
        corners: [Spot; 4],
    },
    /// Makes the scanner's color profile from the card, as
    /// [`ScannerRequest::MeasureCard`] measures it. It takes the place of one
    /// made with the same name.
    MakeProfile {
        from: PathBuf,
        data: PathBuf,
        corners: [Spot; 4],
        name: String,
    },
    /// Lists the color profiles made from cards.
    Profiles,
    /// Reads the open scanner's options again, as its own buttons are among
    /// them.
    Refresh,
    /// Adds the pages of a picture or PDF the user has.
    Add { path: PathBuf },
    /// Makes a page of blank paper, `width` by `height` pixels.
    Blank {
        width: u32,
        height: u32,
        #[serde(deserialize_with = "dpi")]
        dpi: f64,
    },
    /// Makes a page ready for the files `making` asks for, so that saving it
    /// is quick and its size is known.
    Prepare { page: PageToSave, making: Making },
    /// Deletes pages and files made days ago, but for the pages in `keep`.
    Tidy { keep: Vec<PathBuf> },
    /// Makes files of pages.
    Save {
        files: Vec<FileToSave>,
        making: Making,
        clash: Clash,
    },
}

/// The reply to one request.
#[derive(Clone, Debug, JsonSchema, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ScannerReply {
    Devices {
        devices: Vec<Device>,
    },
    /// The open scanner's options, in its driver's order.
    Options {
        options: Vec<ScannerOption>,
    },
    Scanned {
        page: Page,
    },
    /// The feeder has no more pages.
    FeederEmpty,
    /// The app canceled the scan.
    Canceled,
    Developed {
        page: Page,
        /// The colors [`Levels`] change, before they did.
        histogram: Histogram,
        /// Whether nothing is on the page.
        blank: bool,
    },
    /// Each thing on the glass, from the top down. Empty when nothing tells
    /// it from the lid.
    Things {
        areas: Vec<Area>,
    },
    /// How to turn a page so its text is upright. `None` too when too little
    /// text says.
    Upright {
        turns: Turns,
        text: TextRead,
    },
    /// The card's corners as [`ScannerRequest::MeasureCard`] takes them, or
    /// `None` when no card shows.
    Card {
        corners: Option<[Spot; 4]>,
    },
    CardMeasured {
        colors: Vec<CardColor>,
        before: CardDifference,
        after: CardDifference,
    },
    ProfileMade {
        path: PathBuf,
    },
    /// In order of their names.
    Profiles {
        paths: Vec<PathBuf>,
    },
    /// The file's pages, in order, or the blank one.
    Added {
        pages: Vec<AddedPage>,
    },
    Prepared {
        /// What the page adds to its file.
        bytes: u64,
        /// What it would add as most scanner programs save it: a picture
        /// alone, hardly shrunk.
        plain_bytes: u64,
        text: TextRead,
        first_line: Option<String>,
    },
    /// The files, in the order asked for, under the names they got.
    Saved {
        files: Vec<SavedFile>,
    },
    /// Files are there already, and the app asked to hear of it. Nothing was
    /// saved.
    NameTaken {
        paths: Vec<PathBuf>,
    },
    /// Done, with nothing to say.
    Done,
    /// Not done. `why` is for the logs; `trouble` is for the user.
    Refused {
        trouble: Trouble,
        why: String,
    },
}

/// A message the service sends unasked.
#[derive(Clone, Copy, Debug, JsonSchema, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ScannerEvent {
    /// How much of its page the scan with this request `id` has read. No
    /// `percent` from a scanner that does not know the page's length.
    Progress { scan: u64, percent: Option<u32> },
}

/// A scanner SANE found.
#[derive(Clone, Debug, JsonSchema, PartialEq, Serialize)]
pub struct Device {
    /// SANE's name for it, which opens it.
    pub name: String,
    pub vendor: String,
    pub model: String,
    /// SANE's words for what it is, such as `flatbed scanner`.
    pub kind: String,
}

/// One option of a scanner, as its driver describes it.
#[derive(Clone, Debug, JsonSchema, PartialEq, Serialize)]
pub struct ScannerOption {
    /// Its number, which [`ScannerRequest::Set`] takes.
    pub option: u32,
    /// SANE's name for it, such as `resolution`. Empty for some.
    pub name: String,
    pub title: String,
    pub description: String,
    /// The title of the group it is in, if the driver groups its options.
    pub group: Option<String>,
    pub kind: Kind,
    pub unit: Unit,
    /// How many numbers its value holds: 1, or a table's length.
    pub length: u32,
    pub limits: Limits,
    /// Its value, or none when inactive, unreadable or a button.
    pub value: Option<Value>,
    /// Whether it does anything with the other options as they are.
    pub active: bool,
    /// Whether [`ScannerRequest::Set`] may change it. A scanner's own buttons and
    /// sensors are options it may not.
    pub settable: bool,
    /// Whether [`ScannerRequest::SetAutomatic`] may set it.
    pub automatic: bool,
    /// Whether the driver calls it advanced.
    pub advanced: bool,
}

#[derive(Clone, Copy, Debug, JsonSchema, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Switch,
    Whole,
    Decimal,
    Text,
    Button,
}

#[derive(Clone, Copy, Debug, JsonSchema, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Unit {
    None,
    Pixels,
    Bits,
    Millimeters,
    Dpi,
    Percent,
    Microseconds,
}

/// The values an option takes.
#[derive(Clone, Debug, JsonSchema, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Limits {
    Any,
    /// `step` is 0 for any value between.
    Range {
        min: f64,
        max: f64,
        step: f64,
    },
    Numbers {
        values: Vec<f64>,
    },
    Texts {
        values: Vec<String>,
    },
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Value {
    Switch { on: bool },
    Numbers { values: Vec<f64> },
    Text { text: String },
}

/// How to make a page from what the scanner sent. What is left out changes
/// nothing.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq)]
#[serde(default)]
pub struct Recipe {
    /// The detail the page was scanned at, which sizes the filters.
    #[serde(deserialize_with = "dpi")]
    pub dpi: f64,
    /// The scanner's own colors, an ICC profile. sRGB's if unset.
    pub profile: Option<PathBuf>,
    /// What becomes of colors sRGB lacks. Only some profiles tell them apart.
    pub intent: Intent,
    /// Whether the darkest the scanner sees turns black.
    pub match_black: bool,
    pub area: Area,
    /// Turned after it is cut out, and mirrored before it is turned.
    pub turns: Turns,
    pub mirror: bool,
    /// Whether light and dark change places, as a film negative needs.
    pub negative: bool,
    pub fix: Fix,
    /// From -100 to 100, as `contrast` and `saturation` are.
    pub brightness: f32,
    pub contrast: f32,
    pub saturation: f32,
    /// Degrees.
    pub hue: f32,
    pub levels: LevelsByColor,
    /// From 0 to 100, as `soften`, `specks` and `grain` are.
    pub sharpen: f32,
    pub soften: f32,
    /// Removes specks.
    pub specks: f32,
    /// Evens out film grain.
    pub grain: f32,
    /// The printed dots an inch to blur away, such as a magazine's 133. 0
    /// for none.
    pub dots_per_inch: f64,
    /// Lightens the shadow of a book's fold.
    pub even_fold: bool,
    /// Turns the dark gap round a page white.
    pub whiten_edges: bool,
    pub colors: Colors,
    /// The color that reads as paper in gray and in black and white.
    pub leave_out: Dropout,
    /// In black and white, what is darker turns black, in percent.
    pub black_below: f32,
    /// In black and white, whether grays turn to dots.
    pub dither: bool,
    /// Whether the file keeps 16 bits a sample.
    pub deep: bool,
}

impl Default for Recipe {
    fn default() -> Self {
        Self {
            dpi: 300.0,
            profile: None,
            intent: Intent::Relative,
            match_black: false,
            area: Area::default(),
            turns: Turns::None,
            mirror: false,
            negative: false,
            fix: Fix::Off,
            brightness: 0.0,
            contrast: 0.0,
            saturation: 0.0,
            hue: 0.0,
            levels: LevelsByColor::default(),
            sharpen: 0.0,
            soften: 0.0,
            specks: 0.0,
            grain: 0.0,
            dots_per_inch: 0.0,
            even_fold: false,
            whiten_edges: false,
            colors: Colors::Color,
            leave_out: Dropout::None,
            black_below: 50.0,
            dither: false,
            deep: false,
        }
    }
}

/// A page from a file the user has, or a blank one.
#[derive(Clone, Debug, JsonSchema, PartialEq, Serialize)]
pub struct AddedPage {
    pub page: Page,
    /// The dots an inch it is on paper.
    pub dpi: f64,
}

/// A page to put in a file.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq)]
pub struct PageToSave {
    pub path: PathBuf,
    #[serde(deserialize_with = "dpi")]
    pub dpi: f64,
    pub turns: Turns,
}

/// One file to make.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq)]
pub struct FileToSave {
    /// Where to save it. Only a name makes a file to hand to another app, in
    /// a folder the service keeps.
    pub path: PathBuf,
    /// One, for a format that holds no more.
    pub pages: Vec<PageToSave>,
}

/// How files are made.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq)]
pub struct Making {
    pub format: Format,
    /// From 1 to 100, for pictures that lose detail to be smaller.
    pub quality: u8,
    pub shrink: Shrink,
    pub compression: Compression,
    /// The language to read the text in, by Tesseract's name, or none to
    /// leave it unread.
    pub language: Option<String>,
    /// Keeps 16 bits a sample, in a format that can.
    pub deep: bool,
    pub color_space: ColorSpace,
    /// Whether the file says what its colors mean.
    pub embed_profile: bool,
    /// Makes a PDF that programs far in the future can open: PDF/A.
    pub archive: bool,
    pub paper: Paper,
    /// The file's own name, if empty.
    pub title: String,
    pub author: String,
    /// What a PDF asks for before it opens. Empty for nothing.
    pub password: String,
}

#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Format {
    Pdf,
    Jpeg,
    Png,
    Tiff,
    Webp,
    Pnm,
    Postscript,
    Text,
}

/// How far pages are shrunk.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Shrink {
    /// Text at full detail over a softer background.
    Balanced,
    /// As `Balanced`, with a background softer still.
    Smallest,
    /// Every pixel as scanned.
    Lossless,
    /// Hardly at all.
    Off,
}

/// How pixels are packed where nothing is lost.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Compression {
    /// What makes the smallest file.
    Automatic,
    None,
    Zip,
    Lzw,
    Jbig2,
    Fax,
}

#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum ColorSpace {
    Srgb,
    AdobeRgb,
    DisplayP3,
}

/// The size of a PDF's pages.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Paper {
    /// Each page's own.
    Scan,
    Letter,
    A4,
}

/// What to do about a file that is there already.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Clash {
    /// Saves under the name with a number after it.
    Number,
    /// Saves nothing and answers [`ScannerReply::NameTaken`].
    Ask,
    Replace,
}

/// A file made.
#[derive(Clone, Debug, JsonSchema, PartialEq, Serialize)]
pub struct SavedFile {
    pub path: PathBuf,
    pub bytes: u64,
}

/// What came of reading a page's text.
#[derive(Clone, Copy, Debug, JsonSchema, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TextRead {
    NotAsked,
    Read,
    /// Tesseract is not installed.
    NoReader,
    /// Tesseract has no data for the language.
    NoLanguage,
}

/// A box on a page, in shares of its width and height, turned about the
/// box's middle.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// Degrees clockwise.
    pub angle: f64,
}

/// A point on a page, in shares of its width and height.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
pub struct Spot {
    #[serde(deserialize_with = "share")]
    pub x: f64,
    #[serde(deserialize_with = "share")]
    pub y: f64,
}

/// One color of a card, in sRGB: `#` and six hex digits each.
#[derive(Clone, Debug, JsonSchema, PartialEq, Serialize)]
pub struct CardColor {
    /// Its row, from 0. The grays under the rows have none.
    pub row: Option<u32>,
    pub column: u32,
    /// As its maker measured it.
    pub known: String,
    /// As the scanner sent it.
    pub before: String,
    /// As the profile puts it right.
    pub after: String,
}

/// How far a scan's colors are from a card's, by CIEDE2000: 1 is about the
/// least a person can see.
#[derive(Clone, Copy, Debug, JsonSchema, PartialEq, Serialize)]
pub struct CardDifference {
    /// The mean.
    pub usual: f64,
    pub largest: f64,
}

/// Quarter turns clockwise.
#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, JsonSchema, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Turns {
    None,
    Right,
    Half,
    Left,
}

/// ICC's ways to fit colors into a smaller space.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Intent {
    /// Shifts every color, so they keep their distance.
    Perceptual,
    /// Keeps the colors that fit, on the paper's white.
    Relative,
    /// As `Relative`, with the paper's own tint.
    Absolute,
    /// Keeps colors vivid.
    Saturation,
}

/// Stretches faded tones, each color by itself.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Fix {
    Off,
    /// Turns gray paper white.
    Paper,
    Picture,
}

/// The tones of all the colors together, then of each.
#[derive(Clone, Copy, Debug, Default, Deserialize, JsonSchema, PartialEq)]
#[serde(default)]
pub struct LevelsByColor {
    pub all: Levels,
    pub red: Levels,
    pub green: Levels,
    pub blue: Levels,
}

/// What turns black and white, from 0 to 1, and how light the middle is.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq)]
pub struct Levels {
    pub black: f32,
    /// 1 leaves the middle; more lightens it.
    pub gamma: f32,
    pub white: f32,
}

impl Default for Levels {
    fn default() -> Self {
        Self {
            black: 0.0,
            gamma: 1.0,
            white: 1.0,
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Colors {
    Color,
    Gray,
    BlackAndWhite,
}

/// A color that reads as paper.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Dropout {
    None,
    Red,
    Green,
    Blue,
}

/// How many pixels have each of the 256 values of each color.
#[derive(Clone, Debug, JsonSchema, PartialEq, Serialize)]
pub struct Histogram {
    pub red: Vec<u32>,
    pub green: Vec<u32>,
    pub blue: Vec<u32>,
}

/// A page on disk.
#[derive(Clone, Debug, JsonSchema, PartialEq, Serialize)]
pub struct Page {
    pub path: PathBuf,
    pub width: u32,
    pub height: u32,
}

/// Why the scanner did not do as asked, as the app words it.
#[derive(Clone, Copy, Debug, JsonSchema, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Trouble {
    /// SANE is not installed.
    NoSane,
    /// Another program is using the scanner.
    Busy,
    /// Paper is jammed in the feeder.
    Jammed,
    CoverOpen,
    /// This user may not use the scanner.
    AccessDenied,
    /// The scanner is off, unplugged or not answering.
    Unreachable,
    /// The scanner refuses the option's value, or a scan as set.
    Unsupported,
    /// The disk has no room for the files.
    DiskFull,
    /// This user may not save in the folder.
    FolderClosed,
    /// The file added is no picture or PDF that can be read.
    NotAPicture,
    /// The file does not list a color card's colors.
    NotACardFile,
    /// The scan does not show the card where its corners are.
    CardAmiss,
    /// The scan is too bright to tell the card's light colors apart.
    CardTooBright,
    /// Anything else.
    Other,
}

/// The dots an inch a page has. No scanner sees more, and a picture of one
/// pixel, as large as paper, has a tenth of one.
pub const DPI: std::ops::RangeInclusive<f64> = 0.1..=100_000.0;

fn dpi<'de, D: Deserializer<'de>>(from: D) -> Result<f64, D::Error> {
    let dpi = f64::deserialize(from)?;
    if DPI.contains(&dpi) {
        Ok(dpi)
    } else {
        Err(serde::de::Error::custom(format!(
            "no page has {dpi} dots an inch"
        )))
    }
}

/// How far across a page a spot is. A card that runs off the page has corners
/// beyond its edges, but not a whole page beyond.
fn share<'de, D: Deserializer<'de>>(from: D) -> Result<f64, D::Error> {
    let share = f64::deserialize(from)?;
    if (-1.0..=2.0).contains(&share) {
        Ok(share)
    } else {
        Err(serde::de::Error::custom(format!(
            "{share} is nowhere near the page"
        )))
    }
}

/// The JSON Schema of the protocol, for `wire/scanner.schema.json`.
pub fn schema() -> Schema {
    both_ways(
        "ScannerMessage",
        "A message between the Scanner app and `domicile-scanner`: a request, the service's reply to it, or an event.",
        |writing| vec![writing.subschema_for::<ScannerReply>(), writing.subschema_for::<ScannerEvent>()],
        |reading| vec![reading.subschema_for::<ScannerRequest>()],
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_has_dots_an_inch() {
        let blank = |dpi: &str| {
            serde_json::from_str::<ScannerRequest>(&format!(
                r#"{{"type":"blank","width":1,"height":1,"dpi":{dpi}}}"#
            ))
        };
        assert!(blank("300").is_ok());
        for none in ["0", "-300", "1e30"] {
            assert!(blank(none).is_err(), "{none}");
        }
    }
    #[test]
    fn a_cards_corners_are_near_the_page() {
        let spot = |x: &str| serde_json::from_str::<Spot>(&format!(r#"{{"x":{x},"y":0.5}}"#));
        assert!(spot("-0.1").is_ok());
        for far in ["-3", "1e30"] {
            assert!(spot(far).is_err(), "{far}");
        }
    }
}

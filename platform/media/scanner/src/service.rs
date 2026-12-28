//! Answers the app: one request at a time, on the thread that owns SANE.

use std::collections::VecDeque;
use std::fs::File;
use std::io::BufReader;
use std::path::Path;
use std::rc::Rc;
use std::sync::mpsc::{Receiver, TryRecvError};

use thiserror::Error;

use crate::adding::{self, BadFile};
use crate::card::{self, BadCard};
use crate::folder::{Folder, FolderError};
use crate::picture::{develop, things, BadPicture, Picture};
use crate::raster::{BadPage, Frame, Raster, Samples};
use crate::sane::{device_name, Sane, SaneError, Scanner, Shape, Started};
use crate::saving::{upright, BadReading, SaveError, Saver};
use crate::wire::{AddedPage, Page, ScannerEvent, ScannerReply, ScannerRequest, Trouble};

/// Sends to the app.
pub type Say<'a> = dyn FnMut(Said) -> std::io::Result<()> + 'a;

/// The bytes asked of a scanner at a time: a few rows, so a cancel is quick.
const READ_AT_ONCE: usize = 64 * 1024;

/// What the app sent: a request and its id, or why it could not be read.
pub struct Asked {
    pub id: u64,
    pub request: Result<ScannerRequest, String>,
}

/// What goes back to the app.
#[derive(Debug, PartialEq)]
pub enum Said {
    Reply { id: u64, reply: ScannerReply },
    Event(ScannerEvent),
}

/// Answers every request `asked` gives, until the app closes it.
///
/// Pages are kept in `folder`. `say` sends to the app, and its error ends the service.
pub fn serve(asked: Receiver<Asked>, folder: Folder, say: &mut Say<'_>) -> std::io::Result<()> {
    let mut inbox = Inbox {
        asked,
        waiting: VecDeque::new(),
        closed: false,
    };
    let mut service = Service {
        folder,
        sane: None,
        scanner: None,
        saver: Saver::default(),
    };
    while let Some(Asked { id, request }) = inbox.next() {
        let reply = match request {
            Ok(ScannerRequest::Scan) => service.scan(id, &mut inbox, say),
            Ok(request) => service.carry_out(request),
            Err(why) => Err(ServiceError::Unread(why)),
        };
        let reply = match reply {
            Ok(reply) => reply,
            Err(ServiceError::Unsaid(why)) => return Err(why),
            Err(why) => ScannerReply::Refused {
                trouble: why.trouble(),
                why: why.to_string(),
            },
        };
        say(Said::Reply { id, reply })?;
    }
    Ok(())
}

#[derive(Debug, Error)]
enum ServiceError {
    #[error(transparent)]
    Sane(#[from] SaneError),
    #[error(transparent)]
    Page(#[from] BadPage),
    #[error("no scanner is open")]
    NoneOpen,
    #[error("no scanner has a null byte in its name")]
    Name(#[from] std::ffi::NulError),
    #[error(transparent)]
    Folder(#[from] FolderError),
    #[error(transparent)]
    Picture(#[from] BadPicture),
    #[error(transparent)]
    Added(#[from] BadFile),
    #[error(transparent)]
    Card(#[from] BadCard),
    #[error(transparent)]
    Save(#[from] SaveError),
    #[error(transparent)]
    Reading(#[from] BadReading),
    #[error("the page could not be opened: {0}")]
    File(#[from] std::io::Error),
    #[error("the request could not be read: {0}")]
    Unread(String),
    #[error("the app could not be told: {0}")]
    Unsaid(std::io::Error),
}

impl ServiceError {
    fn trouble(&self) -> Trouble {
        match self {
            Self::Sane(why) => why.trouble(),
            Self::Save(why) => why.trouble(),
            Self::Card(why) => why.trouble(),
            Self::Folder(why) => why.trouble(),
            Self::Added(why) => why.trouble(),
            Self::NoneOpen
            | Self::Page(_)
            | Self::Picture(_)
            | Self::Reading(_)
            | Self::File(_)
            | Self::Name(_)
            | Self::Unread(_)
            | Self::Unsaid(_) => Trouble::Other,
        }
    }
}

/// The requests to answer. A scan reads ahead, for its cancel.
struct Inbox {
    asked: Receiver<Asked>,
    waiting: VecDeque<Asked>,
    closed: bool,
}

impl Inbox {
    /// The next request, or `None` once the app is gone.
    fn next(&mut self) -> Option<Asked> {
        self.waiting.pop_front().or_else(|| self.asked.recv().ok())
    }

    /// Whether the scan `id` should stop: the app canceled it, or is gone.
    fn stops(&mut self, id: u64) -> bool {
        while !self.closed {
            match self.asked.try_recv() {
                Ok(asked) => self.waiting.push_back(asked),
                Err(TryRecvError::Empty) => break,
                Err(TryRecvError::Disconnected) => self.closed = true,
            }
        }
        self.closed
            || self
                .waiting
                .iter()
                .any(|asked| asked.request == Ok(ScannerRequest::Cancel { scan: id }))
    }
}

/// SANE, once a request needs it, the open scanner, its pages and the files
/// being made of them.
struct Service {
    folder: Folder,
    sane: Option<Rc<Sane>>,
    scanner: Option<Scanner>,
    saver: Saver,
}

/// What a scan came to.
enum Scanned {
    Page(Raster),
    FeederEmpty,
    Canceled,
}

impl Service {
    fn carry_out(&mut self, request: ScannerRequest) -> Result<ScannerReply, ServiceError> {
        match request {
            ScannerRequest::Devices => Ok(ScannerReply::Devices {
                devices: self.sane()?.devices()?,
            }),
            ScannerRequest::Open { device } => {
                let name = device_name(&device)?;
                // Closed first: a scanner opens once at a time.
                self.scanner = None;
                self.scanner = Some(self.sane()?.open(&name)?);
                self.options()
            }
            ScannerRequest::Set { option, value } => {
                self.ready()?.set(option, &value)?;
                self.options()
            }
            ScannerRequest::SetAutomatic { option } => {
                self.ready()?.set_automatic(option)?;
                self.options()
            }
            ScannerRequest::Press { option } => {
                self.ready()?.press(option)?;
                self.options()
            }
            ScannerRequest::Finish => {
                self.ready()?;
                Ok(ScannerReply::Done)
            }
            ScannerRequest::Close => {
                self.scanner = None;
                Ok(ScannerReply::Done)
            }
            ScannerRequest::Remove { pages } => {
                for page in &pages {
                    self.saver.forget(page);
                    self.folder.remove(page)?;
                }
                Ok(ScannerReply::Done)
            }
            ScannerRequest::Tidy { keep } => {
                self.folder.tidy(&keep)?;
                Ok(ScannerReply::Done)
            }
            // The scan it names has ended: a running one reads it itself.
            ScannerRequest::Cancel { .. } => Ok(ScannerReply::Done),
            ScannerRequest::Develop {
                from,
                recipe,
                longest,
            } => {
                let made = develop(&read(&from)?, &recipe, longest)?;
                Ok(ScannerReply::Developed {
                    page: Page {
                        path: self
                            .folder
                            .add(|file| made.picture.write_png(file, recipe.deep))?,
                        width: made.picture.width(),
                        height: made.picture.height(),
                    },
                    histogram: made.histogram,
                    blank: made.blank,
                })
            }
            ScannerRequest::FindThings { from, dpi } => Ok(ScannerReply::Things {
                areas: things(&read(&from)?, dpi),
            }),
            ScannerRequest::FindUpright { from, dpi } => {
                let (text, turns) = upright(&read(&from)?, dpi)?;
                Ok(ScannerReply::Upright { turns, text })
            }
            ScannerRequest::FindCard { from, data } => Ok(ScannerReply::Card {
                corners: card::found(&read(&from)?, &card::known_colors(&data)?),
            }),
            ScannerRequest::MeasureCard {
                from,
                data,
                corners,
            } => {
                let card = card::measured(&read(&from)?, &card::known_colors(&data)?, &corners)?;
                Ok(ScannerReply::CardMeasured {
                    colors: card.colors,
                    before: card.before,
                    after: card.after,
                })
            }
            ScannerRequest::MakeProfile {
                from,
                data,
                corners,
                name,
            } => {
                let card = card::measured(&read(&from)?, &card::known_colors(&data)?, &corners)?;
                Ok(ScannerReply::ProfileMade {
                    path: self.folder.add_profile(&name, &card.profile(&name))?,
                })
            }
            ScannerRequest::Profiles => Ok(ScannerReply::Profiles {
                paths: self.folder.profiles()?,
            }),
            ScannerRequest::Refresh => self.options(),
            ScannerRequest::Add { path } => self.add(&path),
            ScannerRequest::Blank { width, height, dpi } => {
                let blank = Picture::blank(width as usize, height as usize)?;
                Ok(ScannerReply::Added {
                    pages: vec![self.kept(&blank, dpi)?],
                })
            }
            ScannerRequest::Prepare { page, making } => Ok(self.saver.prepare(&page, &making)?),
            ScannerRequest::Save {
                mut files,
                making,
                clash,
            } => {
                for file in &mut files {
                    file.path = self.folder.place(&file.path);
                }
                Ok(self.saver.save(&files, &making, clash)?)
            }
            ScannerRequest::Scan => unreachable!("`serve` scans"),
        }
    }

    /// The pages of the file at `path`, or none of them.
    fn add(&self, path: &Path) -> Result<ScannerReply, ServiceError> {
        let mut pages: Vec<AddedPage> = Vec::new();
        let read = adding::read(path, |added| -> Result<(), ServiceError> {
            pages.push(self.kept(&added.picture, added.dpi)?);
            Ok(())
        });
        match read {
            Ok(()) => Ok(ScannerReply::Added { pages }),
            Err(why) => {
                for added in &pages {
                    self.folder.remove(&added.page.path)?;
                }
                Err(why)
            }
        }
    }

    /// `picture` as a page of the app's.
    fn kept(&self, picture: &Picture, dpi: f64) -> Result<AddedPage, ServiceError> {
        Ok(AddedPage {
            page: Page {
                path: self
                    .folder
                    .add(|file| picture.write_png(file, picture.is_deep()))?,
                width: picture.width(),
                height: picture.height(),
            },
            dpi,
        })
    }

    /// SANE, loaded on first use so that a computer without it is told so.
    fn sane(&mut self) -> Result<Rc<Sane>, SaneError> {
        match &self.sane {
            Some(sane) => Ok(Rc::clone(sane)),
            None => Ok(Rc::clone(self.sane.insert(Sane::load()?))),
        }
    }

    fn scanner(&self) -> Result<&Scanner, ServiceError> {
        self.scanner.as_ref().ok_or(ServiceError::NoneOpen)
    }

    /// The open scanner with no scan running, as setting an option needs.
    fn ready(&self) -> Result<&Scanner, ServiceError> {
        let scanner = self.scanner()?;
        scanner.finish();
        Ok(scanner)
    }

    fn options(&self) -> Result<ScannerReply, ServiceError> {
        Ok(ScannerReply::Options {
            options: self.scanner()?.options(),
        })
    }

    /// Scans one page. The scan is left running for a feeder's
    /// next page, unless it failed, was canceled or found no page.
    fn scan(
        &self,
        id: u64,
        inbox: &mut Inbox,
        say: &mut Say<'_>,
    ) -> Result<ScannerReply, ServiceError> {
        let scanner = self.scanner()?;
        let scanned = page(scanner, id, inbox, say);
        if !matches!(scanned, Ok(Scanned::Page(_))) {
            scanner.finish();
        }
        match scanned? {
            Scanned::Page(raster) => Ok(ScannerReply::Scanned {
                page: Page {
                    path: self.folder.add(|file| raster.write_png(file))?,
                    width: raster.width,
                    height: raster.height,
                },
            }),
            Scanned::FeederEmpty => Ok(ScannerReply::FeederEmpty),
            Scanned::Canceled => Ok(ScannerReply::Canceled),
        }
    }
}

/// Reads one page from `scanner`, a frame at a time.
fn page(
    scanner: &Scanner,
    id: u64,
    inbox: &mut Inbox,
    say: &mut Say<'_>,
) -> Result<Scanned, ServiceError> {
    let mut frames = Vec::new();
    loop {
        // Starting a scan can take seconds, so a cancel is looked for first.
        if inbox.stops(id) {
            return Ok(Scanned::Canceled);
        }
        let shape = match scanner.start()? {
            Started::Frame(shape) => shape,
            Started::FeederEmpty => return Ok(Scanned::FeederEmpty),
        };
        let mut progress = Progress::new(id, &shape, frames.len());
        let mut bytes = Vec::with_capacity(shape.height.unwrap_or(0) * shape.bytes_per_row);
        let mut chunk = vec![0; READ_AT_ONCE];
        progress.reach(0, say)?;
        while let Some(got) = scanner.read(&mut chunk)? {
            bytes.extend_from_slice(&chunk[..got]);
            progress.reach(bytes.len(), say)?;
            if inbox.stops(id) {
                return Ok(Scanned::Canceled);
            }
        }
        frames.push(Frame {
            samples: shape.samples,
            width: shape.width,
            depth: shape.depth,
            bytes_per_row: shape.bytes_per_row,
            bytes,
        });
        if shape.last {
            return Ok(Scanned::Page(Raster::new(frames)?));
        }
    }
}

/// How much of a page has come, told at each percent.
struct Progress {
    scan: u64,
    /// The bytes in each frame, if known.
    frame: Option<usize>,
    frames: usize,
    before: usize,
    told: Option<Option<usize>>,
}

impl Progress {
    /// For the frame after `before` others.
    fn new(scan: u64, shape: &Shape, before: usize) -> Self {
        Self {
            scan,
            frame: shape.height.map(|height| height * shape.bytes_per_row),
            frames: match shape.samples {
                Samples::Gray | Samples::Rgb => 1,
                Samples::Red | Samples::Green | Samples::Blue => 3,
            },
            before,
            told: None,
        }
    }

    fn reach(&mut self, bytes: usize, say: &mut Say<'_>) -> Result<(), ServiceError> {
        let percent = self
            .frame
            .map(|frame| ((self.before * frame + bytes) * 100 / (self.frames * frame)).min(100));
        if self.told == Some(percent) {
            Ok(())
        } else {
            self.told = Some(percent);
            say(Said::Event(ScannerEvent::Progress {
                scan: self.scan,
                percent: percent.map(|percent| u32::try_from(percent).expect("at most 100")),
            }))
            .map_err(ServiceError::Unsaid)
        }
    }
}

fn read(from: &Path) -> Result<Picture, ServiceError> {
    Ok(Picture::read_png(BufReader::new(File::open(from)?))?)
}

#[cfg(test)]
mod tests {
    use std::io::ErrorKind;

    use super::*;

    #[test]
    fn a_page_that_does_not_fit_on_the_disk_says_so() {
        for full in [ErrorKind::StorageFull, ErrorKind::QuotaExceeded] {
            for why in [
                FolderError::File(full.into()),
                FolderError::Png(png::EncodingError::IoError(full.into())),
            ] {
                assert_eq!(ServiceError::from(why).trouble(), Trouble::DiskFull);
            }
        }
        let closed = FolderError::File(ErrorKind::PermissionDenied.into());
        assert_eq!(ServiceError::from(closed).trouble(), Trouble::Other);
    }
}

//! The compositor's own renderer, opened when a client's buffer or a cast
//! first needs it.
//!
//! The engine draws the desktop. The renderer only checks clients' buffers and
//! copies and casts their frames, and the graphics driver under it takes over
//! 20 MiB, so a desktop with no native window runs without it. What clients
//! are offered still depends on the driver, so at startup a short-lived
//! process of this program ([`Asking`]) loads it, says what it can do
//! ([`Abilities`]) and ends.

use std::ffi::OsString;
use std::path::PathBuf;
use std::process::{Child, Command, ExitCode, ExitStatus, Stdio};
use std::time::Instant;

use serde::{Deserialize, Serialize};
use smithay::backend::allocator::format::FormatSet;
use smithay::backend::allocator::{Format, Fourcc, Modifier};
use smithay::backend::renderer::gles::GlesRenderer;
use smithay::reexports::wayland_server::protocol::wl_shm;
use thiserror::Error;
use tracing::{debug, error};

use crate::dmabuf_import::{headless_renderer, DmabufImporter, ImportError};
use crate::gbm::Gbm;
use crate::shm_upload;

/// Starts this program as the process that says what the driver can do.
const ASK_FLAG: &str = "--graphics-abilities";

/// What the graphics driver can do, for what clients and casts are offered.
#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub struct Abilities {
    /// The DRM node it renders on. `None` for a software rasterizer.
    pub node: Option<PathBuf>,
    /// That node's `dev_t`, for clients to allocate on.
    pub main_device: Option<u64>,
    /// Whether libgbm allocates on the node, which copying shm frames needs.
    pub allocates: bool,
    /// The fourccs and modifiers of the buffers clients may hand over.
    dmabufs: Vec<(u32, u64)>,
    /// The `wl_shm` formats beyond the two every compositor offers.
    shm: Vec<u32>,
    /// The fourccs and modifiers it both draws into and samples.
    drawn: Vec<(u32, u64)>,
}

impl Abilities {
    fn of(renderer: &GlesRenderer, importer: &DmabufImporter, allocates: bool) -> Self {
        let drawn = shm_upload::drawn_formats(renderer);
        Self {
            node: importer.node().map(Into::into),
            main_device: importer.main_device(),
            allocates,
            dmabufs: pairs(&DmabufImporter::formats(renderer)),
            shm: shm_upload::shm_formats(renderer, &drawn)
                .into_iter()
                .map(u32::from)
                .collect(),
            drawn: pairs(&drawn),
        }
    }

    /// The formats to advertise on `zwp_linux_dmabuf_v1`.
    pub fn dmabufs(&self) -> Vec<Format> {
        formats(&self.dmabufs).collect()
    }

    /// The `wl_shm` formats to offer beyond the two every compositor offers.
    pub fn shm(&self) -> Vec<wl_shm::Format> {
        self.shm
            .iter()
            .map(|&format| wl_shm::Format::try_from(format).expect("Smithay named it"))
            .collect()
    }

    /// The formats it both draws into and samples.
    pub fn drawn(&self) -> FormatSet {
        formats(&self.drawn).collect()
    }
}

fn pairs(formats: &FormatSet) -> Vec<(u32, u64)> {
    formats
        .iter()
        .map(|format| (format.code as u32, format.modifier.into()))
        .collect()
}

fn formats(pairs: &[(u32, u64)]) -> impl Iterator<Item = Format> + '_ {
    pairs.iter().map(|&(code, modifier)| Format {
        code: Fourcc::try_from(code).expect("Smithay named it"),
        modifier: Modifier::from(modifier),
    })
}

/// Why it is not known what the driver can do.
#[derive(Debug, Error)]
pub enum NoAnswer {
    #[error("the process that loads the graphics driver did not start: {0}")]
    Start(std::io::Error),
    #[error("the process that loads the graphics driver could not be read: {0}")]
    Read(std::io::Error),
    #[error("the process that loads the graphics driver ended early ({0})")]
    Ended(ExitStatus),
    #[error("the process that loads the graphics driver answered nonsense: {0}")]
    Nonsense(#[from] serde_json::Error),
    #[error("{0}")]
    NoRenderer(String),
}

/// The process finding out what the driver can do.
pub struct Asking(Child);

impl Asking {
    /// Starts it, so the driver loads while the compositor starts up.
    pub fn start() -> Result<Self, NoAnswer> {
        // This very program, even once an update has replaced its file.
        Command::new("/proc/self/exe")
            .arg(ASK_FLAG)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .spawn()
            .map(Self)
            .map_err(NoAnswer::Start)
    }

    /// Waits for its answer.
    pub fn answer(self) -> Result<Abilities, NoAnswer> {
        let output = self.0.wait_with_output().map_err(NoAnswer::Read)?;
        if output.status.success() {
            serde_json::from_slice::<Result<Abilities, String>>(&output.stdout)?
                .map_err(NoAnswer::NoRenderer)
        } else {
            Err(NoAnswer::Ended(output.status))
        }
    }
}

/// Whether `arguments` start the process [`Asking`] asks.
pub fn asked_for(mut arguments: impl Iterator<Item = OsString>) -> bool {
    arguments.next().is_some_and(|flag| flag == ASK_FLAG)
}

/// Loads the driver and writes what it can do to stdout.
pub fn answer() -> ExitCode {
    let answer = headless_renderer()
        .map(|(renderer, importer)| {
            let allocates = shm_allocator(&importer).is_some();
            Abilities::of(&renderer, &importer, allocates)
        })
        .map_err(|err| format!("{err:?}"));
    serde_json::to_writer(std::io::stdout(), &answer).expect("the compositor reads the answer");
    ExitCode::SUCCESS
}

/// The libgbm device on the renderer's GPU, for copying shm frames.
///
/// `None` is logged here, since it blanks every shm window.
fn shm_allocator(importer: &DmabufImporter) -> Option<Gbm> {
    let Some(node) = importer.node() else {
        error!(
            "EGL renders on no DRM node — a software rasterizer — so there is no GPU to copy \
             shared-memory clients' frames onto; their windows will be blank"
        );
        return None;
    };
    match Gbm::open(node) {
        Ok(gbm) => Some(gbm),
        Err(err) => {
            error!(%err, "shared-memory clients' windows will be blank");
            None
        }
    }
}

/// The renderer that imports client dmabufs and reads back shm buffers.
pub struct Gpu {
    pub renderer: Box<GlesRenderer>,
    /// Allocates the buffers shm frames are copied into. `None` leaves shm
    /// clients blank, which was logged at startup.
    pub gbm: Option<Gbm>,
}

impl Gpu {
    /// Loads the driver into this process.
    pub fn open(abilities: &Abilities) -> Result<Self, ImportError> {
        let started = Instant::now();
        let (renderer, importer) = headless_renderer()?;
        let gbm = abilities
            .allocates
            .then(|| shm_allocator(&importer))
            .flatten();
        debug!(took = ?started.elapsed(), "loaded the graphics driver");
        Ok(Self {
            renderer: Box::new(renderer),
            gbm,
        })
    }

    pub fn renderer(&mut self) -> &mut GlesRenderer {
        &mut self.renderer
    }
}

/// What the driver can do, and the GPU once something needed it.
pub struct Graphics<G = Gpu> {
    abilities: Abilities,
    gpu: Opened<G>,
}

enum Opened<G> {
    NotYet,
    Open(G),
    /// It would not open, so nothing tries again.
    Failed,
}

impl<G> Graphics<G> {
    pub fn new(abilities: Abilities) -> Self {
        Self {
            abilities,
            gpu: Opened::NotYet,
        }
    }

    pub fn abilities(&self) -> &Abilities {
        &self.abilities
    }

    /// Opens the GPU with `open` unless that was tried before. The error comes
    /// back once.
    pub fn need<E>(&mut self, open: impl FnOnce(&Abilities) -> Result<G, E>) -> Result<(), E> {
        if matches!(self.gpu, Opened::NotYet) {
            self.gpu = Opened::Failed;
            self.gpu = Opened::Open(open(&self.abilities)?);
        }
        Ok(())
    }

    /// The GPU, if something needed it and it opened.
    pub fn gpu(&mut self) -> Option<&mut G> {
        match &mut self.gpu {
            Opened::Open(gpu) => Some(gpu),
            Opened::NotYet | Opened::Failed => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{Abilities, Graphics};
    use crate::dmabuf_import::{test_renderer, DmabufImporter};
    use crate::shm_upload;

    fn nothing() -> Abilities {
        Abilities {
            node: None,
            main_device: None,
            allocates: false,
            dmabufs: Vec::new(),
            shm: Vec::new(),
            drawn: Vec::new(),
        }
    }

    #[test]
    fn the_answer_says_what_the_renderer_would() {
        let renderer = test_renderer();
        let importer = DmabufImporter::on(Some("/dev/dri/renderD128".into()), Some(57984));
        let told = serde_json::to_vec(&Abilities::of(&renderer, &importer, true)).unwrap();

        let heard: Abilities = serde_json::from_slice(&told).unwrap();

        let drawn = shm_upload::drawn_formats(&renderer);
        assert_eq!(heard.node.as_deref(), importer.node());
        assert_eq!(heard.main_device, importer.main_device());
        assert!(heard.allocates);
        assert!(!heard.dmabufs().is_empty(), "llvmpipe imports buffers");
        assert!(heard
            .dmabufs()
            .iter()
            .eq(DmabufImporter::formats(&renderer).iter()));
        assert_eq!(heard.shm(), shm_upload::shm_formats(&renderer, &drawn));
        assert!(heard.drawn().iter().eq(drawn.iter()));
    }

    #[test]
    fn the_gpu_opens_once() {
        let mut graphics = Graphics::new(nothing());
        assert_eq!(graphics.gpu(), None);

        assert_eq!(graphics.need(|_| Ok::<_, &str>("first")), Ok(()));
        assert_eq!(graphics.need(|_| Ok::<_, &str>("second")), Ok(()));

        assert_eq!(graphics.gpu(), Some(&mut "first"));
    }

    #[test]
    fn a_gpu_that_does_not_open_is_said_once_and_not_tried_again() {
        let mut graphics = Graphics::<&str>::new(nothing());

        assert_eq!(graphics.need(|_| Err("no driver")), Err("no driver"));
        assert_eq!(graphics.need(|_| Ok::<_, &str>("later")), Ok(()));

        assert_eq!(graphics.gpu(), None);
    }
}

//! The pictures applications set through the Wallpaper portal.
//!
//! Each picture is copied into the state directory, so it outlives the
//! application's own file, and the choice is kept in `wallpaper.json` there,
//! so it outlives the compositor. The shell reads the copies by path. See
//! `docs/PORTALS.md`.

use std::fs;
use std::io::{self, Read as _};
use std::os::unix::fs::{OpenOptionsExt as _, PermissionsExt as _};
use std::path::{Path, PathBuf};

use domicile_protocol::{PortalWallpaper, WallpaperTarget};

use crate::uri::strictly_percent_decoded;

/// The record of what is set, in the store's directory.
const RECORD: &str = "wallpaper.json";

/// The most bytes a picture may have. An uncompressed 8K one has 133 MB.
const LARGEST: u64 = 256 * 1024 * 1024;

/// The pictures set, and where their copies live.
#[derive(Debug)]
pub struct Wallpapers {
    dir: PathBuf,
    chosen: PortalWallpaper,
}

impl Wallpapers {
    /// The store in `dir`. Nothing is set when it has no record yet.
    pub fn load(dir: PathBuf) -> io::Result<Self> {
        let chosen = match fs::read(dir.join(RECORD)) {
            Ok(bytes) => serde_json::from_slice(&bytes)?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => PortalWallpaper::default(),
            Err(error) => return Err(error),
        };
        Ok(Wallpapers { dir, chosen })
    }

    /// A store in `dir` with nothing set, whatever its record says. The next
    /// picture set replaces the record.
    pub fn empty(dir: PathBuf) -> Self {
        Wallpapers {
            dir,
            chosen: PortalWallpaper::default(),
        }
    }

    pub fn chosen(&self) -> &PortalWallpaper {
        &self.chosen
    }

    /// Copy `picture` in and set it on `target`. `stamp` names the copy, so a
    /// new picture has a new path and the shell reads it again. Copies no
    /// longer set are removed.
    pub fn set(
        &mut self,
        target: WallpaperTarget,
        picture: &Path,
        stamp: u64,
    ) -> io::Result<&PortalWallpaper> {
        // Asked before opening, since opening a pipe waits for its writer.
        let asked = fs::metadata(picture)?;
        if !asked.is_file() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("{} is not a file", picture.display()),
            ));
        }
        if asked.len() > LARGEST {
            return Err(too_large(picture));
        }
        fs::create_dir_all(&self.dir)?;
        let name = match picture.extension() {
            Some(extension) => format!("{}-{stamp}.{}", slot(target), extension.to_string_lossy()),
            None => format!("{}-{stamp}", slot(target)),
        };
        let copy = self.dir.join(name);
        copy_within(picture, &copy, LARGEST)?;
        let copy = Some(copy.to_string_lossy().into_owned());
        let mut chosen = self.chosen.clone();
        match target {
            WallpaperTarget::Background => chosen.background = copy,
            WallpaperTarget::Lockscreen => chosen.lockscreen = copy,
            WallpaperTarget::Both => {
                chosen.background = copy.clone();
                chosen.lockscreen = copy;
            }
        }
        let record = serde_json::to_vec(&chosen)?;
        write_atomically(&self.dir.join(RECORD), &record)?;
        let replaced = std::mem::replace(&mut self.chosen, chosen);
        for old in [replaced.background, replaced.lockscreen] {
            let kept = old == self.chosen.background || old == self.chosen.lockscreen;
            if let (Some(old), false) = (old, kept) {
                removed(&old)?;
            }
        }
        Ok(&self.chosen)
    }
}

/// Copies `picture` to `copy`. One with more than `largest` bytes leaves no
/// copy, even if it grew while it was read.
fn copy_within(picture: &Path, copy: &Path, largest: u64) -> io::Result<()> {
    let read = fs::File::open(picture)?;
    let permissions = read.metadata()?.permissions();
    // As private as the picture from the start, whatever the umask.
    let mut written = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(permissions.mode())
        .open(copy)?;
    written.set_permissions(permissions)?;
    let copied = io::copy(&mut read.take(largest + 1), &mut written)?;
    if copied > largest {
        fs::remove_file(copy)?;
        Err(too_large(picture))
    } else {
        Ok(())
    }
}

fn too_large(picture: &Path) -> io::Error {
    io::Error::new(
        io::ErrorKind::FileTooLarge,
        format!("{} has more than {LARGEST} bytes", picture.display()),
    )
}

/// Removes the copy at `path`. One already gone is removed: both targets may
/// name it, or the user deleted it.
fn removed(path: &str) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

/// The local file a `file://` URI names, or `None` for any other URI.
pub fn local_path(uri: &str) -> Option<PathBuf> {
    let path = uri.strip_prefix("file://")?;
    // `file://host/path` names another machine; only `file:///` is local.
    if !path.starts_with('/') {
        return None;
    }
    let bytes = strictly_percent_decoded(path)?;
    String::from_utf8(bytes).ok().map(PathBuf::from)
}

/// The prefix a copy for `target` is named with.
fn slot(target: WallpaperTarget) -> &'static str {
    match target {
        WallpaperTarget::Background => "background",
        WallpaperTarget::Lockscreen => "lockscreen",
        WallpaperTarget::Both => "both",
    }
}

/// Write beside `path` and rename over it, so a crash never leaves half a
/// record.
fn write_atomically(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let partial = path.with_extension("json.partial");
    fs::write(&partial, bytes)?;
    fs::rename(partial, path)
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc::channel;
    use std::thread;
    use std::time::Duration;

    use super::*;
    use crate::test_pipe::pipe_in;

    fn picture(dir: &Path, name: &str, bytes: &[u8]) -> PathBuf {
        let path = dir.join(name);
        fs::write(&path, bytes).expect("the picture is written");
        path
    }

    #[test]
    fn a_store_never_written_has_nothing_set() {
        let state = tempfile::tempdir().expect("a directory");

        let store = Wallpapers::load(state.path().join("wallpaper")).expect("it loads");

        assert_eq!(store.chosen(), &PortalWallpaper::default());
    }

    #[test]
    fn a_picture_is_copied_in_and_remembered() {
        let state = tempfile::tempdir().expect("a directory");
        let dir = state.path().join("wallpaper");
        let sky = picture(state.path(), "sky.jpg", b"sky");
        let mut store = Wallpapers::load(dir.clone()).expect("it loads");

        let chosen = store
            .set(WallpaperTarget::Background, &sky, 7)
            .expect("it is set")
            .clone();
        fs::remove_file(&sky).expect("the application's file goes");

        let copy = dir.join("background-7.jpg");
        assert_eq!(
            chosen,
            PortalWallpaper {
                background: Some(copy.to_string_lossy().into_owned()),
                lockscreen: None,
            }
        );
        assert_eq!(fs::read(&copy).expect("the copy stays"), b"sky");
        assert_eq!(
            Wallpapers::load(dir).expect("it loads").chosen(),
            &chosen,
            "the choice outlives the compositor"
        );
    }

    #[test]
    fn a_pipe_nobody_writes_to_is_not_waited_for() {
        let state = tempfile::tempdir().expect("a directory");
        let dir = state.path().join("wallpaper");
        let pipe = pipe_in(state.path(), "sky.jpg");
        let (told, heard) = channel();

        thread::spawn(move || {
            let mut store = Wallpapers::load(dir).expect("it loads");
            told.send(
                store
                    .set(WallpaperTarget::Background, &pipe, 7)
                    .map_err(|why| why.kind())
                    .err(),
            )
        });

        assert_eq!(
            heard.recv_timeout(Duration::from_secs(10)),
            Ok(Some(io::ErrorKind::InvalidInput))
        );
    }

    #[test]
    fn a_picture_past_the_largest_is_not_copied() {
        let state = tempfile::tempdir().expect("a directory");
        let dir = state.path().join("wallpaper");
        let sky = picture(state.path(), "sky.jpg", b"");
        fs::File::options()
            .write(true)
            .open(&sky)
            .and_then(|file| file.set_len(LARGEST + 1))
            .expect("it grows");
        let mut store = Wallpapers::load(dir.clone()).expect("it loads");

        let refused = store
            .set(WallpaperTarget::Background, &sky, 7)
            .map_err(|why| why.kind())
            .err();

        assert_eq!(refused, Some(io::ErrorKind::FileTooLarge));
        assert!(!dir.exists(), "nothing is copied");
    }

    #[test]
    fn a_picture_that_grows_past_the_largest_leaves_no_copy() {
        let state = tempfile::tempdir().expect("a directory");
        let sky = picture(state.path(), "sky.jpg", b"four");
        let copy = state.path().join("copy.jpg");

        let refused = copy_within(&sky, &copy, 3).map_err(|why| why.kind());

        assert_eq!(refused, Err(io::ErrorKind::FileTooLarge));
        assert!(!copy.exists());
        copy_within(&sky, &copy, 4).expect("it fits");
        assert_eq!(fs::read(&copy).expect("it is there"), b"four");
    }

    #[test]
    fn a_copy_goes_once_nothing_shows_it() {
        let state = tempfile::tempdir().expect("a directory");
        let dir = state.path().join("wallpaper");
        let mut store = Wallpapers::load(dir.clone()).expect("it loads");
        let sky = picture(state.path(), "sky.jpg", b"sky");
        let sea = picture(state.path(), "sea.png", b"sea");
        let moon = picture(state.path(), "moon.png", b"moon");

        store
            .set(WallpaperTarget::Both, &sky, 1)
            .expect("it is set");
        store
            .set(WallpaperTarget::Background, &sea, 2)
            .expect("it is set");
        assert!(
            dir.join("both-1.jpg").exists(),
            "the lock screen still shows it"
        );

        store
            .set(WallpaperTarget::Lockscreen, &moon, 3)
            .expect("it is set");
        assert!(!dir.join("both-1.jpg").exists());
        assert!(dir.join("background-2.png").exists());
    }

    #[test]
    fn a_picture_is_set_when_the_old_copy_is_already_gone() {
        let state = tempfile::tempdir().expect("a directory");
        let dir = state.path().join("wallpaper");
        let mut store = Wallpapers::load(dir.clone()).expect("it loads");
        let sky = picture(state.path(), "sky.jpg", b"sky");
        store
            .set(WallpaperTarget::Both, &sky, 1)
            .expect("it is set");
        fs::remove_file(dir.join("both-1.jpg")).expect("the copy is cleaned away");

        let chosen = store
            .set(WallpaperTarget::Both, &sky, 2)
            .expect("it is set");

        assert_eq!(
            chosen.background,
            Some(dir.join("both-2.jpg").to_string_lossy().into_owned())
        );
    }

    #[test]
    fn a_picture_set_for_both_replaces_one_set_for_both() {
        let state = tempfile::tempdir().expect("a directory");
        let dir = state.path().join("wallpaper");
        let mut store = Wallpapers::load(dir.clone()).expect("it loads");
        let sky = picture(state.path(), "sky.jpg", b"sky");
        let sea = picture(state.path(), "sea.jpg", b"sea");
        store
            .set(WallpaperTarget::Both, &sky, 1)
            .expect("it is set");

        let chosen = store
            .set(WallpaperTarget::Both, &sea, 2)
            .expect("it is replaced");

        let copy = Some(dir.join("both-2.jpg").to_string_lossy().into_owned());
        assert_eq!(
            chosen,
            &PortalWallpaper {
                background: copy.clone(),
                lockscreen: copy,
            }
        );
        assert!(!dir.join("both-1.jpg").exists());
    }

    #[test]
    fn only_a_local_file_uri_is_a_path() {
        assert_eq!(
            local_path("file:///home/u/My%20Pictures/sky.jpg"),
            Some(PathBuf::from("/home/u/My Pictures/sky.jpg"))
        );
        assert_eq!(local_path("file://elsewhere/sky.jpg"), None);
        assert_eq!(local_path("https://example.com/sky.jpg"), None);
        assert_eq!(local_path("file:///bad%2"), None);
    }
}

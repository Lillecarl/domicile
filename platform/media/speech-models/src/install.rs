//! Puts the model's files in its directory, each checked before it takes its
//! name.

use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use domicile_transcribe::model_files::ModelFile;
use sha2::{Digest, Sha256};
use thiserror::Error;

/// Why the model is not installed.
#[derive(Debug, Error)]
pub enum Failed<E> {
    #[error("{0}")]
    Fetch(E),
    /// It has been removed, so another try starts it over.
    #[error("{0} came damaged")]
    Damaged(&'static str),
    #[error("could not save it: {0}")]
    Disk(#[from] io::Error),
}

/// Gets each of `files` that `directory` lacks. `fetch` adds what is missing
/// to the end of the file it is given, which may hold the start already.
pub fn install<E>(
    directory: &Path,
    files: &[ModelFile],
    mut fetch: impl FnMut(&ModelFile, &Path) -> Result<(), E>,
) -> Result<(), Failed<E>> {
    fs::create_dir_all(directory)?;
    for file in files {
        let named = directory.join(file.name);
        if named.exists() {
            continue;
        }
        let part = part(directory, file);
        if size(&part)? < file.bytes {
            fetch(file, &part).map_err(Failed::Fetch)?;
        }
        if size(&part)? != file.bytes || sha256(&part)? != file.sha256 {
            fs::remove_file(&part)?;
            return Err(Failed::Damaged(file.name));
        }
        File::open(&part)?.sync_all()?;
        fs::rename(&part, &named)?;
    }
    Ok(())
}

/// The bytes of `files` that `directory` holds, finished or not.
pub fn held(directory: &Path, files: &[ModelFile]) -> io::Result<u64> {
    files
        .iter()
        .map(|file| Ok(size(&directory.join(file.name))? + size(&part(directory, file))?))
        .sum()
}

/// Where a file is while it downloads.
fn part(directory: &Path, file: &ModelFile) -> PathBuf {
    directory.join(format!("{}.part", file.name))
}

/// The bytes in the file at `path`, 0 when there is none.
fn size(path: &Path) -> io::Result<u64> {
    match fs::metadata(path) {
        Ok(found) => Ok(found.len()),
        Err(why) if why.kind() == io::ErrorKind::NotFound => Ok(0),
        Err(why) => Err(why),
    }
}

/// The SHA-256 of the file at `path`, in hexadecimal.
fn sha256(path: &Path) -> io::Result<String> {
    let mut file = File::open(path)?;
    let mut hash = Sha256::new();
    let mut read = vec![0; 1 << 20];
    loop {
        match file.read(&mut read)? {
            0 => break,
            count => hash.update(&read[..count]),
        }
    }
    Ok(hash
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    const HELLO: ModelFile = ModelFile {
        name: "hello",
        bytes: 5,
        sha256: "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
    };

    fn append(path: &Path, text: &str) {
        File::options()
            .create(true)
            .append(true)
            .open(path)
            .and_then(|mut file| file.write_all(text.as_bytes()))
            .expect("the file is written");
    }

    fn never(_: &ModelFile, _: &Path) -> Result<(), String> {
        panic!("nothing is left to fetch")
    }

    #[test]
    fn a_file_is_fetched_checked_and_named() {
        let kept = tempfile::tempdir().expect("a directory");
        let model = kept.path().join("speech/model");
        let fetched = install(&model, &[HELLO], |_, to| {
            append(to, "hello");
            Ok::<(), String>(())
        });
        assert!(fetched.is_ok());
        assert_eq!(
            fs::read_to_string(model.join("hello")).expect("the file"),
            "hello"
        );
        assert_eq!(held(&model, &[HELLO]).expect("a size"), 5);
        // What is here is not fetched again.
        assert!(install(&model, &[HELLO], never).is_ok());
    }

    #[test]
    fn a_stopped_download_goes_on_from_where_it_was() {
        let kept = tempfile::tempdir().expect("a directory");
        let stopped = install(kept.path(), &[HELLO], |_, to| {
            append(to, "hel");
            Err("offline")
        });
        assert!(matches!(stopped, Err(Failed::Fetch("offline"))));
        assert_eq!(held(kept.path(), &[HELLO]).expect("a size"), 3);
        assert!(!kept.path().join("hello").exists());

        let resumed = install(kept.path(), &[HELLO], |_, to| {
            append(to, "lo");
            Ok::<(), String>(())
        });
        assert!(resumed.is_ok());
        assert!(kept.path().join("hello").exists());
    }

    #[test]
    fn a_whole_part_is_only_checked() {
        let kept = tempfile::tempdir().expect("a directory");
        append(&kept.path().join("hello.part"), "hello");
        assert!(install(kept.path(), &[HELLO], never).is_ok());
    }

    #[test]
    fn a_damaged_file_is_removed() {
        let kept = tempfile::tempdir().expect("a directory");
        for wrong in ["jello", "hello there"] {
            let failed = install(kept.path(), &[HELLO], |_, to| {
                append(to, wrong);
                Ok::<(), String>(())
            });
            assert!(matches!(failed, Err(Failed::Damaged("hello"))));
            assert_eq!(held(kept.path(), &[HELLO]).expect("a size"), 0);
        }
    }
}

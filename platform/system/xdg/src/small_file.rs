//! Reads the small files other programs name, such as icons.

use std::fs::File;
use std::io::Read as _;
use std::path::Path;

/// The bytes of the file at `path`, or `None` if it is missing, is not a
/// regular file or has more than `largest`.
///
/// A pipe blocks its reader, and a device such as `/dev/zero` has no end and
/// says its length is 0.
pub fn read_small(path: &Path, largest: u64) -> Option<Vec<u8>> {
    // Asked before opening, since opening a pipe blocks too.
    if !path.metadata().ok()?.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    File::open(path)
        .ok()?
        .take(largest + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    (bytes.len() as u64 <= largest).then_some(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_regular_file_within_the_limit_is_read() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("icon.png");
        std::fs::write(&file, "12345678").unwrap();

        assert_eq!(read_small(&file, 8), Some(b"12345678".to_vec()));
        assert_eq!(read_small(&file, 7), None);
        assert_eq!(read_small(Path::new("/dev/null"), 8), None);
    }
}

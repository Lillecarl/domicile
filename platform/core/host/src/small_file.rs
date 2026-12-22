//! Reads the small files other programs name, such as icons.

use std::fs::File;
use std::io::Read as _;
use std::path::Path;

/// The bytes of the file at `path`, or `None` if it is missing, is not a
/// regular file or has more than `largest`.
///
/// A pipe blocks its reader, and a device such as `/dev/zero` has no end and
/// says its length is 0.
pub(crate) fn read_small(path: &Path, largest: u64) -> Option<Vec<u8>> {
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
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt as _;
    use std::sync::mpsc::channel;
    use std::thread;
    use std::time::Duration;

    use super::*;

    #[test]
    fn a_pipe_nobody_writes_to_is_not_waited_for() {
        let dir = tempfile::tempdir().unwrap();
        let pipe = dir.path().join("icon.png");
        let name = CString::new(pipe.as_os_str().as_bytes()).unwrap();
        // SAFETY: `name` is a C string that outlives the call.
        assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
        let (told, heard) = channel();

        thread::spawn(move || told.send(read_small(&pipe, 8)));

        assert_eq!(heard.recv_timeout(Duration::from_secs(10)), Ok(None));
    }
}

//! The thread that copies frames read off the GPU into stream buffers: a
//! frame near 5K takes milliseconds, which the Wayland thread does not have.

use std::sync::mpsc::{channel, Sender};
use std::sync::Arc;
use std::thread::JoinHandle;

use crate::casting::memory::Mapping;
use crate::casting::reads::ReadId;

/// Copies one frame at a time, in the order they are given.
///
/// Dropping it finishes the copies under way: the GPU's memory is unmapped
/// with the renderer, so it must be dropped first.
pub struct Copier<P> {
    copies: Option<Sender<(ReadId, P, Arc<Mapping>)>>,
    thread: Option<JoinHandle<()>>,
}

impl<P: AsRef<[u8]> + Send + 'static> Copier<P> {
    /// Starts the thread. It calls `copied` with each read once its frame is
    /// in its buffer.
    pub fn new(copied: impl Fn(ReadId) + Send + 'static) -> Self {
        let (copies, asked) = channel::<(ReadId, P, Arc<Mapping>)>();
        let thread = std::thread::Builder::new()
            .name("cast-copy".to_string())
            .spawn(move || {
                for (read, pixels, target) in asked {
                    // SAFETY: the buffer is lent to the compositor until
                    // `copied` is heard, and no two reads are into one.
                    unsafe { target.bytes() }.copy_from_slice(pixels.as_ref());
                    drop(pixels);
                    copied(read);
                }
            })
            .expect("the copying thread starts");
        Self {
            copies: Some(copies),
            thread: Some(thread),
        }
    }

    /// Copies `pixels` over all of `target` for `read`.
    pub fn copy(&self, read: ReadId, pixels: P, target: Arc<Mapping>) {
        self.copies
            .as_ref()
            .expect("taken only as this drops")
            .send((read, pixels, target))
            .unwrap_or_else(|_| panic!("the copying thread runs until this drops"));
    }
}

impl<P> Drop for Copier<P> {
    fn drop(&mut self) {
        // The thread ends once nothing can ask it to copy.
        drop(self.copies.take());
        let thread = self.thread.take().expect("joined once");
        if thread.join().is_err() {
            tracing::error!("the thread that copies cast frames panicked");
        }
    }
}

//! The frames being read off the GPU for streams that take shared memory.
//!
//! A read waits for the GPU and then to be copied, both off the Wayland
//! thread. Frames leave in the order they started, whichever stream they are
//! for: the GPU draws them in order, and one thread copies them.

use std::collections::VecDeque;
use std::sync::Arc;

use domicile_casting::{Rect, StreamId};

use crate::casting::cursor::{Plan, Sprite};
use crate::casting::producer::{BufferId, ToPipewire};

/// The most frames of one stream read at once. Two let the GPU draw the next
/// while the last is copied; more would only make every frame later.
pub const MOST: usize = 2;

/// A read, numbered in the order they start.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct ReadId(u64);

/// What a read's stream is told once its buffer is filled.
pub struct Frame {
    pub stream: StreamId,
    pub buffer: BufferId,
    pub damage: Vec<Rect>,
    pub cursor: Plan,
    pub sprite: Option<Arc<Sprite>>,
}

impl Frame {
    /// The request to queue the frame, whose GPU work signals `fence`.
    pub fn filled(self, fence: Option<std::os::fd::OwnedFd>) -> ToPipewire {
        ToPipewire::Filled {
            stream: self.stream,
            buffer: self.buffer,
            damage: self.damage,
            cursor: self.cursor,
            sprite: self.sprite,
            fence,
        }
    }
}

/// Every read under way. `P` is what a frame lands in.
pub struct Reads<P> {
    next: u64,
    /// The reads numbered below this landed, forgotten ones included.
    landed: u64,
    /// Oldest first.
    under_way: VecDeque<Read<P>>,
}

struct Read<P> {
    id: ReadId,
    frame: Frame,
    /// `None` once it landed and is being copied.
    landing: Option<P>,
}

impl<P> Default for Reads<P> {
    fn default() -> Self {
        Self {
            next: 0,
            landed: 0,
            under_way: VecDeque::new(),
        }
    }
}

impl<P> Reads<P> {
    /// The GPU was asked to read `frame` into `landing`.
    pub fn started(&mut self, frame: Frame, landing: P) -> ReadId {
        let id = ReadId(self.next);
        self.next += 1;
        self.under_way.push_back(Read {
            id,
            frame,
            landing: Some(landing),
        });
        id
    }

    /// Whether nothing is being read.
    pub fn is_empty(&self) -> bool {
        self.under_way.is_empty()
    }

    /// How many frames of `stream` are being read.
    pub fn of(&self, stream: StreamId) -> usize {
        self.under_way
            .iter()
            .filter(|read| read.frame.stream == stream)
            .count()
    }

    /// The GPU finished read `id`, so every one before it too. Returns those
    /// now to be copied, oldest first.
    pub fn landed(&mut self, id: ReadId) -> Vec<(ReadId, StreamId, P)> {
        self.landed = self.landed.max(id.0 + 1);
        self.under_way
            .iter_mut()
            .take_while(|read| read.id <= id)
            .filter_map(|read| Some((read.id, read.frame.stream, read.landing.take()?)))
            .collect()
    }

    /// The newest read, if the GPU may still be at it.
    pub fn on_the_gpu(&self) -> Option<ReadId> {
        (self.landed < self.next).then(|| ReadId(self.next - 1))
    }

    /// Whether the GPU finished read `id`.
    pub fn has_landed(&self, id: ReadId) -> bool {
        id.0 < self.landed
    }

    /// Read `id` was copied. Returns its frame, unless it was forgotten.
    pub fn copied(&mut self, id: ReadId) -> Option<Frame> {
        let at = self.under_way.iter().position(|read| read.id == id)?;
        self.under_way.remove(at).map(|read| read.frame)
    }

    /// `buffer` of `stream` is gone. Returns the damage of the frame being
    /// read into it, which its consumer will not see.
    pub fn forget(&mut self, stream: StreamId, buffer: BufferId) -> Option<Vec<Rect>> {
        let at = self
            .under_way
            .iter()
            .position(|read| read.frame.stream == stream && read.frame.buffer == buffer)?;
        self.under_way.remove(at).map(|read| read.frame.damage)
    }

    /// Every buffer of `stream` is gone.
    pub fn forget_stream(&mut self, stream: StreamId) {
        self.under_way.retain(|read| read.frame.stream != stream);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ONE: StreamId = StreamId::numbered(1);
    const OTHER: StreamId = StreamId::numbered(2);

    fn frame(stream: StreamId, buffer: u32) -> Frame {
        Frame {
            stream,
            buffer: BufferId(buffer),
            damage: vec![(buffer as i32, 0, 1, 1)],
            cursor: Plan::Nothing,
            sprite: None,
        }
    }

    fn landings(landed: Vec<(ReadId, StreamId, &'static str)>) -> Vec<&'static str> {
        landed.into_iter().map(|(_, _, landing)| landing).collect()
    }

    /// The loop may hear of two fences that signaled together in either order.
    #[test]
    fn a_read_that_lands_lands_those_before_it_once() {
        let mut reads = Reads::default();
        let first = reads.started(frame(ONE, 0), "first");
        let second = reads.started(frame(OTHER, 0), "second");
        reads.started(frame(ONE, 1), "third");

        assert_eq!(landings(reads.landed(second)), ["first", "second"]);
        assert_eq!(landings(reads.landed(first)), [""; 0]);
    }

    #[test]
    fn a_read_counts_for_its_stream_until_it_is_copied() {
        let mut reads = Reads::default();
        let first = reads.started(frame(ONE, 0), ());
        reads.started(frame(OTHER, 0), ());
        reads.landed(first);
        assert_eq!(reads.of(ONE), 1, "being copied");

        let copied = reads.copied(first).expect("its frame");

        assert_eq!(copied.buffer, BufferId(0));
        assert_eq!((reads.of(ONE), reads.of(OTHER)), (0, 1));
    }

    /// The GPU goes on reading a frame its stream no longer wants.
    #[test]
    fn a_forgotten_read_is_on_the_gpu_until_it_lands() {
        let mut reads = Reads::default();
        assert_eq!(reads.on_the_gpu(), None);
        let read = reads.started(frame(ONE, 0), ());
        reads.forget_stream(ONE);
        assert_eq!(reads.on_the_gpu(), Some(read));

        reads.landed(read);

        assert!(reads.has_landed(read));
        assert_eq!(reads.on_the_gpu(), None);
    }

    #[test]
    fn a_read_into_a_buffer_that_went_gives_back_its_damage_and_is_not_sent() {
        let mut reads = Reads::default();
        let copying = reads.started(frame(ONE, 3), "copying");
        let drawing = reads.started(frame(ONE, 4), "drawing");
        reads.landed(copying);

        assert_eq!(reads.forget(OTHER, BufferId(3)), None);
        assert_eq!(reads.forget(ONE, BufferId(3)), Some(vec![(3, 0, 1, 1)]));
        assert_eq!(reads.forget(ONE, BufferId(4)), Some(vec![(4, 0, 1, 1)]));

        assert!(reads.copied(copying).is_none());
        assert_eq!(landings(reads.landed(drawing)), [""; 0]);
    }
}

//! Tracks which client buffers the engine holds and returns them to clients.
//!
//! Viz samples a client's dmabuf directly, so the compositor may send
//! `wl_buffer.release` only after viz releases the buffer. Releasing earlier
//! lets the client draw into a buffer on screen.
//!
//! A hold that a newer commit replaced has a deadline, timed from that commit.
//! Past it a client's buffer is released anyway and the caller logs an error,
//! so a missing release cannot stop a client forever. The commit starts it
//! whether or not its frame reaches viz: one waiting for its import, or
//! refused, still replaces the hold for the client. Chromium draws nothing
//! until every buffer of its last frame comes back, so such a hold kept would
//! freeze its window for good. The
//! newest hold for a surface has no deadline: viz keeps it because it is the
//! frame on screen, for as long as the client is idle.
//!
//! Only a client's own buffer is taken back, since only its client waits on
//! it. The compositor's copy of an shm frame stays with viz past the deadline
//! and is reported once instead: [`crate::uploads`] allocates another copy
//! when every one is out, so taking it back frees nothing, and copying the
//! next frame into it while viz still shows it tears the window.
//!
//! A copy's deadline runs from the first display draw that starts after viz
//! took a newer frame of its window (`Event::FrameDone`), as `Event::Presented`
//! reports it. Viz acks a frame it never drew when a newer one replaces it, but
//! the display keeps the last frame it drew until it draws again, and a machine
//! under load can take longer than the deadline to get there. Kept past the
//! deadline after that draw, the copy is leaked or viz stalled, and only that is
//! reported. A display that never draws again reports nothing.
//!
//! A buffer viz gave back (`Event::Returned`) has no deadline. Its release
//! waits only for viz's GPU reads of it to end, which a busy GPU can put off
//! past the deadline, and taking it back sooner would let its client, or the
//! next copy, draw into it while the GPU still reads it. An older engine never
//! says so, and its buffers keep their deadlines until released.
//!
//! The cost is memory while viz is stuck. A stalled viz leaves out a copy for
//! each frame the window commits meanwhile, which come back when viz catches
//! up. A copy viz leaks stays out until its window closes or the engine is
//! lost. Each one is logged when it overstays.
//!
//! A client that renders in place into a single dmabuf is not covered: its
//! only hold is its newest, so it is never taken back. Shm frames are copied
//! and released at once, and GL swapchains are at least double-buffered.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use crate::engine::{BufferId, SurfaceId};

/// How long viz may keep a superseded buffer before the compositor takes a
/// client's back, or reports its own copy of an shm frame.
///
/// Tens of frames at 60Hz, so a slow machine under load does not trip it.
pub const HOLD_DEADLINE: Duration = Duration::from_millis(500);

/// A buffer the engine was given and has not handed back.
#[derive(Debug)]
struct Held<B> {
    buffer: B,
    /// The number its surface's frame went up by, as
    /// `crate::engine_surfaces::Surfaces::submitted` counts them.
    frame: u64,
    /// When a newer commit for the same surface replaced this one. A client
    /// buffer's deadline starts here. `None` while it is the frame on screen.
    superseded: Option<Instant>,
    /// When viz reported taking a newer frame of its surface, on
    /// `CLOCK_MONOTONIC`.
    outdrawn: Option<Duration>,
    /// When the compositor heard of a display draw that started after
    /// `outdrawn`. A copy's deadline starts here.
    drawn_past: Option<Instant>,
    /// When viz gave it back, its GPU reads of it perhaps still running. It
    /// has no deadline from then.
    returned: Option<Instant>,
    /// Whether [`HeldBuffers::overstayed`] has reported it.
    reported: bool,
}

impl<B: AtTheDeadline> Held<B> {
    /// When its deadline started, if it has: for a client's buffer, the
    /// commit that replaced it, since its client waits from then; for a copy,
    /// a draw after viz took a newer frame, since viz shows the copy until
    /// then.
    fn deadline_from(&self) -> Option<Instant> {
        if self.returned.is_some() {
            return None;
        }
        self.viz_deadline_from()
    }

    /// When its deadline started, as for [`Held::deadline_from`], whether or
    /// not viz has given it back since.
    fn viz_deadline_from(&self) -> Option<Instant> {
        if self.buffer.taken_back() {
            self.superseded
        } else {
            self.drawn_past
        }
    }

    /// Whether its deadline started at least `deadline` before `now`.
    fn overdue(&self, now: Instant, deadline: Duration) -> bool {
        self.deadline_from()
            .is_some_and(|from| now.duration_since(from) >= deadline)
    }
}

/// What the deadline does to a held buffer.
pub trait AtTheDeadline {
    /// True to take it back, since its owner waits on it. False to leave it
    /// with viz and report it: nothing waits on it, and drawing into it while
    /// viz shows it would tear.
    fn taken_back(&self) -> bool;
}

/// Why a buffer came back.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Returned {
    /// Viz released it.
    Released,
    /// It sat past [`HOLD_DEADLINE`] and was taken back so the client can
    /// draw. The caller logs an error.
    Expired,
    /// The surface or the engine went away, so nothing will release it.
    Abandoned,
}

/// Everything a lost engine was holding. See [`HeldBuffers::take_all`].
#[derive(Debug)]
pub struct Taken<B> {
    /// The frame each surface had on screen. The caller submits it to the new
    /// engine and must not release it.
    pub on_screen: Vec<((SurfaceId, BufferId), B)>,
    /// Frames a newer one had replaced. The caller releases each to its
    /// client.
    pub superseded: Vec<((SurfaceId, BufferId), B)>,
}

/// The buffers the engine is holding, by surface and then buffer id.
///
/// `BrokeredFrameSink` counts buffer ids per sink, so ids are unique only
/// within a surface. Keying on the id alone lets one window's hold evict
/// another's, and the evicted client never gets its release. Keying by surface
/// first keeps a commit's work to its own window's holds.
#[derive(Debug)]
pub struct HeldBuffers<B> {
    held: HashMap<SurfaceId, HashMap<BufferId, Held<B>>>,
    deadline: Duration,
}

impl<B> Default for HeldBuffers<B> {
    fn default() -> Self {
        Self::with_deadline(HOLD_DEADLINE)
    }
}

impl<B> HeldBuffers<B> {
    pub fn with_deadline(deadline: Duration) -> Self {
        Self {
            held: HashMap::new(),
            deadline,
        }
    }

    /// Whether anything is outstanding, or any surface is still listed.
    #[cfg(test)]
    pub fn is_empty(&self) -> bool {
        self.held.is_empty()
    }

    /// Holds `buffer` as `surface`'s frame number `frame`, on screen, and
    /// marks every other hold on `surface` replaced at `now`.
    ///
    /// Resubmitting a held id returns the previous entry. It is the same
    /// buffer, which viz now holds, so the caller must drop it without
    /// releasing it.
    pub fn hold(
        &mut self,
        surface: SurfaceId,
        id: BufferId,
        frame: u64,
        buffer: B,
        now: Instant,
    ) -> Option<B> {
        self.replaced(surface, now);
        self.held
            .entry(surface)
            .or_default()
            .insert(
                id,
                Held {
                    buffer,
                    frame,
                    superseded: None,
                    outdrawn: None,
                    drawn_past: None,
                    returned: None,
                    reported: false,
                },
            )
            .map(|previous| previous.buffer)
    }

    /// `surface`'s client committed a newer buffer at `now`: start the
    /// deadline of the frame on screen, whether or not the newer one goes up.
    pub fn replaced(&mut self, surface: SurfaceId, now: Instant) {
        for held in self
            .held
            .get_mut(&surface)
            .into_iter()
            .flat_map(HashMap::values_mut)
        {
            if held.superseded.is_none() {
                held.superseded = Some(now);
            }
        }
    }

    /// Viz took `surface`'s frame number `frame`, heard at `at` on
    /// `CLOCK_MONOTONIC` (`Event::FrameDone`): it activated no older one
    /// since, so the display lets go of older frames' copies at its next
    /// draw.
    pub fn frame_done(&mut self, surface: SurfaceId, frame: u64, at: Duration) {
        for held in self
            .held
            .get_mut(&surface)
            .into_iter()
            .flat_map(HashMap::values_mut)
        {
            if held.frame < frame && held.outdrawn.is_none() {
                held.outdrawn = Some(at);
            }
        }
    }

    /// The display started a draw at `draw_start` on `CLOCK_MONOTONIC`
    /// (`Event::Presented`), heard at `now`: it draws no frame viz had
    /// replaced before then, so their copies' deadlines start.
    pub fn display_drew(&mut self, draw_start: Duration, now: Instant) {
        for held in self.held.values_mut().flat_map(HashMap::values_mut) {
            if held.drawn_past.is_none() && held.outdrawn.is_some_and(|at| at < draw_start) {
                held.drawn_past = Some(now);
            }
        }
    }

    /// Viz gave `id` on `surface` back at `now` (`Event::Returned`), and
    /// releases it once its GPU reads of it end: its deadline stops.
    pub fn returned(&mut self, surface: SurfaceId, id: BufferId, now: Instant) {
        if let Some(held) = self
            .held
            .get_mut(&surface)
            .and_then(|holds| holds.get_mut(&id))
        {
            held.returned.get_or_insert(now);
        }
    }

    /// Removes `id` on `surface` and returns its buffer. A release viz sent
    /// goes through [`HeldBuffers::release_from_viz`].
    pub fn release(&mut self, surface: SurfaceId, id: BufferId) -> Option<B> {
        self.remove(surface, id).map(|held| held.buffer)
    }

    fn remove(&mut self, surface: SurfaceId, id: BufferId) -> Option<Held<B>> {
        let holds = self.held.get_mut(&surface)?;
        let removed = holds.remove(&id);
        if holds.is_empty() {
            self.held.remove(&surface);
        }
        removed
    }

    /// Whether viz holds `id` on `surface`.
    pub fn holds(&self, surface: SurfaceId, id: BufferId) -> bool {
        self.held
            .get(&surface)
            .is_some_and(|holds| holds.contains_key(&id))
    }

    /// The frame on screen for `surface`: its newest hold, if viz has not
    /// released it.
    pub fn on_screen(&self, surface: SurfaceId) -> Option<(BufferId, &B)> {
        self.held
            .get(&surface)?
            .iter()
            .find(|(_, held)| held.superseded.is_none())
            .map(|(id, held)| (*id, &held.buffer))
    }

    /// Removes every hold after the engine is lost, split into each surface's
    /// on-screen frame and the rest.
    ///
    /// The new engine knows none of these ids, so nothing may stay held.
    /// Resubmitting the on-screen frames keeps windows from coming back blank.
    pub fn take_all(&mut self) -> Taken<B> {
        let (kept, returned) = self
            .held
            .drain()
            .flat_map(|(surface, holds)| {
                holds
                    .into_iter()
                    .map(move |(id, held)| ((surface, id), held))
            })
            .partition::<Vec<_>, _>(|(_, held)| held.superseded.is_none());
        Taken {
            on_screen: kept
                .into_iter()
                .map(|(key, held)| (key, held.buffer))
                .collect(),
            superseded: returned
                .into_iter()
                .map(|(key, held)| (key, held.buffer))
                .collect(),
        }
    }

    /// Removes every hold for `surface` after the surface is gone.
    pub fn abandon(&mut self, surface: SurfaceId) -> Vec<((SurfaceId, BufferId), B)> {
        self.held
            .remove(&surface)
            .unwrap_or_default()
            .into_iter()
            .map(|(id, held)| ((surface, id), held.buffer))
            .collect()
    }
}

impl<B: AtTheDeadline> HeldBuffers<B> {
    /// Viz released `id` on `surface`, heard at `now` (`Event::Released`).
    ///
    /// One viz gave back in time, whose GPU reads then ran past the deadline,
    /// is logged with how long each took: that wait is the GPU's, not viz
    /// keeping it.
    pub fn release_from_viz(
        &mut self,
        surface: SurfaceId,
        id: BufferId,
        now: Instant,
    ) -> Option<B> {
        let held = self.remove(surface, id)?;
        if let (Some(from), Some(returned)) = (held.viz_deadline_from(), held.returned) {
            if now.saturating_duration_since(from) >= self.deadline {
                tracing::debug!(
                    ?surface,
                    buffer = id,
                    viz_ms = returned.saturating_duration_since(from).as_millis(),
                    gpu_ms = now.saturating_duration_since(returned).as_millis(),
                    "viz gave a buffer back in time, and its GPU reads of it ended past the \
                     deadline"
                );
            }
        }
        Some(held.buffer)
    }

    /// Removes and returns every superseded buffer past its deadline that is
    /// [taken back](AtTheDeadline::taken_back). The caller logs each one.
    ///
    /// The newest hold for a surface never expires: viz keeps it because it is
    /// on screen. The deadline runs from replacement, so viz has time to draw
    /// the newer frame before the old one is taken back.
    pub fn expired(&mut self, now: Instant) -> Vec<((SurfaceId, BufferId), B)> {
        let deadline = self.deadline;
        let expired = self
            .held
            .iter_mut()
            .flat_map(|(surface, holds)| {
                holds
                    .extract_if(|_, held| held.buffer.taken_back() && held.overdue(now, deadline))
                    .map(|(id, held)| ((*surface, id), held.buffer))
            })
            .collect();
        self.held.retain(|_, holds| !holds.is_empty());
        expired
    }

    /// Every copy viz kept past its deadline after taking a newer frame, each
    /// reported only the first time. The caller logs each one. Viz's
    /// release still hands it back.
    pub fn overstayed(&mut self, now: Instant) -> Vec<(SurfaceId, BufferId)> {
        let deadline = self.deadline;
        let mut overstayed = Vec::new();
        for (surface, holds) in &mut self.held {
            for (id, held) in holds.iter_mut() {
                if !held.buffer.taken_back() && !held.reported && held.overdue(now, deadline) {
                    held.reported = true;
                    overstayed.push((*surface, *id));
                }
            }
        }
        overstayed
    }

    /// When the soonest superseded hold is due to be taken back or reported,
    /// if any is.
    pub fn next_expiry(&self) -> Option<Instant> {
        self.held
            .values()
            .flat_map(HashMap::values)
            .filter(|held| !held.reported)
            .filter_map(Held::deadline_from)
            .min()
            .map(|from| from + self.deadline)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SURFACE: SurfaceId = 1;

    /// A client's buffer, which its client waits on.
    impl AtTheDeadline for &str {
        fn taken_back(&self) -> bool {
            true
        }
    }

    /// The compositor's copy of a client's shm frame.
    #[derive(Debug, PartialEq)]
    struct Copied(&'static str);

    impl AtTheDeadline for Copied {
        fn taken_back(&self) -> bool {
            false
        }
    }

    // Copying the next frame into a copy viz still shows tears the window,
    // and a stalled viz can show it past the deadline.
    #[test]
    fn a_superseded_copy_stays_with_viz_and_is_reported_once() {
        let now = Instant::now();
        let mut held = HeldBuffers::with_deadline(Duration::from_millis(500));
        held.hold(SURFACE, 1, 1, Copied("old"), now);
        held.hold(SURFACE, 2, 2, Copied("new"), at(now, 50));
        held.frame_done(SURFACE, 2, mono(100));
        held.display_drew(mono(110), at(now, 120));

        assert_eq!(held.next_expiry(), Some(at(now, 620)));
        assert!(
            held.expired(at(now, 620)).is_empty(),
            "a copy taken back would be drawn into while viz may show it"
        );
        assert_eq!(held.overstayed(at(now, 620)), vec![(SURFACE, 1)]);
        assert!(
            held.overstayed(at(now, 5_000)).is_empty(),
            "it is reported once"
        );
        assert_eq!(
            held.next_expiry(),
            None,
            "or the loop would wake for it again and again"
        );
        assert_eq!(
            held.release(SURFACE, 1),
            Some(Copied("old")),
            "viz's release still hands it back"
        );
    }

    // A client's buffer is taken back on time beside a copy left with viz.
    #[test]
    fn only_a_clients_buffer_is_taken_back() {
        let now = Instant::now();
        let mut held: HeldBuffers<Result<&str, Copied>> =
            HeldBuffers::with_deadline(Duration::from_millis(500));
        held.hold(SURFACE, 1, 1, Err(Copied("copy")), now);
        held.hold(SURFACE, 2, 2, Ok("client"), at(now, 10));
        held.frame_done(SURFACE, 2, mono(10));
        held.display_drew(mono(11), at(now, 10));
        held.hold(SURFACE, 3, 3, Ok("on screen"), at(now, 20));

        assert_eq!(
            held.expired(at(now, 600)),
            vec![((SURFACE, 2), Ok("client"))]
        );
        assert_eq!(held.overstayed(at(now, 600)), vec![(SURFACE, 1)]);
    }

    // A loaded machine can take longer than the deadline to take the newer
    // frame, and viz shows the copy until it does: that is no leak.
    #[test]
    fn a_copys_deadline_waits_for_viz_to_take_a_newer_frame() {
        let now = Instant::now();
        let mut held = HeldBuffers::with_deadline(Duration::from_millis(500));
        held.hold(SURFACE, 1, 1, Copied("old"), now);
        held.hold(SURFACE, 2, 2, Copied("new"), at(now, 100));
        held.display_drew(mono(4_000), at(now, 4_000));

        assert_eq!(held.next_expiry(), None, "viz still shows the old one");
        assert!(held.overstayed(at(now, 5_000)).is_empty());

        held.frame_done(SURFACE, 2, mono(5_000));
        held.display_drew(mono(5_010), at(now, 5_020));

        assert_eq!(held.next_expiry(), Some(at(now, 5_520)));
        assert!(held.overstayed(at(now, 5_519)).is_empty());
        assert_eq!(held.overstayed(at(now, 5_520)), vec![(SURFACE, 1)]);
    }

    // Viz acks a frame it never drew as soon as a newer one replaces it, but
    // the display keeps the frame it last drew until it draws again, which a
    // loaded machine can put off past the deadline: that is no leak either.
    #[test]
    fn a_copys_deadline_waits_for_the_display_to_draw_after_viz_took_a_newer_frame() {
        let now = Instant::now();
        let mut held = HeldBuffers::with_deadline(Duration::from_millis(500));
        held.hold(SURFACE, 1, 1, Copied("drawn last"), now);
        held.hold(SURFACE, 2, 2, Copied("newer"), at(now, 10));
        held.frame_done(SURFACE, 2, mono(20));
        held.display_drew(mono(15), at(now, 900));

        assert_eq!(
            held.next_expiry(),
            None,
            "a draw that started before viz took the newer frame still shows the old one"
        );
        assert!(held.overstayed(at(now, 5_000)).is_empty());

        held.display_drew(mono(5_000), at(now, 5_100));

        assert_eq!(held.next_expiry(), Some(at(now, 5_600)));
        assert!(held.overstayed(at(now, 5_599)).is_empty());
        assert_eq!(held.overstayed(at(now, 5_600)), vec![(SURFACE, 1)]);
    }

    /// A copy, buffer 1, whose deadline started at `now` + 30 ms: viz took a
    /// newer frame and the display drew past it.
    fn a_copy_viz_drew_past(now: Instant) -> HeldBuffers<Copied> {
        let mut held = HeldBuffers::with_deadline(Duration::from_millis(500));
        held.hold(SURFACE, 1, 1, Copied("older"), now);
        held.hold(SURFACE, 2, 2, Copied("on screen"), at(now, 10));
        held.frame_done(SURFACE, 2, mono(20));
        held.display_drew(mono(30), at(now, 30));
        held
    }

    // Viz gave the copy back in time: the GPU still reading it is no leak,
    // however long a busy GPU takes.
    #[test]
    fn a_copy_viz_gave_back_is_not_reported_while_its_gpu_reads_run() {
        let now = Instant::now();
        let mut held = a_copy_viz_drew_past(now);

        held.returned(SURFACE, 1, at(now, 100));

        assert_eq!(held.overstayed(at(now, 2_000)), vec![]);
        assert_eq!(held.next_expiry(), None);
        assert_eq!(
            held.release_from_viz(SURFACE, 1, at(now, 2_000)),
            Some(Copied("older"))
        );
    }

    // Taking a client's buffer back while the GPU reads it would let the
    // client draw into it mid-read.
    #[test]
    fn a_clients_buffer_viz_gave_back_waits_for_its_gpu_reads() {
        let now = Instant::now();
        let mut held = HeldBuffers::with_deadline(Duration::from_millis(500));
        held.hold(SURFACE, 1, 1, "older", now);
        held.hold(SURFACE, 2, 2, "on screen", at(now, 10));

        held.returned(SURFACE, 1, at(now, 100));

        assert_eq!(held.expired(at(now, 2_000)), vec![]);
        assert_eq!(
            held.release_from_viz(SURFACE, 1, at(now, 2_000)),
            Some("older")
        );
    }

    // Viz keeping a copy is still reported: only its giving it back stops
    // the deadline.
    #[test]
    fn a_copy_viz_gives_back_late_was_reported() {
        let now = Instant::now();
        let mut held = a_copy_viz_drew_past(now);

        assert_eq!(held.overstayed(at(now, 600)), vec![(SURFACE, 1)]);
        held.returned(SURFACE, 1, at(now, 700));
        assert_eq!(held.next_expiry(), None);
    }

    // Viz taking a frame says nothing of newer ones, which it may show yet.
    #[test]
    fn a_frame_done_starts_only_older_frames_deadlines() {
        let now = Instant::now();
        let mut held = HeldBuffers::with_deadline(Duration::from_millis(500));
        held.hold(SURFACE, 1, 1, Copied("oldest"), now);
        held.hold(SURFACE, 2, 2, Copied("older"), at(now, 10));
        held.hold(SURFACE, 3, 3, Copied("on screen"), at(now, 20));
        held.hold(SURFACE + 1, 1, 2, Copied("another window's"), now);
        held.hold(
            SURFACE + 1,
            2,
            3,
            Copied("another window's newer"),
            at(now, 20),
        );

        held.frame_done(SURFACE, 2, mono(100));
        held.display_drew(mono(101), at(now, 100));

        assert_eq!(held.overstayed(at(now, 600)), vec![(SURFACE, 1)]);

        held.frame_done(SURFACE, 3, mono(700));
        held.display_drew(mono(701), at(now, 700));

        assert_eq!(held.overstayed(at(now, 1_200)), vec![(SURFACE, 2)]);
    }

    impl AtTheDeadline for Result<&str, Copied> {
        fn taken_back(&self) -> bool {
            self.is_ok()
        }
    }

    fn at(base: Instant, millis: u64) -> Instant {
        base + Duration::from_millis(millis)
    }

    /// A time on `CLOCK_MONOTONIC`, as the engine reports draws.
    fn mono(millis: u64) -> Duration {
        Duration::from_millis(millis)
    }

    #[test]
    fn a_held_buffer_is_not_released_until_viz_says_so() {
        let now = Instant::now();
        let mut held = HeldBuffers::default();

        assert!(held.hold(SURFACE, 7, 7, "buffer", now).is_none());
        assert!(!held.is_empty());
        assert_eq!(held.release(SURFACE, 7), Some("buffer"));
        assert!(held.is_empty());
    }

    #[test]
    fn a_release_for_something_never_held_is_not_a_buffer() {
        let mut held: HeldBuffers<&str> = HeldBuffers::default();

        assert_eq!(held.release(SURFACE, 7), None);
    }

    // Viz keeps an idle client's last buffer because it is on screen.
    #[test]
    fn the_latest_submission_is_never_overdue() {
        let now = Instant::now();
        let mut held = HeldBuffers::with_deadline(Duration::from_millis(500));
        held.hold(SURFACE, 7, 7, "on screen", now);

        assert!(
            held.expired(at(now, 5_000)).is_empty(),
            "an idle client's displayed buffer is viz's to hold for as long as \
             it is displayed"
        );
    }

    // The deadline runs from the replacement, since the old frame stays on
    // screen until then.
    #[test]
    fn a_superseded_buffer_viz_never_releases_is_taken_back() {
        let now = Instant::now();
        let mut held = HeldBuffers::with_deadline(Duration::from_millis(500));
        held.hold(SURFACE, 1, 1, "old", now);
        held.hold(SURFACE, 2, 2, "new", at(now, 2_600));

        assert!(
            held.expired(at(now, 3_099)).is_empty(),
            "the old one was on screen until 2600, so viz has had 499 ms to \
             hand it back, not 3099"
        );
        assert_eq!(held.expired(at(now, 3_100)), vec![((SURFACE, 1), "old")]);
        assert_eq!(
            held.release(SURFACE, 2),
            Some("new"),
            "and the one on screen is still there"
        );
    }

    // Chromium sends no frame until every buffer of its last one comes back,
    // so a frame on screen that a newer commit replaced must come back even
    // when the newer frame never goes up, as when its import is refused.
    #[test]
    fn a_frame_a_commit_replaced_is_taken_back_though_the_commit_never_went_up() {
        let now = Instant::now();
        let mut held = HeldBuffers::with_deadline(Duration::from_millis(500));
        held.hold(SURFACE, 1, 1, "on screen", now);

        held.replaced(SURFACE, at(now, 100));

        assert_eq!(held.next_expiry(), Some(at(now, 600)));
        assert_eq!(
            held.expired(at(now, 600)),
            vec![((SURFACE, 1), "on screen")]
        );
    }

    // The loop wakes for the soonest deadline, and only while one runs.
    #[test]
    fn the_next_expiry_is_the_soonest_superseded_deadline() {
        let now = Instant::now();
        let mut held = HeldBuffers::with_deadline(Duration::from_millis(500));
        held.hold(SURFACE, 1, 1, "on screen", now);
        assert_eq!(held.next_expiry(), None, "nothing is superseded");

        held.hold(SURFACE, 2, 2, "newer", at(now, 100));
        held.hold(SURFACE + 1, 1, 1, "other", now);
        held.hold(SURFACE + 1, 2, 2, "other newer", at(now, 50));
        assert_eq!(held.next_expiry(), Some(at(now, 550)));

        held.release(SURFACE + 1, 1);
        assert_eq!(held.next_expiry(), Some(at(now, 600)));
    }

    // A surface whose last hold expires is not left listed, empty.
    #[test]
    fn a_surface_whose_holds_all_expire_is_dropped() {
        let now = Instant::now();
        let mut held = HeldBuffers::with_deadline(Duration::from_millis(500));
        held.hold(SURFACE, 1, 1, "old", now);
        held.hold(SURFACE, 2, 2, "new", now);
        held.release(SURFACE, 2);

        assert_eq!(held.expired(at(now, 500)), vec![((SURFACE, 1), "old")]);
        assert!(held.is_empty());
    }

    // Two surfaces do not supersede each other. Each keeps its own latest.
    #[test]
    fn one_windows_new_frame_does_not_strand_anothers() {
        const OTHER: SurfaceId = 99;
        let now = Instant::now();
        let mut held = HeldBuffers::with_deadline(Duration::from_millis(500));
        held.hold(SURFACE, 1, 1, "mine", now);
        held.hold(OTHER, 1, 1, "theirs", at(now, 10));

        assert!(held.expired(at(now, 5_000)).is_empty());
    }

    // A buffer committed twice is owed one release. The older entry comes back
    // for the caller to drop.
    #[test]
    fn resubmitting_a_buffer_hands_the_previous_hold_back() {
        let now = Instant::now();
        let mut held = HeldBuffers::with_deadline(Duration::from_millis(500));
        held.hold(SURFACE, 7, 7, "first", now);

        assert_eq!(
            held.hold(SURFACE, 7, 7, "second", at(now, 400)),
            Some("first")
        );
        assert!(
            held.expired(at(now, 5_000)).is_empty(),
            "and what is left is the surface's only hold, which is the frame \
             on screen rather than something viz forgot"
        );
        assert_eq!(held.release(SURFACE, 7), Some("second"));
    }

    // A commit that maps the window anew shows the buffer on screen again.
    #[test]
    fn the_frame_on_screen_is_the_newest_hold() {
        let now = Instant::now();
        let mut held = HeldBuffers::default();
        assert_eq!(held.on_screen(SURFACE), None);

        held.hold(SURFACE, 1, 1, "superseded", now);
        held.hold(SURFACE, 2, 2, "on screen", now);
        held.hold(SURFACE + 1, 3, 3, "the other window", now);

        assert_eq!(held.on_screen(SURFACE), Some((2, &"on screen")));
        held.release(SURFACE, 2);
        assert_eq!(
            held.on_screen(SURFACE),
            None,
            "a superseded frame is not on screen"
        );
    }

    // No release arrives for a lost surface, so its buffers return at once.
    #[test]
    fn a_lost_surface_gives_its_buffers_back_at_once() {
        let now = Instant::now();
        let mut held = HeldBuffers::default();
        held.hold(SURFACE, 1, 1, "mine", now);
        held.hold(SURFACE + 1, 2, 2, "theirs", now);

        assert_eq!(held.abandon(SURFACE), vec![((SURFACE, 1), "mine")]);
        assert_eq!(
            held.release(SURFACE + 1, 2),
            Some("theirs"),
            "the other surface keeps its own"
        );
    }

    // A new engine knows none of the old ids, so every hold comes back, with
    // each surface's on-screen frame marked for resubmission.
    #[test]
    fn a_new_engine_takes_every_hold_and_says_which_was_on_screen() {
        let now = Instant::now();
        let mut held = HeldBuffers::default();
        held.hold(SURFACE, 1, 1, "superseded", now);
        held.hold(SURFACE, 2, 2, "on screen", at(now, 10));
        held.hold(SURFACE + 1, 1, 1, "the other window", at(now, 5));

        let mut taken = held.take_all();
        taken.on_screen.sort_by_key(|(key, _)| *key);
        taken.superseded.sort_by_key(|(key, _)| *key);

        assert_eq!(
            taken.on_screen,
            vec![
                ((SURFACE, 2), "on screen"),
                ((SURFACE + 1, 1), "the other window"),
            ]
        );
        assert_eq!(taken.superseded, vec![((SURFACE, 1), "superseded")]);
        assert!(
            held.is_empty(),
            "a hold kept past a reconnect is a release nothing will ever send"
        );
    }

    // Submission order, not the timestamp, decides which frame is on screen.
    #[test]
    fn two_frames_stamped_the_same_instant_leave_one_on_screen() {
        let now = Instant::now();
        let mut held = HeldBuffers::default();
        held.hold(SURFACE, 1, 1, "first", now);
        held.hold(SURFACE, 2, 2, "second", now);

        let taken = held.take_all();

        assert_eq!(taken.on_screen, vec![((SURFACE, 2), "second")]);
        assert_eq!(taken.superseded, vec![((SURFACE, 1), "first")]);
    }

    // `BrokeredFrameSink` counts buffer ids per sink, so two windows can both
    // have buffer 1.
    #[test]
    fn two_surfaces_may_use_the_same_buffer_id() {
        let now = Instant::now();
        let mut held = HeldBuffers::default();

        assert!(held.hold(SURFACE, 1, 1, "first window", now).is_none());
        assert!(
            held.hold(SURFACE + 1, 1, 1, "second window", now).is_none(),
            "the second window's buffer 1 is not the first window's"
        );

        assert_eq!(held.release(SURFACE, 1), Some("first window"));
        assert_eq!(
            held.release(SURFACE + 1, 1),
            Some("second window"),
            "and releasing one does not release the other"
        );
        assert!(held.is_empty());
    }

    #[test]
    // Each surface's holds expire based on its own submissions.
    fn each_surfaces_hold_has_its_own_deadline() {
        let now = Instant::now();
        let mut held = HeldBuffers::with_deadline(Duration::from_millis(500));
        held.hold(SURFACE, 1, 1, "leaked", now);
        held.hold(SURFACE, 2, 2, "on screen", at(now, 10));
        held.hold(SURFACE + 1, 1, 1, "second window", at(now, 400));

        assert_eq!(
            held.expired(at(now, 600)),
            vec![((SURFACE, 1), "leaked")],
            "only the superseded buffer is overdue"
        );
        assert_eq!(held.release(SURFACE, 2), Some("on screen"));
        assert_eq!(held.release(SURFACE + 1, 1), Some("second window"));
    }
}

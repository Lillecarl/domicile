//! Leaves a recording's pauses out of its file.
//!
//! The pipeline plays through a pause. A paused live pipeline stops its
//! running time, but PipeWire's sources keep their producer's timestamps, so
//! after a resume every frame waits out the pause before it moves, and the
//! end of stream behind them never arrives. Instead, the video and the sound
//! each drop what was captured while paused and move what comes after it
//! back by the time paused. The last frame dropped goes in at the resume, since
//! a cast sends no other until its source changes. Times are the pipeline's running time, in
//! nanoseconds, which both streams' timestamps are in.

/// The pauses so far.
#[derive(Debug, Default)]
pub struct Timeline {
    /// Each finished pause, from its start to its end.
    pauses: Vec<(u64, u64)>,
    /// When the pause still running started.
    paused_since: Option<u64>,
}

impl Timeline {
    /// The recording pauses at `at`. A paused recording stays as it is.
    pub fn pause(&mut self, at: u64) {
        self.paused_since.get_or_insert(at);
    }

    /// The recording resumes at `at`. A running recording stays as it is.
    pub fn resume(&mut self, at: u64) {
        if let Some(since) = self.paused_since.take() {
            self.pauses.push((since, at));
        }
    }

    /// Where something captured at `pts` goes in the file, or `None` when it
    /// was captured while paused.
    pub fn place(&self, pts: u64) -> Option<u64> {
        if self.paused_since.is_some_and(|since| pts >= since) {
            return None;
        }
        let mut paused = 0;
        for &(start, end) in &self.pauses {
            if pts < start {
                break;
            }
            if pts < end {
                return None;
            }
            paused += end - start;
        }
        Some(pts - paused)
    }

    /// [`Timeline::place`] for a picture, which stays on screen until the
    /// next one: one captured in a finished pause goes where it ended.
    pub fn place_picture(&self, pts: u64) -> Option<u64> {
        let shown = self
            .pauses
            .iter()
            .find(|(start, end)| (*start..*end).contains(&pts))
            .map_or(pts, |&(_, end)| end);
        self.place(shown)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn without_a_pause_everything_keeps_its_time() {
        let timeline = Timeline::default();

        assert_eq!(timeline.place(10), Some(10));
    }

    #[test]
    fn what_is_captured_while_paused_is_left_out() {
        let mut timeline = Timeline::default();
        timeline.pause(10);

        assert_eq!([timeline.place(9), timeline.place(10)], [Some(9), None]);
        timeline.resume(30);
        assert_eq!(timeline.place(29), None);
    }

    #[test]
    fn what_comes_after_a_resume_moves_back_by_each_pause() {
        let mut timeline = Timeline::default();
        timeline.pause(10);
        timeline.resume(30);
        timeline.pause(40);
        timeline.resume(45);

        assert_eq!(
            [timeline.place(30), timeline.place(39), timeline.place(50)],
            [Some(10), Some(19), Some(25)]
        );
    }

    #[test]
    fn pausing_or_resuming_twice_changes_nothing() {
        let mut timeline = Timeline::default();
        timeline.resume(5);
        timeline.pause(10);
        timeline.pause(20);
        timeline.resume(30);
        timeline.resume(40);

        assert_eq!(
            [timeline.place(9), timeline.place(15), timeline.place(30)],
            [Some(9), None, Some(10)]
        );
    }

    #[test]
    fn a_picture_captured_while_paused_shows_from_the_resume() {
        let mut timeline = Timeline::default();
        timeline.pause(10);

        assert_eq!(timeline.place_picture(20), None);
        timeline.resume(30);
        assert_eq!(
            [9, 20, 35].map(|pts| timeline.place_picture(pts)),
            [Some(9), Some(10), Some(15)]
        );
    }

    #[test]
    fn what_was_captured_before_a_pause_keeps_its_time_after_it() {
        let mut timeline = Timeline::default();
        timeline.pause(10);
        timeline.resume(30);

        assert_eq!(timeline.place(5), Some(5));
    }
}

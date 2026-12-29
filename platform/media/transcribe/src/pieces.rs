//! Splits a long recording where the speaker pauses. The model's time and
//! memory grow faster than the recording's length, and a piece already
//! transcribed while the speaker goes on is one less to wait for at the end.

use crate::level::RATE;

/// A recording this long is split.
const LONGEST: usize = 20 * RATE;

/// No piece is shorter, so the model has a sentence's context.
const SHORTEST: usize = 10 * RATE;

/// How long a pause to look for.
const PAUSE: usize = RATE * 3 / 10;

/// The recording since the last piece.
#[derive(Default)]
pub struct Pieces {
    heard: Vec<f32>,
}

impl Pieces {
    /// Adds `samples`, and gives a piece once there is one to split off.
    pub fn hear(&mut self, samples: &[f32]) -> Option<Vec<f32>> {
        self.heard.extend_from_slice(samples);
        (self.heard.len() >= LONGEST).then(|| {
            let rest = self.heard.split_off(quietest(&self.heard));
            std::mem::replace(&mut self.heard, rest)
        })
    }

    /// The rest of the recording.
    pub fn finish(self) -> Vec<f32> {
        self.heard
    }
}

/// The middle of the quietest pause in `heard`, past the shortest piece.
fn quietest(heard: &[f32]) -> usize {
    let loudness = |start: usize| {
        heard[start..start + PAUSE]
            .iter()
            .map(|sample| sample * sample)
            .sum::<f32>()
    };
    let start = (SHORTEST..=heard.len() - PAUSE)
        .step_by(PAUSE / 10)
        .min_by(|a, b| loudness(*a).total_cmp(&loudness(*b)))
        .expect("a split recording is longer than the shortest piece");
    start + PAUSE / 2
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_short_recording_is_one_piece() {
        let mut pieces = Pieces::default();
        assert_eq!(pieces.hear(&vec![0.5; LONGEST - 1]), None);
        assert_eq!(pieces.finish().len(), LONGEST - 1);
    }

    #[test]
    fn a_long_one_splits_in_the_middle_of_its_quietest_pause() {
        let mut said = vec![0.5; LONGEST];
        // A quieter gap before the shortest piece's end is not taken.
        said[RATE..RATE + PAUSE].fill(0.0);
        said[13 * RATE..13 * RATE + PAUSE].fill(0.01);
        let mut pieces = Pieces::default();
        let piece = pieces.hear(&said).expect("the recording is long enough");

        let middle = 13 * RATE + PAUSE / 2;
        assert!(
            piece.len().abs_diff(middle) <= PAUSE / 10,
            "{}",
            piece.len()
        );
        assert_eq!(piece.len() + pieces.finish().len(), LONGEST);
    }

    #[test]
    fn one_with_no_pause_still_splits() {
        let mut pieces = Pieces::default();
        let piece = pieces.hear(&vec![0.5; LONGEST]).expect("it is split");
        assert!(piece.len() >= SHORTEST);
    }
}

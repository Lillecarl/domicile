//! How loud the microphone is, for a level meter.

/// The samples in a second of sound, everywhere in this crate.
pub const RATE: usize = 16_000;

/// The samples each level covers: 15 levels a second.
const COVERS: usize = RATE / 15;

/// The quietest a level tells apart from silence, in decibels below full
/// scale. Room noise sits under it, and speech into a microphone turned low
/// just over it.
const FLOOR: f32 = -60.0;

/// The level that fills the meter, in decibels. Speech near a microphone
/// peaks around here.
const FULL: f32 = -15.0;

/// Turns samples into levels.
#[derive(Default)]
pub struct Meter {
    squares: f32,
    counted: usize,
}

impl Meter {
    /// The levels `samples` completed, each from 0 (quiet) to 1 (loud).
    pub fn hear(&mut self, samples: &[f32]) -> Vec<f32> {
        let mut levels = Vec::new();
        for sample in samples {
            self.squares += sample * sample;
            self.counted += 1;
            if self.counted == COVERS {
                let mean = std::mem::take(self).squares / COVERS as f32;
                let decibels = 10.0 * mean.log10();
                levels.push(((decibels - FLOOR) / (FULL - FLOOR)).clamp(0.0, 1.0));
            }
        }
        levels
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(amplitude: f32, samples: usize) -> Vec<f32> {
        (0..samples)
            .map(|i| amplitude * (i as f32 * 0.3).sin())
            .collect()
    }

    #[test]
    fn silence_and_room_noise_read_zero() {
        assert_eq!(Meter::default().hear(&vec![0.0; COVERS]), vec![0.0]);
        assert_eq!(Meter::default().hear(&tone(0.001, COVERS)), vec![0.0]);
    }

    #[test]
    fn speech_into_a_microphone_turned_low_still_moves_it() {
        assert!(Meter::default().hear(&tone(0.007, COVERS))[0] > 0.25);
    }

    #[test]
    fn louder_reads_higher_and_never_past_one() {
        let level = |amplitude| Meter::default().hear(&tone(amplitude, COVERS))[0];
        assert!(level(0.02) > 0.0);
        assert!(level(0.1) > level(0.02));
        assert_eq!(level(1.0), 1.0);
    }

    #[test]
    fn a_level_spans_reads_of_any_size() {
        let mut meter = Meter::default();
        assert_eq!(meter.hear(&tone(0.1, COVERS - 1)), Vec::<f32>::new());
        assert_eq!(meter.hear(&tone(0.1, 1 + COVERS)).len(), 2);
    }
}

//! Sound as the speech model reads it: 128 log-mel bands, 100 frames a
//! second, each band at zero mean and unit variance. NeMo's preprocessor, so
//! the numbers match the ones Parakeet was trained on.

use std::f64::consts::PI;

use crate::level::RATE;

/// The bands in a frame.
pub const BANDS: usize = 128;

/// The samples from one frame to the next.
const HOP: usize = RATE / 100;

/// The samples each frame sees, weighted by a Hann window.
const WINDOW: usize = RATE / 40;

/// The size of each frame's Fourier transform. The window sits in its middle.
const POINTS: usize = 512;

/// The frequencies the transform tells apart.
const FREQUENCIES: usize = POINTS / 2 + 1;

/// How much of each sample's predecessor is taken off it, which lifts the
/// high frequencies.
const PREEMPHASIS: f32 = 0.97;

/// Added to a band's energy, so silence has a logarithm.
const GUARD: f32 = 1.0 / (1 << 24) as f32;

/// Added to a band's deviation, so a constant band does not divide by zero.
const DEVIATION_GUARD: f32 = 1e-5;

/// A recording's bands, one band after another.
pub struct Spectrogram {
    pub bands: Vec<f32>,
    /// The frames in each band.
    pub frames: usize,
}

/// The spectrogram of `samples`, which hold two frames or more.
pub fn spectrogram(samples: &[f32]) -> Spectrogram {
    let counted = samples.len() / HOP;
    let frames = energies(samples);
    let mut bands = Vec::with_capacity(BANDS * frames.len());
    for band in 0..BANDS {
        let values: Vec<f32> = frames[..counted].iter().map(|frame| frame[band]).collect();
        let mean = values.iter().sum::<f32>() / counted as f32;
        let variance =
            values.iter().map(|v| (v - mean).powi(2)).sum::<f32>() / (counted - 1) as f32;
        let deviation = variance.sqrt() + DEVIATION_GUARD;
        bands.extend(values.iter().map(|v| (v - mean) / deviation));
        // NeMo counts a frame less than it makes, and zeroes the last.
        bands.resize(bands.len() + frames.len() - counted, 0.0);
    }
    Spectrogram {
        bands,
        frames: frames.len(),
    }
}

/// Each frame's log energy in each band.
fn energies(samples: &[f32]) -> Vec<[f32; BANDS]> {
    let mut sound = vec![0.0; POINTS / 2];
    sound.extend(samples.iter().scan(0.0, |before, sample| {
        let lifted = sample - PREEMPHASIS * *before;
        *before = *sample;
        Some(lifted)
    }));
    sound.resize(sound.len() + POINTS / 2, 0.0);

    let transform = Transform::default();
    let window = window();
    let filters = filters();
    sound
        .windows(POINTS)
        .step_by(HOP)
        .map(|seen| {
            let weighted = seen.iter().zip(&window).map(|(s, w)| s * w).collect();
            let power = transform.power(weighted);
            std::array::from_fn(|band| {
                let energy: f32 = filters[band].iter().zip(&power).map(|(f, p)| f * p).sum();
                (energy + GUARD).ln()
            })
        })
        .collect()
}

/// The Hann window, in the middle of a frame's points.
fn window() -> Vec<f32> {
    let before = (POINTS - WINDOW) / 2;
    (0..POINTS)
        .map(|i| match i.checked_sub(before) {
            Some(at) if at < WINDOW => {
                (0.5 - 0.5 * (2.0 * PI * at as f64 / (WINDOW - 1) as f64).cos()) as f32
            }
            _ => 0.0,
        })
        .collect()
}

/// How much each frequency counts toward each band: triangles evenly spaced
/// on Slaney's mel scale, each of the same area.
fn filters() -> Vec<Vec<f32>> {
    let top = mel(RATE as f64 / 2.0);
    let corners: Vec<f64> = (0..BANDS + 2)
        .map(|i| hertz(top * i as f64 / (BANDS + 1) as f64))
        .collect();
    corners
        .windows(3)
        .map(|triangle| {
            let (low, middle, high) = (triangle[0], triangle[1], triangle[2]);
            (0..FREQUENCIES)
                .map(|k| {
                    let at = k as f64 * RATE as f64 / POINTS as f64;
                    let rises = (at - low) / (middle - low);
                    let falls = (high - at) / (high - middle);
                    (rises.min(falls).max(0.0) * 2.0 / (high - low)) as f32
                })
                .collect()
        })
        .collect()
}

/// Slaney's mel scale: linear to 1 kHz, logarithmic above.
fn mel(hertz: f64) -> f64 {
    if hertz < 1000.0 {
        hertz * 3.0 / 200.0
    } else {
        15.0 + (hertz / 1000.0).ln() * 27.0 / 6.4_f64.ln()
    }
}

/// The frequency at `mel`.
fn hertz(mel: f64) -> f64 {
    if mel < 15.0 {
        mel * 200.0 / 3.0
    } else {
        1000.0 * ((mel - 15.0) * 6.4_f64.ln() / 27.0).exp()
    }
}

/// A radix-2 Fourier transform of [`POINTS`] points.
struct Transform {
    /// `e^(-2πik/POINTS)` for each `k` in the first half turn.
    turns: Vec<(f32, f32)>,
}

impl Default for Transform {
    fn default() -> Self {
        let turns = (0..POINTS / 2)
            .map(|k| {
                let angle = -2.0 * PI * k as f64 / POINTS as f64;
                (angle.cos() as f32, angle.sin() as f32)
            })
            .collect();
        Self { turns }
    }
}

impl Transform {
    /// The power of each frequency in `real`, [`POINTS`] samples long.
    fn power(&self, mut real: Vec<f32>) -> Vec<f32> {
        let mut imaginary = vec![0.0; POINTS];
        for i in 0..POINTS {
            let reversed = i.reverse_bits() >> (usize::BITS - POINTS.trailing_zeros());
            if i < reversed {
                real.swap(i, reversed);
            }
        }
        let mut length = 2;
        while length <= POINTS {
            let half = length / 2;
            for start in (0..POINTS).step_by(length) {
                for k in 0..half {
                    let (cos, sin) = self.turns[k * POINTS / length];
                    let (upper, lower) = (start + k, start + k + half);
                    let turned = (
                        real[lower] * cos - imaginary[lower] * sin,
                        real[lower] * sin + imaginary[lower] * cos,
                    );
                    real[lower] = real[upper] - turned.0;
                    imaginary[lower] = imaginary[upper] - turned.1;
                    real[upper] += turned.0;
                    imaginary[upper] += turned.1;
                }
            }
            length *= 2;
        }
        (0..FREQUENCIES)
            .map(|k| real[k].powi(2) + imaginary[k].powi(2))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(frequency: f32, samples: usize) -> Vec<f32> {
        (0..samples)
            .map(|i| 0.1 * (2.0 * PI as f32 * frequency * i as f32 / RATE as f32).sin())
            .collect()
    }

    #[test]
    fn a_second_is_a_hundred_frames_and_the_one_its_end_starts() {
        let heard = spectrogram(&tone(440.0, RATE));
        assert_eq!(heard.frames, 101);
        assert_eq!(heard.bands.len(), BANDS * 101);
    }

    #[test]
    fn each_band_has_zero_mean_and_unit_variance() {
        let heard = spectrogram(&[tone(300.0, RATE / 2), tone(2000.0, RATE / 2)].concat());
        for band in heard.bands.chunks(heard.frames) {
            // NeMo leaves the last frame, past the recording's end, at zero.
            let (last, counted) = band.split_last().expect("a band has frames");
            assert_eq!(*last, 0.0);
            let mean = counted.iter().sum::<f32>() / counted.len() as f32;
            let variance = counted.iter().map(|v| (v - mean).powi(2)).sum::<f32>()
                / (counted.len() - 1) as f32;
            assert!(mean.abs() < 1e-3, "{mean}");
            assert!((variance - 1.0).abs() < 1e-2, "{variance}");
        }
    }

    #[test]
    fn a_tone_is_loudest_in_the_band_of_its_frequency() {
        // Slaney's scale is linear up to 1 kHz: 128 bands over 0 to 8 kHz put
        // 1 kHz in band 42.
        let heard = energies(&tone(1000.0, RATE));
        let middle: Vec<f32> = heard.iter().map(|frame| frame[42]).collect();
        let loudest = heard[50]
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .map(|(band, _)| band);
        assert_eq!(loudest, Some(42));
        assert!(middle[50] > heard[50][10] + 5.0);
    }

    #[test]
    fn the_transform_finds_a_wave_at_its_own_frequency() {
        let wave: Vec<f32> = (0..POINTS)
            .map(|i| (2.0 * PI * 5.0 * i as f64 / POINTS as f64).cos() as f32)
            .collect();
        let power = Transform::default().power(wave);
        assert!((power[5] - (POINTS as f32 / 2.0).powi(2)).abs() < 1.0);
        assert!(power[4] < 1e-3 && power[6] < 1e-3);
    }
}

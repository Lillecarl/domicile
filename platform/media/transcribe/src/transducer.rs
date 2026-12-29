//! Reads the text out of a transducer's encoded sound, one token at a time.
//!
//! The model is a token-and-duration transducer: for each frame it answers a
//! token, or a blank, and how many frames that covers, so most frames are
//! never looked at.

/// Tokens taken from one frame before moving on, so a model that never moves
/// ends.
const MOST_PER_FRAME: usize = 10;

/// The two small networks that turn frames into tokens.
pub trait Transducer {
    /// What the prediction network made of the tokens so far.
    type Context;
    type Error;

    /// The context before any token.
    fn begin(&self) -> Result<Self::Context, Self::Error>;
    /// The context once `token` follows `before`.
    fn follow(&self, before: &Self::Context, token: usize) -> Result<Self::Context, Self::Error>;
    /// How likely each token is at frame `frame`, then how likely it is to
    /// cover 0, 1, 2… frames.
    fn score(&self, frame: usize, context: &Self::Context) -> Result<Vec<f32>, Self::Error>;
}

/// The likeliest tokens of `frames` frames. `blank` is the last token.
pub fn read<N: Transducer>(
    networks: &N,
    frames: usize,
    blank: usize,
) -> Result<Vec<usize>, N::Error> {
    let mut tokens = Vec::new();
    let mut context = networks.begin()?;
    let mut frame = 0;
    let mut in_frame = 0;
    while frame < frames {
        let scores = networks.score(frame, &context)?;
        let (token_scores, duration_scores) = scores.split_at(blank + 1);
        let token = likeliest(token_scores);
        if token != blank {
            context = networks.follow(&context, token)?;
            tokens.push(token);
            in_frame += 1;
        }
        let covers = match likeliest(duration_scores) {
            0 if token == blank || in_frame == MOST_PER_FRAME => 1,
            covers => covers,
        };
        if covers > 0 {
            in_frame = 0;
        }
        frame += covers;
    }
    Ok(tokens)
}

/// Where the highest of `scores` is.
fn likeliest(scores: &[f32]) -> usize {
    scores
        .iter()
        .enumerate()
        .max_by(|(_, a), (_, b)| a.total_cmp(b))
        .map(|(at, _)| at)
        .expect("the joiner scores tokens and durations")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::convert::Infallible;

    const BLANK: usize = 3;

    /// Answers the token and duration `says` gives for a frame and the tokens
    /// before it.
    struct Scripted<F: Fn(usize, &[usize]) -> (usize, usize)> {
        says: F,
        looked_at: RefCell<Vec<usize>>,
    }

    impl<F: Fn(usize, &[usize]) -> (usize, usize)> Transducer for Scripted<F> {
        type Context = Vec<usize>;
        type Error = Infallible;

        fn begin(&self) -> Result<Vec<usize>, Infallible> {
            Ok(Vec::new())
        }

        fn follow(&self, before: &Vec<usize>, token: usize) -> Result<Vec<usize>, Infallible> {
            Ok([before.as_slice(), &[token]].concat())
        }

        fn score(&self, frame: usize, context: &Vec<usize>) -> Result<Vec<f32>, Infallible> {
            self.looked_at.borrow_mut().push(frame);
            let (token, duration) = (self.says)(frame, context);
            let mut scores = vec![0.0; BLANK + 1 + 5];
            scores[token] = 1.0;
            scores[BLANK + 1 + duration] = 1.0;
            Ok(scores)
        }
    }

    fn scripted<F: Fn(usize, &[usize]) -> (usize, usize)>(says: F) -> Scripted<F> {
        Scripted {
            says,
            looked_at: RefCell::default(),
        }
    }

    #[test]
    fn a_token_moves_on_by_its_duration() {
        let networks = scripted(|frame, _| match frame {
            0 => (1, 2),
            2 => (2, 3),
            _ => (BLANK, 1),
        });
        assert_eq!(read(&networks, 7, BLANK), Ok(vec![1, 2]));
        assert_eq!(networks.looked_at.into_inner(), vec![0, 2, 5, 6]);
    }

    #[test]
    fn a_token_that_covers_no_frame_is_followed_in_the_same_one() {
        let networks = scripted(|_, before| match before {
            [] => (1, 0),
            [1] => (2, 1),
            _ => (BLANK, 1),
        });
        assert_eq!(read(&networks, 2, BLANK), Ok(vec![1, 2]));
    }

    #[test]
    fn a_blank_always_moves_on() {
        let networks = scripted(|_, _| (BLANK, 0));
        assert_eq!(read(&networks, 3, BLANK), Ok(vec![]));
        assert_eq!(networks.looked_at.into_inner(), vec![0, 1, 2]);
    }

    #[test]
    fn a_model_that_never_moves_still_ends() {
        let networks = scripted(|_, _| (1, 0));
        assert_eq!(
            read(&networks, 2, BLANK).map(|tokens| tokens.len()),
            Ok(2 * MOST_PER_FRAME)
        );
    }
}

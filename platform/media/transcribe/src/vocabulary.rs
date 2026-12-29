//! The model's vocabulary: the piece of text each token it answers stands for.

use thiserror::Error;

/// Marks a piece that starts a word, as SentencePiece writes it.
const WORD: char = '\u{2581}';

/// The pieces by token, with the blank last.
#[derive(Debug, PartialEq, Eq)]
pub struct Vocabulary(Vec<String>);

/// A `tokens.txt` that is not one.
#[derive(Debug, PartialEq, Eq, Error)]
#[error("line {line} of the vocabulary is not a piece and its token")]
pub struct Malformed {
    pub line: usize,
}

impl Vocabulary {
    /// Reads `tokens.txt`: a piece and its token on each line, in order.
    pub fn read(text: &str) -> Result<Self, Malformed> {
        text.lines()
            .enumerate()
            .map(|(token, line)| {
                line.rsplit_once(' ')
                    .filter(|(_, number)| number.parse() == Ok(token))
                    .map(|(piece, _)| piece.to_string())
                    .ok_or(Malformed { line: token + 1 })
            })
            .collect::<Result<_, _>>()
            .map(Self)
    }

    /// The token that stands for no text.
    pub fn blank(&self) -> usize {
        self.0.len() - 1
    }

    /// The text `tokens` spell.
    pub fn spell(&self, tokens: &[usize]) -> String {
        tokens
            .iter()
            .map(|token| self.0[*token].as_str())
            .collect::<String>()
            .replace(WORD, " ")
            .trim_start()
            .to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOKENS: &str = "<unk> 0\n\u{2581}hel 1\nlo 2\n\u{2581}there 3\n. 4\n<blk> 5\n";

    #[test]
    fn tokens_spell_words_split_where_a_piece_starts_one() {
        let vocabulary = Vocabulary::read(TOKENS).expect("a vocabulary");
        assert_eq!(vocabulary.blank(), 5);
        assert_eq!(vocabulary.spell(&[1, 2, 3, 4]), "hello there.");
        assert_eq!(vocabulary.spell(&[]), "");
    }

    #[test]
    fn a_line_out_of_order_is_malformed() {
        assert_eq!(
            Vocabulary::read("<unk> 0\nhel 2\n"),
            Err(Malformed { line: 2 })
        );
        assert_eq!(Vocabulary::read("<unk>\n"), Err(Malformed { line: 1 }));
    }
}

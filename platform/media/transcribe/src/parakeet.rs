//! Runs NVIDIA's Parakeet TDT, from the ONNX files sherpa-onnx exports.

use std::path::Path;

use rten::{Model, NodeId, RunError, ValueOrView};
use rten_tensor::prelude::*;
use rten_tensor::{NdTensor, Tensor};
use thiserror::Error;

use crate::model_files::{ModelFile, DECODER, ENCODER, JOINER, TOKENS};
use crate::spectrogram::{spectrogram, BANDS};
use crate::transducer::{read, Transducer};
use crate::vocabulary::{Malformed, Vocabulary};

/// The model, ready to transcribe.
pub struct Parakeet {
    encoder: Model,
    small: Small,
    vocabulary: Vocabulary,
}

/// Why the model could not be read or run.
#[derive(Debug, Error)]
pub enum Broken {
    #[error("the speech model's {file} could not be read: {why}")]
    File { file: &'static str, why: String },
    #[error("the speech model's vocabulary: {0}")]
    Vocabulary(#[from] Malformed),
    #[error("the speech model has no {0}")]
    Node(&'static str),
    #[error("the speech model failed: {0}")]
    Run(#[from] RunError),
    #[error("the speech model answered another shape than it should: {0}")]
    Shape(String),
}

impl Parakeet {
    /// Reads the model from `directory`.
    pub fn load(directory: &Path) -> Result<Self, Broken> {
        let network = |file: ModelFile| {
            Model::load_file(directory.join(file.name)).map_err(|why| Broken::File {
                file: file.name,
                why: why.to_string(),
            })
        };
        let tokens =
            std::fs::read_to_string(directory.join(TOKENS.name)).map_err(|why| Broken::File {
                file: TOKENS.name,
                why: why.to_string(),
            })?;
        let vocabulary = Vocabulary::read(&tokens)?;
        Ok(Self {
            encoder: network(ENCODER)?,
            small: Small {
                decoder: network(DECODER)?,
                joiner: network(JOINER)?,
                blank: vocabulary.blank(),
            },
            vocabulary,
        })
    }

    /// The text said in `samples`.
    pub fn transcribe(&self, samples: &[f32]) -> Result<String, Broken> {
        let heard = spectrogram(samples);
        let length = NdTensor::from_data([1], vec![heard.frames as i32]);
        let sound = NdTensor::from_data([1, BANDS, heard.frames], heard.bands);
        let [encoded] = run(
            &self.encoder,
            [
                ("audio_signal", sound.view().into()),
                ("length", length.view().into()),
            ],
            ["outputs"],
        )?;
        let encoded: NdTensor<f32, 3> = shaped(encoded)?;
        let tokens = read(
            &Encoded {
                networks: &self.small,
                frames: &encoded,
            },
            encoded.size(2),
            self.vocabulary.blank(),
        )?;
        Ok(self.vocabulary.spell(&tokens))
    }
}

/// The networks run for each token.
struct Small {
    decoder: Model,
    joiner: Model,
    blank: usize,
}

/// One recording's encoded frames, with the networks that read them.
struct Encoded<'a> {
    networks: &'a Small,
    /// 1 × features × frames.
    frames: &'a NdTensor<f32, 3>,
}

/// What the prediction network answered for a token.
struct Predicted {
    output: NdTensor<f32, 3>,
    /// The state of its recurrent layers.
    states: [NdTensor<f32, 3>; 2],
}

/// The shape of a recurrent layer's state.
const STATE: [usize; 3] = [2, 1, 640];

impl Encoded<'_> {
    fn predict(&self, states: &[NdTensor<f32, 3>; 2], token: usize) -> Result<Predicted, Broken> {
        let token = NdTensor::from_data([1, 1], vec![token as i32]);
        let length = NdTensor::from_data([1], vec![1_i32]);
        let [output, first, second] = run(
            &self.networks.decoder,
            [
                ("targets", token.view().into()),
                ("target_length", length.view().into()),
                ("states.1", states[0].view().into()),
                ("onnx::Slice_3", states[1].view().into()),
            ],
            ["outputs", "states", "162"],
        )?;
        Ok(Predicted {
            output: shaped(output)?,
            states: [shaped(first)?, shaped(second)?],
        })
    }
}

impl Transducer for Encoded<'_> {
    type Context = Predicted;
    type Error = Broken;

    fn begin(&self) -> Result<Predicted, Broken> {
        let zeros = || NdTensor::zeros(STATE);
        self.predict(&[zeros(), zeros()], self.networks.blank)
    }

    fn follow(&self, before: &Predicted, token: usize) -> Result<Predicted, Broken> {
        self.predict(&before.states, token)
    }

    fn score(&self, frame: usize, context: &Predicted) -> Result<Vec<f32>, Broken> {
        let features = self.frames.size(1);
        let sound = NdTensor::from_data(
            [1, features, 1],
            (0..features)
                .map(|feature| self.frames[[0, feature, frame]])
                .collect::<Vec<_>>(),
        );
        let [scores] = run(
            &self.networks.joiner,
            [
                ("encoder_outputs", sound.view().into()),
                ("decoder_outputs", context.output.view().into()),
            ],
            ["outputs"],
        )?;
        let scores: Tensor<f32> = shaped(scores)?;
        Ok(scores.to_vec())
    }
}

/// Runs `model` with its inputs and outputs given by name.
fn run<'a, const IN: usize, const OUT: usize>(
    model: &Model,
    inputs: [(&'static str, ValueOrView<'a>); IN],
    outputs: [&'static str; OUT],
) -> Result<[rten::Value; OUT], Broken> {
    let node = |name: &'static str| model.find_node(name).ok_or(Broken::Node(name));
    let inputs = inputs
        .into_iter()
        .map(|(name, value)| Ok((node(name)?, value)))
        .collect::<Result<Vec<(NodeId, _)>, Broken>>()?;
    let mut ids = Vec::with_capacity(OUT);
    for name in outputs {
        ids.push(node(name)?);
    }
    let answered = model.run(inputs, &ids, None)?;
    Ok(answered
        .try_into()
        .unwrap_or_else(|_| unreachable!("a model answers each output asked for")))
}

/// `value` as the type its place in the model gives it.
fn shaped<T: TryFrom<rten::Value>>(value: rten::Value) -> Result<T, Broken>
where
    T::Error: std::fmt::Display,
{
    T::try_from(value).map_err(|why| Broken::Shape(why.to_string()))
}

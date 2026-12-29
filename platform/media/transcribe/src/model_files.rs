//! The speech model's files: which they are, and where they are kept.

use std::path::{Path, PathBuf};

use domicile_xdg::base_dirs::{home, BaseDir};

/// The model, as its directory is named: NVIDIA's Parakeet TDT 0.6B v2,
/// quantized to 8 bits. English. CC BY 4.0.
pub const MODEL: &str = "parakeet-tdt-0.6b-v2-int8";

/// One file of the model.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ModelFile {
    pub name: &'static str,
    pub bytes: u64,
    /// Its SHA-256, in hexadecimal.
    pub sha256: &'static str,
}

/// Turns the spectrogram into frames.
pub const ENCODER: ModelFile = ModelFile {
    name: "encoder.int8.onnx",
    bytes: 652_282_309,
    sha256: "92a10bd9c23936ea0566c29f963bc57c2a5df4261b6a8921c39abea66557ca8b",
};

/// The prediction network, which follows the tokens so far.
pub const DECODER: ModelFile = ModelFile {
    name: "decoder.int8.onnx",
    bytes: 7_257_753,
    sha256: "4d097bae3bac5c96018d5293ba39f1b657296102b142affda40378f38b020f41",
};

/// Scores tokens from a frame and the prediction.
pub const JOINER: ModelFile = ModelFile {
    name: "joiner.int8.onnx",
    bytes: 1_739_080,
    sha256: "77a29f3e5ac7d37074e0af465391b80f314015d5b97f0f90c6c7767f1d56f428",
};

/// The vocabulary.
pub const TOKENS: ModelFile = ModelFile {
    name: "tokens.txt",
    bytes: 9_384,
    sha256: "ec182b70dd42113aff6c5372c75cac58c952443eb22322f57bbd7f53977d497d",
};

/// Every file of the model, the largest first.
pub const FILES: [ModelFile; 4] = [ENCODER, DECODER, JOINER, TOKENS];

/// Where the model is kept: under `$XDG_STATE_HOME/domicile/speech`. `None`
/// when the environment names no home.
pub fn directory(env: &dyn Fn(&str) -> Option<String>) -> Option<PathBuf> {
    let state = home(BaseDir::State, env)?;
    Some(state.join("domicile/speech").join(MODEL))
}

/// Whether every file is in `directory`. A file takes its name only once its
/// download is checked, so its presence is enough.
pub fn installed(directory: &Path) -> bool {
    FILES.iter().all(|file| directory.join(file.name).exists())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_model_is_kept_with_the_desktops_state() {
        let env = |name: &str| (name == "HOME").then(|| "/home/u".to_string());
        assert_eq!(
            directory(&env),
            Some(PathBuf::from(format!(
                "/home/u/.local/state/domicile/speech/{MODEL}"
            )))
        );
        assert_eq!(directory(&|_| None), None);
    }

    #[test]
    fn a_model_missing_a_file_is_not_installed() {
        let kept = tempfile::tempdir().expect("a directory");
        for (n, file) in FILES.iter().enumerate() {
            assert!(!installed(kept.path()), "with {n} files");
            std::fs::write(kept.path().join(file.name), "").expect("the file is written");
        }
        assert!(installed(kept.path()));
    }
}

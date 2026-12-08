//! `domicile-recorder`'s command line.

use std::path::PathBuf;

use crate::pipeline::{Microphone, Sources};

/// What to record, and where.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Args {
    pub sources: Sources,
    pub file: PathBuf,
}

/// What a command line asks for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Asked {
    /// A recording.
    Record(Args),
    /// The encoder a recording would use, printed as
    /// [`crate::command::encoder`] gives it.
    Encoder,
}

/// A command line that does not say what to record.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error(
    "{0}\n\nusage: domicile-recorder --video <PipeWire node id> [--sound <PipeWire node name>] \
     [--microphone <PipeWire node name> | --default-microphone [--own-microphone-track]] \
     <file.webm>\n       domicile-recorder --encoder"
)]
pub struct Usage(String);

/// Reads `args`, without the program's name.
pub fn parse(args: impl IntoIterator<Item = String>) -> Result<Asked, Usage> {
    let mut args = args.into_iter().peekable();
    if args.next_if(|arg| arg == "--encoder").is_some() {
        return match args.next() {
            None => Ok(Asked::Encoder),
            Some(arg) => Err(Usage(format!("--encoder takes nothing more, not {arg:?}"))),
        };
    }
    let mut video = None;
    let mut sound = None;
    let mut file = None;
    // `Some(None)` for the default microphone.
    let mut microphone: Option<Option<String>> = None;
    let mut own_track = false;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--video" => {
                let node = args
                    .next()
                    .ok_or_else(|| Usage("--video takes a node id".into()))?;
                video = Some(
                    node.parse::<u32>()
                        .map_err(|_| Usage(format!("{node:?} is not a node id")))?,
                );
            }
            "--sound" => {
                sound = Some(
                    args.next()
                        .ok_or_else(|| Usage("--sound takes a node name".into()))?,
                );
            }
            "--microphone" | "--default-microphone" if microphone.is_some() => {
                return Err(Usage("one microphone at most".into()));
            }
            "--microphone" => {
                microphone =
                    Some(Some(args.next().ok_or_else(|| {
                        Usage("--microphone takes a node name".into())
                    })?));
            }
            "--default-microphone" => microphone = Some(None),
            "--own-microphone-track" => own_track = true,
            _ if file.is_none() => file = Some(PathBuf::from(arg)),
            _ => return Err(Usage(format!("{arg:?} is one file too many"))),
        }
    }
    if own_track && microphone.is_none() {
        return Err(Usage("--own-microphone-track needs a microphone".into()));
    }
    let microphone = microphone.map(|node| Microphone::pipewire(node.as_deref(), own_track));
    match (video, file) {
        (Some(video), Some(file)) => Ok(Asked::Record(Args {
            sources: Sources::pipewire(video, sound.as_deref(), microphone),
            file,
        })),
        (None, _) => Err(Usage("there is no --video node".into())),
        (_, None) => Err(Usage("there is no file to record into".into())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pipeline::Microphone;

    fn words(line: &str) -> Vec<String> {
        line.split_whitespace().map(String::from).collect()
    }

    fn microphone_of(asked: Asked) -> Option<Microphone> {
        match asked {
            Asked::Record(args) => args.sources.microphone,
            Asked::Encoder => None,
        }
    }

    #[test]
    fn a_video_node_and_a_file_are_a_recording() {
        assert_eq!(
            parse(words("--video 7 /tmp/a.webm")),
            Ok(Asked::Record(Args {
                sources: Sources::pipewire(7, None, None),
                file: "/tmp/a.webm".into(),
            }))
        );
    }

    #[test]
    fn a_sound_node_is_recorded_too() {
        assert_eq!(
            parse(words("/tmp/a.webm --sound domicile-sound-desk --video 7")).map(|asked| {
                match asked {
                    Asked::Record(args) => Some(args.sources),
                    Asked::Encoder => None,
                }
            }),
            Ok(Some(Sources::pipewire(
                7,
                Some("domicile-sound-desk"),
                None
            )))
        );
    }

    #[test]
    fn encoder_asks_which_encoder_records() {
        assert_eq!(parse(words("--encoder")), Ok(Asked::Encoder));
        assert!(parse(words("--encoder --video 7")).is_err());
    }

    #[test]
    fn a_microphone_is_recorded_by_name_or_the_default_one() {
        assert_eq!(
            parse(words(
                "--video 7 --microphone alsa_input.usb-mic /tmp/a.webm"
            ))
            .map(microphone_of),
            Ok(Some(Microphone::pipewire(
                Some("alsa_input.usb-mic"),
                false
            )))
        );
        assert_eq!(
            parse(words(
                "--video 7 --default-microphone --own-microphone-track /tmp/a.webm"
            ))
            .map(microphone_of),
            Ok(Some(Microphone::pipewire(None, true)))
        );
    }

    #[test]
    fn a_microphone_track_needs_a_microphone() {
        assert!(parse(words("--video 7 --own-microphone-track /tmp/a.webm")).is_err());
        assert!(parse(words("--video 7 --microphone")).is_err());
        assert!(parse(words(
            "--video 7 --microphone a --default-microphone /tmp/a.webm"
        ))
        .is_err());
    }

    #[test]
    fn a_recording_needs_a_video_node_and_one_file() {
        assert!(parse(words("/tmp/a.webm")).is_err());
        assert!(parse(words("--video 7")).is_err());
        assert!(parse(words("--video seven /tmp/a.webm")).is_err());
        assert!(parse(words("--video 7 /tmp/a.webm /tmp/b.webm")).is_err());
    }
}

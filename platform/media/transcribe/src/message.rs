//! What `domicile-transcribe` and whoever started it say to each other, one line
//! each.

use serde::Serialize;

/// A line of the program's stdout, as JSON.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Message {
    /// The model is not on this computer, and is this big. The microphone
    /// stays off, and this is the only line.
    NotDownloaded { bytes: u64 },
    /// The microphone is on: its first samples came.
    Listening,
    /// How loud it is, from 0 to 1, 15 times a second.
    Level { level: f32 },
    /// The microphone is off, and what it heard is being transcribed.
    Transcribing,
    /// What was said; empty when nothing was. The last line.
    Text { text: String },
}

/// A line of the program's stdin. A closed stdin is a cancel.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Command {
    /// Turn the microphone off and say what it heard.
    Stop,
    /// Turn the microphone off and forget what it heard.
    Cancel,
}

/// A line that names no [`Command`].
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{0:?} is not a command: stop or cancel")]
pub struct Unknown(pub String);

impl std::str::FromStr for Command {
    type Err = Unknown;

    fn from_str(line: &str) -> Result<Self, Self::Err> {
        match line.trim_end() {
            "stop" => Ok(Self::Stop),
            "cancel" => Ok(Self::Cancel),
            other => Err(Unknown(other.to_string())),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_message_is_a_json_object_named_by_its_kind() {
        let line = |message| serde_json::to_string(&message).expect("a message is JSON");
        assert_eq!(
            line(Message::NotDownloaded { bytes: 9 }),
            r#"{"kind":"not_downloaded","bytes":9}"#
        );
        assert_eq!(line(Message::Listening), r#"{"kind":"listening"}"#);
        assert_eq!(
            line(Message::Level { level: 0.5 }),
            r#"{"kind":"level","level":0.5}"#
        );
        assert_eq!(line(Message::Transcribing), r#"{"kind":"transcribing"}"#);
        assert_eq!(
            line(Message::Text { text: "Hi.".into() }),
            r#"{"kind":"text","text":"Hi."}"#
        );
    }

    #[test]
    fn each_command_is_its_own_word_on_a_line() {
        assert_eq!("stop\n".parse(), Ok(Command::Stop));
        assert_eq!("cancel".parse(), Ok(Command::Cancel));
        assert_eq!("go".parse::<Command>(), Err(Unknown("go".into())));
    }
}

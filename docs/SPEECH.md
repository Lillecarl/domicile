# Speech to text

Two programs turn speech into text on this computer. Manganese's
[dictation](/shells/manganese/dictation/docs/DICTATION.md) runs them; any
shell or program can.

| Program | Does | Network |
|---|---|---|
| `domicile-transcribe` | Records the default microphone until told to stop, then says what it heard | None |
| `domicile-speech-models` | Downloads the model | `curl`, to one pinned address |

They are apart so `domicile-transcribe`, which hears the microphone, never uses
the network ([PACKAGE-POLICY.md](PACKAGE-POLICY.md)).

## `domicile-transcribe`

One run is one recording. The microphone is on from its start until `stop`,
or for five minutes: then it turns itself off as if told to.

It writes a JSON object a line to stdout:

| Line | Means |
|---|---|
| `{"kind":"not_downloaded","bytes":661288526}` | The model is not here. The only line; the microphone stays off |
| `{"kind":"listening"}` | The microphone is on |
| `{"kind":"level","level":0.4}` | How loud it is, 0 to 1, 15 times a second |
| `{"kind":"transcribing"}` | The microphone is off |
| `{"kind":"text","text":"Hi there."}` | What was said, empty for nothing. The last line |

It reads commands from stdin, one a line:

- `stop`: turn the microphone off and say what it heard.
- `cancel`, or closing stdin: turn it off and forget what it heard.

It exits with 0, or with 1 and why on stderr.

## Another program

Manganese's `speech` shell option names a program for dictation to run in
place of `domicile-transcribe`, as an argv
([Dictation](use/DICTATION.md#use-another-speech-program)). When the option is
empty, as it is by default, dictation runs `domicile-transcribe`. The program keeps
the lines and commands above:

- Every line on its stdout is one of them, written as it happens. Any other
  line fails the dictation.
- It never writes `not_downloaded`: that line offers to download
  `domicile-transcribe`'s model. Without it, the download card never shows.
- One run is one recording. A run that isn't canceled ends with a `text` line,
  then exits. Exiting without one fails the dictation.
- It turns the microphone off by itself if `stop` never comes, as
  `domicile-transcribe` does after five minutes.
- Manganese cancels by closing stdin, and never writes `cancel`.
- Whether it uses the network is up to the program, which the user picks.

## `domicile-speech-models`

Downloads what is missing and exits with 0 once the model is here. It writes
`{"held":1000,"bytes":661288526}` four times a second. Closing its stdin stops
it, and the next run goes on from there. Each file is checked against its
SHA-256 before it takes its name. Hugging Face redirects to its own file
servers for them.

The model is kept in `$XDG_STATE_HOME/domicile/speech/`.

## How it works

- **Recording:** `parec`, 16 kHz mono. Ending it turns the microphone off, so
  sound panels show it on only while it is.
- **Model:** NVIDIA's Parakeet TDT 0.6B v2, quantized to 8 bits, in the ONNX
  files sherpa-onnx exports. CC BY 4.0. English.
- **Runtime:** [`rten`](https://github.com/robertknight/rten), in Rust, on the
  CPU. It links no native library.
- **Load:** the model loads while the user speaks and is let go at exit, so
  dictation uses no memory at rest.
- **Long recordings:** split at a pause every 10 to 20 seconds and transcribed
  while the user goes on.
- **Silence:** the model makes words up for a short silence, so a recording
  under 0.4 s, or a silent one under 1.5 s, is taken as nothing said. So is a
  silence under 1.5 s left after the last split.
- **A microphone that goes away:** ends the recording as `stop` does. It is a
  failure only if nothing was said by then.

## Why this model

100 clips of FLEURS `en_us`, on one 2.1 GHz Xeon thread. Word error rate after
Whisper's text normalizer; time is seconds of work per second of speech.

| Model | Word errors | Time | Memory |
|---|---|---|---|
| Parakeet TDT 0.6B v2, 8-bit | 5.2% | 0.27 | 1.1 GB |
| Whisper base.en | 8.4% | 0.22 | 0.8 GB |
| Moonshine v2 base | 13.9% | 0.09 | 0.4 GB |
| Moonshine v2 tiny | 19.3% | 0.05 | 0.3 GB |

The table ran every model on ONNX Runtime. With `rten` on two threads, 7 s of
speech is ready about 0.8 s after `stop`, and memory peaks at 0.7 GB.

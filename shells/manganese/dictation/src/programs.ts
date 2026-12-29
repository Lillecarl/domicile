// The programs dictation runs: `domicile-transcribe`, which hears the microphone,
// or another program that says the same lines, and `domicile-speech-models`,
// which downloads what `domicile-transcribe` needs. See docs/SPEECH.md at the
// repository's root.

import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import type { Subprocess } from "@domicile-desktop/sdk/system";
import { z } from "zod";
import { linesOf } from "./lines";

/** What {@link recordSpeech} hears, as `domicile-transcribe` says it. */
const speechSchema = z.discriminatedUnion("kind", [
  z.object({ bytes: z.number(), kind: z.literal("not_downloaded") }),
  z.object({ kind: z.literal("listening") }),
  z.object({ kind: z.literal("level"), level: z.number() }),
  z.object({ kind: z.literal("transcribing") }),
  z.object({ kind: z.literal("text"), text: z.string() }),
]);

/** A line of `domicile-transcribe`. */
export type Speech = z.infer<typeof speechSchema>;

const progressSchema = z.object({ bytes: z.number(), held: z.number() });

/** How much of the model is here. */
export type Progress = z.infer<typeof progressSchema>;

/** Records the microphone, from now until `stop` or `cancel`. */
export type SpeechRecording = {
  /** Turns the microphone off, and has what it heard written. */
  stop: () => void;
  /** Turns the microphone off and forgets what it heard. */
  cancel: () => void;
  /** Settles once it is over; rejects with why when it failed. */
  ended: Promise<void>;
};

/** Downloads the model, until it is here or `stop`. */
export type ModelDownload = {
  stop: () => void;
  /** Settles once the model is here; rejects with why when it failed. */
  ended: Promise<void>;
};

type ProcessesDesktop = { processes: Pick<Domicile["processes"], "spawn"> };

/** Records through the program `argv` starts, or `domicile-transcribe` if empty. */
export const recordSpeech = (
  domicile: ProcessesDesktop,
  argv: readonly string[],
  onSpeech: (speech: Speech) => void,
): SpeechRecording => {
  const name = argv[0] ?? "domicile-transcribe";
  // A run that isn't canceled ends after its last line, `text` or
  // `not_downloaded`. Dictation waits for that line, so a run without it fails.
  const run = { canceled: false, said: false };
  const program = startProgram(
    name,
    argv.length === 0
      ? domicile.processes.spawn(["domicile-transcribe"], { stdin: true })
      : domicile.processes.spawn(argv, { stdin: true }),
    (line) => {
      const speech = speechSchema.parse(JSON.parse(line));
      run.said ||= speech.kind === "text" || speech.kind === "not_downloaded";
      onSpeech(speech);
    },
  );
  return {
    cancel: () => {
      run.canceled = true;
      program.use((process) => {
        process.closeStdin();
      });
    },
    ended: program.ended.then(() => {
      if (!run.canceled && !run.said) {
        throw new Error(`${name} ended without saying what it heard`);
      }
    }),
    stop: () => {
      program.use((process) => {
        process.write("stop\n");
      });
    },
  };
};

export const downloadModel = (
  domicile: ProcessesDesktop,
  onProgress: (progress: Progress) => void,
): ModelDownload => {
  const program = startProgram(
    "domicile-speech-models",
    domicile.processes.spawn(["domicile-speech-models"], { stdin: true }),
    (line) => {
      onProgress(progressSchema.parse(JSON.parse(line)));
    },
  );
  return {
    ended: program.ended,
    stop: () => {
      program.use((process) => {
        process.closeStdin();
      });
    },
  };
};

/** A program being started, which can be used before it has. */
type Program = {
  use: (act: (process: Subprocess) => void) => void;
  ended: Promise<void>;
};

const startProgram = (
  name: string,
  starting: ReturnType<ProcessesDesktop["processes"]["spawn"]>,
  onLine: (line: string) => void,
): Program => {
  const started = starting.then((result) =>
    result.match({
      Err: (error) => {
        throw new Error(`${name} did not start: ${error.message}`);
      },
      Ok: (process) => process,
    }),
  );
  return {
    ended: started.then((process) => finish(name, process, onLine)),
    use: (act) => {
      // One that never started fails `ended`, which says so.
      started.then(act, () => undefined);
    },
  };
};

/** Reads `process` to its end, and throws unless it ended well. */
const finish = async (
  name: string,
  process: Subprocess,
  onLine: (line: string) => void,
): Promise<void> => {
  const complaints: string[] = [];
  const [exited] = await Promise.all([
    process.exited,
    linesOf(process.stdout, onLine),
    linesOf(process.stderr, (line) => complaints.push(line)),
  ]);
  exited.match({
    Err: (error) => {
      throw new Error(`${name} broke: ${error.message}`);
    },
    Ok: ({ code }) => {
      if (code !== 0) {
        throw new Error(`${name} failed: ${complaints.join("\n")}`);
      }
    },
  });
};

// Holds `pactl subscribe` open and reads the server again after each burst of
// changes settles, subscribing again when the subscription ends: at once after
// one that read the server, and ever later while there is none.

import type { Result } from "@cprussin/option-result";
import { logger } from "@domicile-desktop/sdk/logger";
import { sleep } from "@domicile-desktop/sdk/sleep";

import type { Audio } from "./audio";
import { AudioError } from "./audio-error";
import { C_LOCALE, pactl } from "./pactl";
import { lacksNames } from "./pactl-names";
import { reading } from "./reading";
import type { AudioDesktop, Report, Timing } from "./sound-server";
import { announcesAChange } from "./subscription";

const log = logger("audio");

/** See `SoundServer.watch`. */
export const watchAudio = (
  domicile: AudioDesktop,
  onAudio: (audio: Audio) => void,
  timing: Timing,
  report: Report,
): (() => void) => {
  const stopping = new AbortController();
  const told = (audio: Audio) => {
    if (!stopping.signal.aborted) {
      onAudio(audio);
    }
  };
  keepSubscribed(domicile, told, timing, report, stopping.signal).catch(
    (error: unknown) => {
      log.error("the sound server watch broke", error);
    },
  );
  return () => {
    stopping.abort();
  };
};

/** Subscribes until stopped, saying once if there is no sound server. */
const keepSubscribed = async (
  domicile: AudioDesktop,
  onAudio: (audio: Audio) => void,
  timing: Timing,
  report: Report,
  signal: AbortSignal,
) => {
  const names = lastNames(domicile);
  let said = false;
  let retryMs = timing.reopenMs;
  while (!signal.aborted) {
    const ended = await subscribe(
      domicile,
      onAudio,
      timing,
      report,
      signal,
      names,
    );
    if (!said) {
      said = ended.match({
        Err: (error) => {
          report(
            "no sound server to read; the mixer is empty until there is",
            error,
          );
          return true;
        },
        Ok: () => false,
      });
    }
    // Each try without a server runs pactl three times, so the tries slow down.
    const waitMs = ended.isOk() ? timing.reopenMs : retryMs;
    retryMs = ended.isOk()
      ? timing.reopenMs
      : Math.min(retryMs * 2, timing.reopenMaxMs);
    await sleep(waitMs, signal);
  }
};

/**
 * One subscription: reads the server, then again after each settled burst of
 * changes, until `pactl` exits. Fails if the first read does.
 */
const subscribe = async (
  domicile: AudioDesktop,
  onAudio: (audio: Audio) => void,
  timing: Timing,
  report: Report,
  signal: AbortSignal,
  names: Names,
): Promise<Result<"ended", AudioError>> =>
  (
    await domicile.processes.spawn(
      ["pactl", "-f", "json", "subscribe"],
      C_LOCALE,
    )
  )
    .mapErr((error): AudioError => AudioError.Refused(error.message))
    .andThenAsync(async (subscription) => {
      const kill = () => {
        subscription.kill();
      };
      signal.addEventListener("abort", kill);
      // Stopped while it started, so the listener never runs.
      if (signal.aborted) {
        kill();
      }
      const settling = {
        reads: Promise.resolve(),
        timer: undefined as ReturnType<typeof setTimeout> | undefined,
      };
      const changed = () => {
        clearTimeout(settling.timer);
        settling.timer = setTimeout(() => {
          settling.reads = settling.reads.then(async () => {
            (await readServer(domicile, names)).match({
              Err: (error) => {
                report("the sound server could not be read", error);
              },
              Ok: onAudio,
            });
          });
        }, timing.settleMs);
      };
      // Read after subscribing, so no change in between is missed.
      const first = await readServer(domicile, names);
      first.match({
        // Returned below, once the subscription ends.
        Err: () => undefined,
        Ok: onAudio,
      });
      await forEachEvent(subscription.stdout, (event) => {
        if (announcesAChange(event)) {
          changed();
        }
      });
      await subscription.exited;
      clearTimeout(settling.timer);
      await settling.reads;
      signal.removeEventListener("abort", kill);
      return first.map(() => "ended" as const);
    });

/** Reads the devices' names, as `pactl list` prints them. */
type Names = () => Promise<string>;

/**
 * A `Names` that gives what it last read when `pactl list` fails, as it does
 * on a locked desktop, which refuses it. `""` when it has read none.
 */
const lastNames = (domicile: AudioDesktop): Names => {
  let last = "";
  return async () => {
    last = (await pactl(domicile, ["list"])).unwrapOr(last);
    return last;
  };
};

/**
 * Reads the server's whole state once. The names `pactl` can't write as JSON
 * come from `names`.
 */
export const readServer = async (
  domicile: AudioDesktop,
  names: Names = lastNames(domicile),
): Promise<Result<Audio, AudioError>> => {
  const info = await pactl(domicile, ["-f", "json", "info"]);
  const list = await pactl(domicile, ["-f", "json", "list"]);
  const printed = list.map(lacksNames).unwrapOr(false) ? await names() : "";
  return info.andThen((server) =>
    list.map((devices) => parsed(server, devices, printed)),
  );
};

/** Throws on output that is not `pactl`'s JSON: a format this does not know. */
const parsed = (info: string, list: string, names: string): Audio =>
  reading(info, list, names).match({
    Err: (why) => {
      throw new Error(`unreadable pactl JSON: ${why}`);
    },
    Ok: (audio) => audio,
  });

/**
 * Calls `onEvent` with each JSON object in `stream`. An event ends at its
 * brace, since events hold no others and `pactl` 16 writes no newline after
 * one.
 */
const forEachEvent = async (
  stream: ReadableStream<Uint8Array>,
  onEvent: (event: string) => void,
) => {
  const decoder = new TextDecoder();
  let carried = "";
  for await (const bytes of stream) {
    const text = decoder.decode(bytes, { stream: true });
    const pieces = (carried + text).split("}");
    carried = pieces.slice(-1).join("");
    for (const piece of pieces.slice(0, -1)) {
      onEvent(`${piece}}`);
    }
  }
};

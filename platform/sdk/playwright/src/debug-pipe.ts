import type { ConnectOverCDPTransport } from "@playwright/test";
import { z } from "zod";
import type { Domicile } from "./domicile.ts";
import { inputGate } from "./input-gate.ts";
import type { Listener } from "./listener.ts";
import { listener } from "./listener.ts";
import type { Seat } from "./seat.ts";
import { seatOf } from "./seat.ts";

export type DebugPipe = {
  /** What Playwright drives pages through. */
  readonly transport: ConnectOverCDPTransport;
  readonly seat: Seat;
};

export type DebugPipeOptions = {
  /** What the desktop calls the script when it asks about it. */
  readonly name: string;
  readonly shell: boolean;
  readonly everyWindow: boolean;
};

/**
 * Asks the user to let the script drive the desk's pages, and opens the pipe
 * to them. Rejects with why, when they or the config don't allow it.
 */
export const openDebugPipe = (
  domicile: Domicile,
  { everyWindow, name, shell }: DebugPipeOptions,
): Promise<DebugPipe> =>
  new Promise((resolve, reject) => {
    const pipe = domicile.start([
      "debug-pipe",
      ...(shell ? ["--shell"] : []),
      name,
    ]);
    const say = (message: object) => {
      pipe.say(JSON.stringify(message));
    };
    const gate = inputGate(say);
    let letIn: Listener | undefined;
    const transport: ConnectOverCDPTransport = {
      close: pipe.end,
      send: (message) => {
        letIn?.sent(message);
        gate.say(message);
      },
    };
    pipe.onLine((line) => {
      if (letIn === undefined) {
        const { session } = letInSchema.parse(JSON.parse(line));
        const seat = seatOf(domicile, session);
        letIn = listener({
          everyWindow,
          say,
          seat,
          tell: (message) => transport.onmessage?.(message),
        });
        resolve({ seat, transport });
      } else {
        gate.hear(JSON.parse(line));
        letIn.hear(line);
      }
    });
    pipe.onEnd((why) => {
      // Rejects only a script that was never let in.
      reject(new Error(why ?? "the desktop let the script go"));
      transport.onclose?.(why);
    });
  });

/** The first line `domicile debug-pipe` prints. */
const letInSchema = z.object({ session: z.number() });

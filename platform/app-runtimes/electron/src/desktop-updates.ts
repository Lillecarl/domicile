import { apart, throwApart } from "./apart.ts";
import type { DesktopStatus } from "./electron/power.ts";
import type { ListedDisplay } from "./electron/screen.ts";
import { createLineFramer } from "./line-framer.ts";

/** Who hears the desktop's displays, and who its status. */
export type DesktopListeners = {
  readonly displays: readonly ((listed: readonly ListedDisplay[]) => void)[];
  readonly statuses: readonly ((status: DesktopStatus) => void)[];
};

/**
 * Hands `listeners` each update in `output`, what `domicile subscribe displays
 * status` prints, until it ends. A listener that throws stops no other.
 */
export const hearDesktopUpdates = async (
  output: AsyncIterable<Uint8Array>,
  { displays, statuses }: DesktopListeners,
  rethrow: typeof throwApart = throwApart,
) => {
  const decoder = new TextDecoder();
  const frame = createLineFramer();
  for await (const chunk of output) {
    const lines = frame(decoder.decode(chunk, { stream: true }));
    for (const line of lines.filter((l) => l.trim() !== "")) {
      const message = JSON.parse(line) as {
        type: string;
        displays?: ListedDisplay[];
        status?: DesktopStatus;
      } & DesktopStatus;
      if (message.type === "display_list" && message.displays !== undefined) {
        const listed = message.displays;
        for (const hear of displays) {
          apart(() => hear(listed), rethrow);
        }
      } else if (message.type === "status") {
        for (const hear of statuses) {
          apart(() => hear(message.status ?? message), rethrow);
        }
      }
    }
  }
};

/**
 * How long after an output ends the desktop is asked again: a second, doubling
 * up to half a minute while nothing answers.
 */
const FIRST_RETRY_MS = 1000;
const LAST_RETRY_MS = 30_000;

/**
 * Hands `listeners` each update in `subscribe`'s output, and subscribes again
 * when it ends, as it does when the compositor restarts. `wait` sleeps.
 */
export const followDesktopUpdates = async (
  subscribe: () => AsyncIterable<Uint8Array>,
  listeners: DesktopListeners,
  wait: (milliseconds: number) => Promise<void> = asleep,
) => {
  let retry = FIRST_RETRY_MS;
  const answers = async function* () {
    for await (const chunk of subscribe()) {
      retry = FIRST_RETRY_MS;
      yield chunk;
    }
  };
  for (;;) {
    await hearDesktopUpdates(answers(), listeners);
    const pause = retry;
    retry = Math.min(retry * 2, LAST_RETRY_MS);
    await wait(pause);
  }
};

/** Sleeps without keeping the app running. */
const asleep = (milliseconds: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds).unref();
  });

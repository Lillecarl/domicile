import { z } from "zod";

/** What stands between Playwright's messages and the desktop. */
export type InputGate = {
  /** Takes a message the desktop sent. */
  readonly hear: (message: unknown) => void;
  /** Sends the desktop a message, now or once its page can take it. */
  readonly say: (message: object) => void;
};

/**
 * Holds a script's keys and pointer until the page they go to has drawn.
 *
 * The engine drops what reaches a page before then, so that nobody presses what
 * they can't see yet. Playwright starts its own browsers with that off, and
 * doesn't wait. A page with nothing to draw never says it has, so none waits
 * more than `longest` milliseconds.
 */
export const inputGate = (
  send: (message: object) => void,
  longest = 1000,
): InputGate => {
  /** The page each session is for, which its main frame is named for too. */
  const pages = new Map<string, string>();
  /** What is held for each session whose page hasn't drawn. */
  const held = new Map<string, object[]>();

  const release = (sessionId: string) => {
    const messages = held.get(sessionId) ?? [];
    held.delete(sessionId);
    for (const message of messages) {
      send(message);
    }
  };

  return {
    hear: (message) => {
      const attached = attachedSchema.safeParse(message);
      const reached = lifecycleSchema.safeParse(message);
      if (attached.success) {
        const { sessionId, targetInfo } = attached.data.params;
        pages.set(sessionId, targetInfo.targetId);
      } else if (reached.success) {
        const { params, sessionId } = reached.data;
        // The page takes the input of the frames in it, so only it counts.
        const isPage = params.frameId === pages.get(sessionId);
        if (isPage && params.name === "init") {
          held.set(sessionId, held.get(sessionId) ?? []);
        } else if (isPage) {
          release(sessionId);
        }
      }
    },
    say: (message) => {
      const input = inputSchema.safeParse(message);
      const messages = input.success
        ? held.get(input.data.sessionId)
        : undefined;
      if (!input.success || messages === undefined) {
        send(message);
      } else {
        if (messages.length === 0) {
          setTimeout(() => {
            release(input.data.sessionId);
          }, longest);
        }
        messages.push(message);
      }
    },
  };
};

const attachedSchema = z.object({
  method: z.literal("Target.attachedToTarget"),
  params: z.object({
    sessionId: z.string(),
    targetInfo: z.object({ targetId: z.string() }),
  }),
});

/** A frame started to load a document, or drew it for the first time. */
const lifecycleSchema = z.object({
  method: z.literal("Page.lifecycleEvent"),
  params: z.object({
    frameId: z.string(),
    name: z.enum(["firstPaint", "init"]),
  }),
  sessionId: z.string(),
});

const inputSchema = z.object({
  method: z.templateLiteral(["Input.", z.string()]),
  sessionId: z.string(),
});

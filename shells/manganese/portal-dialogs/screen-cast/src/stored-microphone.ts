import { z } from "zod";

// The microphone the shell's own screen recording picked last, stored locally
// so the next recording starts with it. Every page of the desktop shares one
// origin.

/** The storage key, versioned per the persisted-state rule. */
const KEY = "screen-record-microphone:v1";

const microphoneSchema = z.object({
  /** A node name, or `undefined` for the default microphone. */
  node: z.string().optional(),
  ownTrack: z.boolean(),
});

/** A microphone picked: a node by name, or the default when `node` is unset. */
export type StoredMicrophone = z.infer<typeof microphoneSchema>;

// Invalid JSON is a parse issue, not a throw, so it is handled like any other
// invalid value.
const storedSchema = z
  .string()
  .transform((text, context): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      context.addIssue({ code: "custom", message: "not JSON" });
      return z.NEVER;
    }
  })
  .pipe(microphoneSchema);

/**
 * The microphone picked last, or `undefined` for none. Parsed rather than
 * cast: an unreadable value counts as none, and the recording records no
 * microphone until one is picked.
 */
export const storedMicrophone = (): StoredMicrophone | undefined => {
  const stored = globalThis.localStorage.getItem(KEY);
  return stored === null ? undefined : storedSchema.safeParse(stored).data;
};

/** Store `microphone` for the next recording, or clear it for none. */
export const storeMicrophone = (
  microphone: StoredMicrophone | undefined,
): void => {
  if (microphone === undefined) {
    globalThis.localStorage.removeItem(KEY);
  } else {
    globalThis.localStorage.setItem(KEY, JSON.stringify(microphone));
  }
};

// What an on-screen keyboard hears and types: `domicile.keyboard.screen`,
// `domicile.keyboard.typeOnScreen` and `domicile.keyboard.tapOnScreen`. See
// docs/architecture/TEXT-INPUT.md#on-screen-keyboard.

import type { z } from "zod";
import type { textFieldSchema } from "./system-wire-schemas";

/** What the editor takes, as `text-input-v3`'s `content_purpose` names it. */
export type ContentPurpose =
  | "normal"
  | "alpha"
  | "digits"
  | "number"
  | "phone"
  | "url"
  | "email"
  | "name"
  | "password"
  | "pin"
  | "date"
  | "time"
  | "datetime"
  | "terminal";

/** How the editor wants text, as `text-input-v3`'s `content_hint` bits name it. */
export type ContentHint =
  | "completion"
  | "spellcheck"
  | "auto_capitalization"
  | "lowercase"
  | "uppercase"
  | "titlecase"
  | "hidden_text"
  | "sensitive_data"
  | "latin"
  | "multiline";

// In the protocol's order: the purpose is the index.
const PURPOSES: readonly ContentPurpose[] = [
  "normal",
  "alpha",
  "digits",
  "number",
  "phone",
  "url",
  "email",
  "name",
  "password",
  "pin",
  "date",
  "time",
  "datetime",
  "terminal",
];

// In the protocol's order: the hint is bit `1 << index`.
const HINTS: readonly ContentHint[] = [
  "completion",
  "spellcheck",
  "auto_capitalization",
  "lowercase",
  "uppercase",
  "titlecase",
  "hidden_text",
  "sensitive_data",
  "latin",
  "multiline",
];

/** The text around the editor's cursor. */
export type Surrounding = {
  text: string;
  /** The cursor, a byte offset into `text` as UTF-8. */
  cursor: number;
  /** The selection's other end, a byte offset into `text` as UTF-8. */
  anchor: number;
};

/**
 * The editor an on-screen keyboard types into, or `enabled: false` when no
 * editor has the keyboard.
 */
export type KeyboardField = {
  enabled: boolean;
  purpose: ContentPurpose;
  hints: readonly ContentHint[];
  /** Absent when the editor says nothing of its text, as a terminal. */
  surrounding: Surrounding | undefined;
};

/**
 * What an on-screen keyboard did to the editor, applied together: delete
 * around the cursor, commit, then show the preedit.
 */
export type ScreenTyping = {
  /** Bytes as UTF-8 to delete before and after the cursor. */
  delete?: readonly [before: number, after: number];
  commit?: string;
  /** Text shown in place, not yet committed, with its cursor. */
  preedit?: { text: string; cursorBegin: number; cursorEnd: number };
};

/** A field as the compositor sends it. */
type WireTextField = z.infer<typeof textFieldSchema>;

/**
 * The keyboard's field, from the compositor's. Throws on a purpose
 * `text-input-v3` does not name, as the compositor and the SDK ship together.
 */
export const keyboardFieldOf = (field: WireTextField): KeyboardField => ({
  enabled: field.enabled,
  hints: HINTS.filter((_, bit) => (field.hint & (1 << bit)) !== 0),
  purpose: purposeOf(field.purpose),
  surrounding: field.surrounding,
});

/** What the keyboard typed, as the compositor reads it. */
export const wireScreenTyping = (
  typed: ScreenTyping,
): {
  commit?: string;
  delete?: [number, number];
  preedit?: { cursor_begin: number; cursor_end: number; text: string };
} => ({
  ...(typed.commit === undefined ? {} : { commit: typed.commit }),
  ...(typed.delete === undefined ? {} : { delete: [...typed.delete] }),
  ...(typed.preedit === undefined
    ? {}
    : {
        preedit: {
          cursor_begin: typed.preedit.cursorBegin,
          cursor_end: typed.preedit.cursorEnd,
          text: typed.preedit.text,
        },
      }),
});

const purposeOf = (purpose: number): ContentPurpose => {
  const named = PURPOSES[purpose];
  if (named === undefined) {
    throw new Error(
      `text-input-v3 names no content purpose ${purpose.toString()}`,
    );
  } else {
    return named;
  }
};

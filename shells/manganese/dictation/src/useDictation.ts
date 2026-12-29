import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import { logger } from "@domicile-desktop/sdk/logger";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Dictation } from "./create-dictation";
import { createDictation } from "./create-dictation";
import { downloadModel, recordSpeech } from "./programs";
import { DictationStateKind } from "./state";
import { startTyping } from "./typing";
import { waits } from "./waits";

const log = logger("dictation");

type Options = {
  /** Whether the desk is locked, which ends a dictation. */
  locked: boolean;
  /** Whether any modifier is down. */
  modifierHeld: boolean;
  /** The argv a press records through; `domicile-transcribe` while empty. */
  program: readonly string[];
};

/**
 * The desk's dictation. While one is under way, Escape cancels it, whichever
 * window has the keyboard.
 */
export const useDictation = (
  domicile: Domicile,
  { locked, modifierHeld, program }: Options,
): Dictation => {
  // Read at each press, so a new program takes effect at the next one.
  const latestProgram = useRef(program);
  const [{ dictation, modifiers }] = useState(() =>
    dictationOn(domicile, latestProgram),
  );

  useLayoutEffect(() => {
    modifiers.set(!modifierHeld);
  }, [modifiers, modifierHeld]);

  useLayoutEffect(() => {
    latestProgram.current = program;
  }, [program]);

  useEffect(() => {
    if (locked) {
      dictation.cancel();
    }
  }, [dictation, locked]);

  useEffect(() => cancelOnEscape(domicile, dictation), [dictation, domicile]);

  return dictation;
};

/**
 * Tells `dictation` which window has the keyboard; `undefined` while none or a
 * panel has it.
 */
export const useDictationFocus = (
  dictation: Dictation,
  focused: string | undefined,
): void => {
  // Before the paint, so a press right after a focus finds the new window.
  useLayoutEffect(() => {
    dictation.focus(focused);
  }, [dictation, focused]);
};

const dictationOn = (
  domicile: Domicile,
  program: { readonly current: readonly string[] },
) => {
  const modifiers = waits();
  return {
    dictation: createDictation({
      download: (onProgress) => downloadModel(domicile, onProgress),
      now: Date.now,
      record: (onSpeech) => recordSpeech(domicile, program.current, onSpeech),
      report: (why) => {
        log.error("failed", why);
      },
      startTyping: () => startTyping(domicile, modifiers.until),
    }),
    modifiers,
  };
};

/**
 * Escape alone, and with Meta still held for the default chord. Grabbed only
 * while a dictation is under way, so it stays the windows' own otherwise.
 */
const CANCELS = ["Escape", "Meta+Escape"] as const;

const cancelOnEscape = (
  { keyboard }: Pick<Domicile, "keyboard">,
  dictation: Dictation,
): (() => void) => {
  const grabbed = { now: false };
  const follow = () => {
    const { kind } = dictation.state();
    const wanted =
      kind === DictationStateKind.Listening ||
      kind === DictationStateKind.Writing;
    if (wanted !== grabbed.now) {
      grabbed.now = wanted;
      for (const chord of CANCELS) {
        if (wanted) {
          keyboard.grab(chord);
        } else {
          keyboard.ungrab(chord);
        }
      }
    }
  };
  const stopFollowing = dictation.subscribe(follow);
  const stopHearing = keyboard.on("shortcut", ({ chord }) => {
    if (grabbed.now && CANCELS.some((cancels) => cancels === chord)) {
      dictation.cancel();
    }
  });
  return () => {
    dictation.cancel();
    stopFollowing();
    stopHearing();
  };
};

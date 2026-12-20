// The calls this library's lock screen readouts make, for a shell to pass to
// `domicile.session.setLockReadouts`. A locked desktop runs nothing else. See
// docs/architecture/LOCK-READOUTS-FROM-THE-SHELL.md.

import { LockReadout, ReadoutWord } from "@domicile-desktop/sdk/system";

/** `pactl`'s environment: this library reads its output in the C locale. */
const C_LOCALE = { LC_ALL: "C" };

/** The highest raw volume the lock screen may set: 150%, as the mixer. */
const LOUDEST = 98_304;

/**
 * The sound server's state and changes, and an output's volume and mute, as
 * the volume keys may. The sink name is free text from the lock screen, after
 * `--` so it is never read as an option. Inputs are left out: unmuting a
 * microphone would let a locked desktop record.
 */
export const lockScreenReadouts: readonly LockReadout[] = [
  LockReadout.Spawn({
    argv: [
      ReadoutWord.Is("pactl"),
      ReadoutWord.Is("-f"),
      ReadoutWord.Is("json"),
      ReadoutWord.OneOf(["info", "list", "subscribe"]),
    ],
    env: C_LOCALE,
  }),
  LockReadout.Spawn({
    argv: [
      ReadoutWord.Is("pactl"),
      ReadoutWord.Is("--"),
      ReadoutWord.Is("set-sink-volume"),
      ReadoutWord.Name(),
      ReadoutWord.Whole(LOUDEST),
    ],
    env: C_LOCALE,
  }),
  LockReadout.Spawn({
    argv: [
      ReadoutWord.Is("pactl"),
      ReadoutWord.Is("--"),
      ReadoutWord.Is("set-sink-mute"),
      ReadoutWord.Name(),
      ReadoutWord.OneOf(["0", "1"]),
    ],
    env: C_LOCALE,
  }),
];

// The calls this library's lock screen readouts make, for a shell to pass to
// `domicile.session.setLockReadouts`. A locked desktop runs nothing else. See
// docs/architecture/LOCK-READOUTS-FROM-THE-SHELL.md.

import type { LockReadout } from "@domicile-desktop/sdk/system";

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
  {
    spawn: {
      argv: [
        { is: "pactl" },
        { is: "-f" },
        { is: "json" },
        { oneOf: ["info", "list", "subscribe"] },
      ],
      env: C_LOCALE,
    },
  },
  {
    spawn: {
      argv: [
        { is: "pactl" },
        { is: "--" },
        { is: "set-sink-volume" },
        "name",
        { whole: LOUDEST },
      ],
      env: C_LOCALE,
    },
  },
  {
    spawn: {
      argv: [
        { is: "pactl" },
        { is: "--" },
        { is: "set-sink-mute" },
        "name",
        { oneOf: ["0", "1"] },
      ],
      env: C_LOCALE,
    },
  },
];

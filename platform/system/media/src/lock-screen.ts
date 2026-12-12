// The calls this library's lock screen readouts make, for a shell to pass to
// `domicile.session.setLockReadouts`. A locked desktop runs nothing else. See
// docs/architecture/LOCK-READOUTS-FROM-THE-SHELL.md.

import type { LockReadout, ReadoutWord } from "@domicile-desktop/sdk/system";
import { Bus } from "@domicile-desktop/sdk/system";

const BUS = "org.freedesktop.DBus";
const PLAYERS: ReadoutWord = { under: "org.mpris.MediaPlayer2." };
const PLAYER_PATH = "/org/mpris/MediaPlayer2";
const PLAYER = "org.mpris.MediaPlayer2.Player";

/** A player's `member`, with no arguments. */
const pressed = (member: string): LockReadout => ({
  call: {
    bus: Bus.Session,
    destination: PLAYERS,
    interface: PLAYER,
    member,
    path: PLAYER_PATH,
  },
});

/**
 * The MPRIS players on the session bus, what each plays, and play, pause and
 * skip. Every member of `org.mpris.MediaPlayer2.` answers the same interface,
 * so `under` reaches nothing more. Track titles and artwork come from the
 * player: show them as text, and load no artwork from the network.
 */
export const lockScreenReadouts: readonly LockReadout[] = [
  {
    call: {
      bus: Bus.Session,
      destination: { is: BUS },
      interface: BUS,
      member: "ListNames",
      path: "/org/freedesktop/DBus",
    },
  },
  {
    match: {
      bus: Bus.Session,
      interface: BUS,
      member: "NameOwnerChanged",
      path: "/org/freedesktop/DBus",
      sender: BUS,
    },
  },
  {
    call: {
      body: [{ oneOf: ["org.mpris.MediaPlayer2", PLAYER] }],
      bus: Bus.Session,
      destination: PLAYERS,
      interface: "org.freedesktop.DBus.Properties",
      member: "GetAll",
      path: PLAYER_PATH,
      signature: "s",
    },
  },
  pressed("PlayPause"),
  pressed("Next"),
  pressed("Previous"),
  { match: { bus: Bus.Session, path: PLAYER_PATH } },
];

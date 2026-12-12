// The calls this library's lock screen readouts make, for a shell to pass to
// `domicile.session.setLockReadouts`. A locked desktop runs nothing else. See
// docs/architecture/LOCK-READOUTS-FROM-THE-SHELL.md.

import { Bus, LockReadout, ReadoutWord } from "@domicile-desktop/sdk/system";

const BUS = "org.freedesktop.DBus";
const PLAYERS = ReadoutWord.Under("org.mpris.MediaPlayer2.");
const PLAYER_PATH = "/org/mpris/MediaPlayer2";
const PLAYER = "org.mpris.MediaPlayer2.Player";
const PROPERTIES = "org.freedesktop.DBus.Properties";

/** A player's `member`, with no arguments. */
const pressed = (member: string) =>
  LockReadout.Call({
    bus: Bus.Session,
    destination: PLAYERS,
    interface: PLAYER,
    member,
    path: PLAYER_PATH,
  });

/**
 * The MPRIS players on the session bus, what each plays, and play, pause and
 * skip. Every member of `org.mpris.MediaPlayer2.` answers the same interface,
 * so `under` reaches nothing more. Track titles and artwork come from the
 * player: show them as text, and load no artwork from the network.
 */
export const lockScreenReadouts: readonly LockReadout[] = [
  LockReadout.Call({
    bus: Bus.Session,
    destination: ReadoutWord.Is(BUS),
    interface: BUS,
    member: "ListNames",
    path: "/org/freedesktop/DBus",
  }),
  LockReadout.Match({
    bus: Bus.Session,
    interface: BUS,
    member: "NameOwnerChanged",
    path: "/org/freedesktop/DBus",
    sender: BUS,
  }),
  LockReadout.Call({
    body: [ReadoutWord.OneOf(["org.mpris.MediaPlayer2", PLAYER])],
    bus: Bus.Session,
    destination: PLAYERS,
    interface: PROPERTIES,
    member: "GetAll",
    path: PLAYER_PATH,
    signature: "s",
  }),
  pressed("PlayPause"),
  pressed("Next"),
  pressed("Previous"),
  LockReadout.Match({
    bus: Bus.Session,
    interface: PROPERTIES,
    member: "PropertiesChanged",
    path: PLAYER_PATH,
  }),
  LockReadout.Match({
    bus: Bus.Session,
    interface: PLAYER,
    member: "Seeked",
    path: PLAYER_PATH,
  }),
];

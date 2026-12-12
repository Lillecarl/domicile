// MPRIS media players over the session bus: what each plays, kept current,
// and play, pause and skip. See docs/SHELL-SYSTEM-ACCESS.md.

import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";
import type { Dbus } from "@domicile-desktop/sdk/desktop/dbus";
import { variant } from "@domicile-desktop/sdk/desktop/dbus-properties";
import { logger } from "@domicile-desktop/sdk/logger";
import type {
  DbusMatch,
  DbusSignal,
  Listened,
  Listening,
  SystemError,
} from "@domicile-desktop/sdk/system";
import {
  Bus,
  ListenedKind,
  SystemErrorKind,
} from "@domicile-desktop/sdk/system";
import { z } from "zod";

const log = logger("media");

/** Every player's bus name starts with this, such as `org.mpris.MediaPlayer2.mpv`. */
export const PLAYERS = "org.mpris.MediaPlayer2.";

/** playerctl's daemon. It passes calls on to a player that is listed itself. */
const PLAYERCTLD = "org.mpris.MediaPlayer2.playerctld";

const PATH = "/org/mpris/MediaPlayer2";
const ROOT = "org.mpris.MediaPlayer2";
const PLAYER = "org.mpris.MediaPlayer2.Player";
const BUS = "org.freedesktop.DBus";
const BUS_PATH = "/org/freedesktop/DBus";

/** How long a player has to answer before a reading leaves it out. */
const ANSWER_MS = 2000;

export type Status = "Playing" | "Paused" | "Stopped";

/** A player and its track. Times are in microseconds, as MPRIS has them. */
export type Player = {
  name: string;
  /** What it calls itself, such as `mpv` or `Spotify`. */
  identity: string;
  status: Status;
  title: string;
  artists: string[];
  album: string;
  /**
   * The cover's address, for a track that has one. A shell draws one on the
   * web only from an origin it names in its `package.json`.
   */
  art: string | undefined;
  /** The track's object path, which `SetPosition` names. */
  track: string | undefined;
  /** `undefined` for a stream. */
  length: number | undefined;
  /** Where the track was at `readAt`, in milliseconds since the epoch. */
  position: number;
  readAt: number;
  rate: number;
  canPlay: boolean;
  canPause: boolean;
  canGoNext: boolean;
  canGoPrevious: boolean;
  canSeek: boolean;
};

/** What a player can be asked while the desktop is locked. */
export type Control = "PlayPause" | "Next" | "Previous";

export type MediaDesktop = { readonly dbus: Pick<Dbus, "call" | "match"> };

type CallDesktop = { readonly dbus: Pick<Dbus, "call"> };

/** Reads the player with a name, or `undefined` for one that never answers. */
type ReadInTime = (
  name: string,
) => Promise<Result<Player, SystemError> | undefined>;

/**
 * The names on the bus now, and each player's properties, without players
 * that quit, aren't serving yet or never answer, such as a suspended one. One
 * that fails is left out while others can be read: any program can be a player.
 * `now` gives each reading's `readAt`.
 */
export const readPlayers = async (
  domicile: CallDesktop,
  now: () => number = Date.now,
): Promise<Result<Player[], SystemError>> =>
  readPlayersWith(domicile, (name) => inTime(readPlayer(domicile, name, now)));

/** {@link readPlayers}, each read by `read`: `undefined` leaves a player out. */
const readPlayersWith = async (
  domicile: CallDesktop,
  read: ReadInTime,
): Promise<Result<Player[], SystemError>> =>
  (
    await domicile.dbus.call({
      bus: Bus.Session,
      destination: BUS,
      interface: BUS,
      member: "ListNames",
      path: BUS_PATH,
    })
  ).andThenAsync(async ({ body }) => {
    const names = listNamesSchema.parse(body)[0].filter(isAPlayersName).sort();
    const answers = (await Promise.all(names.map(read))).filter(
      (answer) => answer !== undefined,
    );
    const players = answers.flatMap((player) =>
      player.match({ Err: () => [], Ok: (each) => [each] }),
    );
    const [failure] = answers.flatMap((player) =>
      player.match({
        Err: (error) => (absent(error) ? [] : [error]),
        Ok: () => [],
      }),
    );
    return failure === undefined || players.length > 0
      ? Ok(players)
      : Err(failure);
  });

export const readPlayer = async (
  domicile: CallDesktop,
  name: string,
  now: () => number = Date.now,
): Promise<Result<Player, SystemError>> => {
  // Taken before the call, so a reading after a seek is never placed early.
  const readAt = now();
  const [root, player] = await Promise.all([
    getAll(domicile, name, ROOT),
    getAll(domicile, name, PLAYER),
  ]);
  return root.andThen((rootProperties) =>
    player.map((properties) =>
      playerOf(name, rootProperties, properties, readAt),
    ),
  );
};

const isAPlayersName = (name: string): boolean =>
  name.startsWith(PLAYERS) && name !== PLAYERCTLD;

/**
 * Reads players in time, and asks one that was too late nothing more until its
 * call ends, so it holds up one reading and not each one after. `onEnd` is
 * called then.
 */
const skippingLate = (domicile: CallDesktop, onEnd: () => void): ReadInTime => {
  const late = new Set<string>();
  return async (name) => {
    if (late.has(name)) {
      return undefined;
    } else {
      const reading = readPlayer(domicile, name);
      const answer = await inTime(reading);
      if (answer === undefined) {
        late.add(name);
        reading
          .finally(() => {
            late.delete(name);
            onEnd();
          })
          .catch(logFailure);
      }
      return answer;
    }
  };
};

/** What `read` resolves with, or `undefined` once it takes too long. */
const inTime = async <T>(read: Promise<T>): Promise<T | undefined> => {
  const late = Promise.withResolvers<undefined>();
  const timer = setTimeout(() => {
    late.resolve(undefined);
  }, ANSWER_MS);
  try {
    return await Promise.race([read, late.promise]);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * The errors of a call to a name with no player: one that quit after the
 * listing, or that took its name before it serves the interfaces.
 */
const ABSENT: readonly string[] = [
  "org.freedesktop.DBus.Error.ServiceUnknown",
  "org.freedesktop.DBus.Error.NameHasNoOwner",
  "org.freedesktop.DBus.Error.UnknownObject",
  "org.freedesktop.DBus.Error.UnknownMethod",
  "org.freedesktop.DBus.Error.UnknownInterface",
];

const absent = (error: SystemError): boolean =>
  error.kind === SystemErrorKind.Dbus &&
  ABSENT.some((name) => error.message.startsWith(name));

/**
 * Calls `onPlayers` with the players now and after each change, and returns a
 * function that stops watching. A change is a player that starts or quits, or
 * one whose properties change or that seeks. Changes come in bursts, so a read
 * in progress is followed by one more read, not one per change. A player that
 * never answers holds up the first read only, and is listed once it answers.
 *
 * An `Err` is a D-Bus failure. The watch keeps listening after a failed read,
 * so a later change reads again.
 */
export const watchPlayers = (
  domicile: MediaDesktop,
  onPlayers: (players: Result<Player[], SystemError>) => void,
): (() => void) => {
  const watch: Watch = { listening: [], stopped: false };
  const report = (players: Result<Player[], SystemError>) => {
    if (!watch.stopped) {
      onPlayers(players);
    }
  };
  const read = skippingLate(domicile, () => {
    if (!watch.stopped) {
      reread().catch(logFailure);
    }
  });
  const reread = coalesced(async () => {
    report(await readPlayersWith(domicile, read));
  });
  follow(domicile, watch, report, reread).catch(logFailure);
  return () => {
    watch.stopped = true;
    for (const listening of watch.listening) {
      listening.stop();
    }
  };
};

/** Asks player `name` to play or pause, or to skip. */
export const control = async (
  domicile: CallDesktop,
  name: string,
  member: Control,
): Promise<Result<"done", SystemError>> =>
  (
    await domicile.dbus.call({
      bus: Bus.Session,
      destination: name,
      interface: PLAYER,
      member,
      path: PATH,
    })
  ).map(() => "done");

export const playPause = (domicile: CallDesktop, name: string) =>
  control(domicile, name, "PlayPause");

export const next = (domicile: CallDesktop, name: string) =>
  control(domicile, name, "Next");

export const previous = (domicile: CallDesktop, name: string) =>
  control(domicile, name, "Previous");

/**
 * Where `player` is at `now` milliseconds: it moves on while it plays, and
 * stops at the track's end.
 */
export const positionAt = (player: Player, now: number): number => {
  const moved =
    player.status === "Playing"
      ? (now - player.readAt) * 1000 * player.rate
      : 0;
  const at = Math.max(0, player.position + moved);
  return player.length === undefined ? at : Math.min(player.length, at);
};

/** Names that come and go: a player that starts or quits. */
const NAMES: DbusMatch = {
  bus: Bus.Session,
  interface: BUS,
  member: "NameOwnerChanged",
  path: BUS_PATH,
  sender: BUS,
};

/**
 * Each player's `PropertiesChanged`. Any client can own a name under
 * {@link PLAYERS}, so the path and interface, not a sender, pick them out: a
 * locked desktop refuses a match with no sender that names no interface.
 */
const CHANGES: DbusMatch = {
  bus: Bus.Session,
  interface: "org.freedesktop.DBus.Properties",
  member: "PropertiesChanged",
  path: PATH,
};

/** Each player's `Seeked`, picked out as {@link CHANGES} are. */
const SEEKS: DbusMatch = {
  bus: Bus.Session,
  interface: PLAYER,
  member: "Seeked",
  path: PATH,
};

/** A watch's state, shared by its loop and its stop function. */
type Watch = {
  listening: Listening<Listened<DbusSignal>>[];
  stopped: boolean;
};

/** Listen, read, then read again on each change until the matches end. */
const follow = async (
  domicile: MediaDesktop,
  watch: Watch,
  report: (players: Result<Player[], SystemError>) => void,
  reread: () => Promise<void>,
): Promise<void> => {
  const [names, changes, seeks] = await Promise.all([
    domicile.dbus.match(NAMES),
    domicile.dbus.match(CHANGES),
    domicile.dbus.match(SEEKS),
  ]);
  watch.listening = [names, changes, seeks].flatMap((each) =>
    each.match({ Err: () => [], Ok: (heard) => [heard] }),
  );
  const stopAll = () => {
    for (const each of watch.listening) {
      each.stop();
    }
  };
  if (watch.stopped) {
    stopAll();
  } else {
    await names
      .andThen((heardNames) =>
        changes.andThen((heardChanges) =>
          seeks.map(
            (heardSeeks) => [heardNames, heardChanges, heardSeeks] as const,
          ),
        ),
      )
      .match({
        Err: (error) => {
          stopAll();
          report(Err(error));
          return Promise.resolve();
        },
        Ok: async ([heardNames, heardChanges, heardSeeks]) => {
          reread().catch(logFailure);
          await Promise.all([
            hear(heardNames, isAPlayer, reread, report),
            hear(heardChanges, () => true, reread, report),
            hear(heardSeeks, () => true, reread, report),
          ]);
        },
      });
  }
};

/**
 * Reads again on each signal that `matters` and after a compositor restart,
 * until the match ends; reports a match that ends with an error.
 */
const hear = async (
  listening: Listening<Listened<DbusSignal>>,
  matters: (signal: DbusSignal) => boolean,
  reread: () => Promise<void>,
  report: (players: Result<Player[], SystemError>) => void,
): Promise<void> => {
  const reader = listening.items.getReader();
  for (let item = await reader.read(); !item.done; item = await reader.read()) {
    if (item.value.kind === ListenedKind.Missed || matters(item.value.item)) {
      reread().catch(logFailure);
    }
  }
  (await listening.ended).match({
    Err: (error) => {
      report(Err(error));
    },
    Ok: () => {
      /* stopped by the caller */
    },
  });
};

const isAPlayer = (signal: DbusSignal): boolean => {
  const [name] = signal.body;
  return typeof name === "string" && isAPlayersName(name);
};

/**
 * `run`, at most once at a time: a call while it runs makes it run once more
 * after, however many calls came.
 */
const coalesced = (run: () => Promise<void>): (() => Promise<void>) => {
  const state: { running: Promise<void> | undefined; again: boolean } = {
    again: false,
    running: undefined,
  };
  const loop = async () => {
    try {
      do {
        state.again = false;
        await run();
      } while (state.again);
    } finally {
      state.running = undefined;
    }
  };
  return () => {
    if (state.running === undefined) {
      state.running = loop();
    } else {
      state.again = true;
    }
    return state.running;
  };
};

const getAll = async (
  domicile: CallDesktop,
  name: string,
  iface: string,
): Promise<Result<Properties, SystemError>> =>
  (
    await domicile.dbus.call({
      body: [iface],
      bus: Bus.Session,
      destination: name,
      interface: "org.freedesktop.DBus.Properties",
      member: "GetAll",
      path: PATH,
      signature: "s",
    })
  ).andThen(({ body }) => {
    const { data, success } = getAllSchema.safeParse(body);
    return success
      ? Ok(data[0])
      : Err({
          kind: SystemErrorKind.Dbus,
          message: `${name} answered GetAll of ${iface} with something other than properties`,
        });
  });

/**
 * One property, read leniently: players fill MPRIS loosely, so a value of
 * the wrong type counts as missing rather than failing the whole player.
 */
const lenient = <T>(schema: z.ZodType<T>) =>
  variant(schema).optional().catch(undefined);

const metadataSchema = z.looseObject({
  "mpris:artUrl": lenient(z.string()),
  "mpris:length": lenient(z.number()),
  "mpris:trackid": lenient(z.string()),
  "xesam:album": lenient(z.string()),
  "xesam:artist": lenient(z.array(z.string())),
  "xesam:title": lenient(z.string()),
});

const rootSchema = z.looseObject({ Identity: lenient(z.string()) });

const playerSchema = z.looseObject({
  CanGoNext: lenient(z.boolean()),
  CanGoPrevious: lenient(z.boolean()),
  CanPause: lenient(z.boolean()),
  CanPlay: lenient(z.boolean()),
  CanSeek: lenient(z.boolean()),
  Metadata: lenient(metadataSchema),
  PlaybackStatus: lenient(z.enum(["Playing", "Paused", "Stopped"])),
  Position: lenient(z.number()),
  Rate: lenient(z.number()),
});

type Properties = Record<string, unknown>;

const getAllSchema = z.tuple([z.record(z.string(), z.unknown())]);

const listNamesSchema = z.tuple([z.array(z.string())]);

/** A capability a player leaves out, it has: MPRIS's default. */
const can = (flag: boolean | undefined) => flag !== false;

const given = (text: string | undefined) =>
  text === undefined || text === "" ? undefined : text;

const playerOf = (
  name: string,
  rootProperties: Properties,
  playerProperties: Properties,
  readAt: number,
): Player => {
  const root = rootSchema.parse(rootProperties);
  const player = playerSchema.parse(playerProperties);
  const metadata = player.Metadata ?? {};
  const length = metadata["mpris:length"];
  return {
    album: metadata["xesam:album"] ?? "",
    art: given(metadata["mpris:artUrl"]),
    artists: metadata["xesam:artist"] ?? [],
    canGoNext: can(player.CanGoNext),
    canGoPrevious: can(player.CanGoPrevious),
    canPause: can(player.CanPause),
    canPlay: can(player.CanPlay),
    canSeek: can(player.CanSeek),
    identity: given(root.Identity) ?? name.slice(PLAYERS.length),
    length: length !== undefined && length > 0 ? length : undefined,
    name,
    position: player.Position ?? 0,
    rate: player.Rate ?? 1,
    readAt,
    status: player.PlaybackStatus ?? "Stopped",
    title: metadata["xesam:title"] ?? "",
    track: given(metadata["mpris:trackid"]),
  };
};

const logFailure = (error: unknown) => {
  log.error("Watching players failed", error);
};

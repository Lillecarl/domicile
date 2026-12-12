import { afterEach, describe, expect, it, jest } from "bun:test";
import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";
import type {
  DbusBody,
  DbusCall,
  DbusMatch,
  DbusSignal,
  Listening,
  SystemError,
} from "@domicile-desktop/sdk/system";
import { Bus, Listened, SystemErrorKind } from "@domicile-desktop/sdk/system";

import type { Player } from "./media";
import {
  control,
  positionAt,
  readPlayer,
  readPlayers,
  watchPlayers,
} from "./media";

const MPV = "org.mpris.MediaPlayer2.mpv";
const SPOTIFY = "org.mpris.MediaPlayer2.spotify";
const PLAYERCTLD = "org.mpris.MediaPlayer2.playerctld";

const NO_REPLY: SystemError = {
  kind: SystemErrorKind.Dbus,
  message: "org.freedesktop.DBus.Error.NoReply: Did not receive a reply",
};

const SERVICE_UNKNOWN: SystemError = {
  kind: SystemErrorKind.Dbus,
  message: "org.freedesktop.DBus.Error.ServiceUnknown: The name is not owned",
};

/** What playerctld answers a player's calls with while none runs. */
const NO_ACTIVE_PLAYER: SystemError = {
  kind: SystemErrorKind.Dbus,
  message:
    "com.github.altdesktop.playerctld.NoActivePlayer: No player is being controlled by playerctld",
};

/** `GetAll` of `org.mpris.MediaPlayer2.Player`, as mpv's MPRIS script answers. */
const playing = (title: string): DbusBody => ({
  body: [
    {
      CanGoNext: { signature: "b", value: true },
      CanGoPrevious: { signature: "b", value: false },
      Metadata: {
        signature: "a{sv}",
        value: {
          "mpris:artUrl": { signature: "s", value: "file:///music/cover.jpg" },
          "mpris:length": { signature: "x", value: 180_000_000 },
          "mpris:trackid": { signature: "o", value: "/io/mpv/track" },
          "xesam:album": { signature: "s", value: "Tones" },
          "xesam:artist": { signature: "as", value: ["Sine", "Wave"] },
          "xesam:title": { signature: "s", value: title },
        },
      },
      PlaybackStatus: { signature: "s", value: "Playing" },
      Position: { signature: "x", value: 5_000_000 },
      Rate: { signature: "d", value: 1 },
    },
  ],
  signature: "a{sv}",
});

const identity = (name: string): DbusBody => ({
  body: [{ Identity: { signature: "s", value: name } }],
  signature: "a{sv}",
});

const names = (...listed: string[]): DbusBody => ({
  body: [listed],
  signature: "as",
});

/** What the session bus answers a call with. */
type Answer = (
  call: DbusCall,
) => Result<DbusBody, SystemError> | Promise<Result<DbusBody, SystemError>>;

/** mpv playing `title`, and nothing else on the bus. */
const mpvPlays =
  (title: string): Answer =>
  (call) => {
    if (call.member === "ListNames") {
      return Ok(names(":1.4", "org.freedesktop.Notifications", MPV));
    }
    return Ok(
      call.body?.[0] === "org.mpris.MediaPlayer2"
        ? identity("mpv")
        : playing(title),
    );
  };

/**
 * The session bus as the library sees it: `answer` answers each call, and
 * the test sends signals to each match. The players' match fails with
 * `refused` when it is given.
 */
const fakeBus = (answer: { current: Answer }, refused?: SystemError) => {
  const calls: DbusCall[] = [];
  const matches: DbusMatch[] = [];
  const streams: ReadableStreamDefaultController<Listened<DbusSignal>>[] = [];
  const ended: PromiseWithResolvers<Result<"stopped", SystemError>>[] = [];
  const state = { stopped: 0 };
  const listening = (): Listening<Listened<DbusSignal>> => {
    const end = Promise.withResolvers<Result<"stopped", SystemError>>();
    ended.push(end);
    const items = new ReadableStream<Listened<DbusSignal>>({
      start: (controller) => {
        streams.push(controller);
      },
    });
    const index = streams.length - 1;
    return {
      ended: end.promise,
      items,
      stop: () => {
        state.stopped += 1;
        streams[index]?.close();
        end.resolve(Ok("stopped"));
      },
    };
  };
  return {
    calls,
    domicile: {
      dbus: {
        call: (call: DbusCall) => {
          calls.push(call);
          return Promise.resolve(answer.current(call));
        },
        match: (match: DbusMatch) => {
          matches.push(match);
          return Promise.resolve(
            refused !== undefined && match.path === "/org/mpris/MediaPlayer2"
              ? Err<Listening<Listened<DbusSignal>>, SystemError>(refused)
              : Ok<Listening<Listened<DbusSignal>>, SystemError>(listening()),
          );
        },
      },
    },
    /** Ends the match at `index` with `error`, as a gone compositor does. */
    end: (index: number, error: SystemError) => {
      streams[index]?.close();
      ended[index]?.resolve(Err(error));
    },
    matches,
    /** Says the compositor restarted under every match. */
    miss: () => {
      for (const stream of streams) {
        stream.enqueue(Listened.Missed());
      }
    },
    /** Sends a signal to the match at `index`: 0 for names, 1 for property changes, 2 for seeks. */
    send: (index: number, signal: DbusSignal) => {
      streams[index]?.enqueue(Listened.Heard(signal));
    },
    get stopped() {
      return state.stopped;
    },
  };
};

const nameOwnerChanged = (name: string): DbusSignal => ({
  body: [name, "", ":1.9"],
  interface: "org.freedesktop.DBus",
  member: "NameOwnerChanged",
  path: "/org/freedesktop/DBus",
  sender: "org.freedesktop.DBus",
  signature: "sss",
});

const seeked: DbusSignal = {
  body: [60_000_000],
  interface: "org.mpris.MediaPlayer2.Player",
  member: "Seeked",
  path: "/org/mpris/MediaPlayer2",
  sender: ":1.9",
  signature: "x",
};

/** The reports a watch makes, read one at a time. */
const reports = () => {
  const queue: Result<Player[], SystemError>[] = [];
  const waiting: ((report: Result<Player[], SystemError>) => void)[] = [];
  return {
    next: (): Promise<Result<Player[], SystemError>> => {
      const report = queue.shift();
      return report === undefined
        ? new Promise((resolve) => {
            waiting.push(resolve);
          })
        : Promise.resolve(report);
    },
    on: (report: Result<Player[], SystemError>) => {
      const resolve = waiting.shift();
      if (resolve === undefined) {
        queue.push(report);
      } else {
        resolve(report);
      }
    },
  };
};

/** Longer than a player is given to answer. */
const SILENT_MS = 60_000;

/** Lets every answered call reach the watch, under fake timers. */
const settle = async () => {
  for (let turn = 0; turn < 50; turn += 1) {
    await Promise.resolve();
  }
};

const titles = (report: Result<Player[], SystemError>) =>
  report.map((players) => players.map(({ title }) => title));

describe(watchPlayers, () => {
  it("listens, then reads every player on the bus", async () => {
    const bus = fakeBus({ current: mpvPlays("One") });
    const heard = reports();

    watchPlayers(bus.domicile, heard.on);
    const [players] = (await heard.next()).unwrapOr([]);

    expect(bus.matches).toEqual([
      {
        bus: Bus.Session,
        interface: "org.freedesktop.DBus",
        member: "NameOwnerChanged",
        path: "/org/freedesktop/DBus",
        sender: "org.freedesktop.DBus",
      },
      {
        bus: Bus.Session,
        interface: "org.freedesktop.DBus.Properties",
        member: "PropertiesChanged",
        path: "/org/mpris/MediaPlayer2",
      },
      {
        bus: Bus.Session,
        interface: "org.mpris.MediaPlayer2.Player",
        member: "Seeked",
        path: "/org/mpris/MediaPlayer2",
      },
    ]);
    expect(players).toEqual({
      album: "Tones",
      art: "file:///music/cover.jpg",
      artists: ["Sine", "Wave"],
      canGoNext: true,
      canGoPrevious: false,
      canPause: true,
      canPlay: true,
      canSeek: true,
      identity: "mpv",
      length: 180_000_000,
      name: MPV,
      position: 5_000_000,
      rate: 1,
      readAt: expect.any(Number),
      status: "Playing",
      title: "One",
      track: "/io/mpv/track",
    });
  });

  it("reads again when a player comes or goes, and not for other names", async () => {
    const answer = { current: mpvPlays("One") };
    const bus = fakeBus(answer);
    const heard = reports();
    watchPlayers(bus.domicile, heard.on);
    await heard.next();

    answer.current = mpvPlays("Two");
    bus.send(0, nameOwnerChanged("org.freedesktop.Notifications"));
    bus.send(0, nameOwnerChanged(SPOTIFY));

    expect(titles(await heard.next())).toEqual(Ok(["Two"]));
    expect(
      bus.calls.filter(({ member }) => member === "ListNames"),
    ).toHaveLength(2);
  });

  it("reads again on a player's signal and after a compositor restart", async () => {
    const answer = { current: mpvPlays("One") };
    const bus = fakeBus(answer);
    const heard = reports();
    watchPlayers(bus.domicile, heard.on);
    await heard.next();

    answer.current = mpvPlays("Two");
    bus.send(2, seeked);
    expect(titles(await heard.next())).toEqual(Ok(["Two"]));

    answer.current = mpvPlays("Three");
    bus.miss();
    expect(titles(await heard.next())).toEqual(Ok(["Three"]));
  });

  it("leaves out a player that quit before it was read", async () => {
    const bus = fakeBus({
      current: (call) => {
        if (call.member === "ListNames") {
          return Ok(names(MPV, SPOTIFY));
        }
        return call.destination === SPOTIFY
          ? Err(SERVICE_UNKNOWN)
          : mpvPlays("One")(call);
      },
    });
    const heard = reports();

    watchPlayers(bus.domicile, heard.on);

    expect(titles(await heard.next())).toEqual(Ok(["One"]));
  });

  it.each(["UnknownObject", "UnknownMethod", "UnknownInterface"])(
    "leaves out a name with no player at it yet, which answers %s",
    async (error) => {
      const bus = fakeBus({
        current: (call) => {
          if (call.member === "ListNames") {
            return Ok(names(MPV, SPOTIFY));
          } else {
            return call.destination === SPOTIFY
              ? Err({
                  kind: SystemErrorKind.Dbus,
                  message: `org.freedesktop.DBus.Error.${error}: No such object`,
                })
              : mpvPlays("One")(call);
          }
        },
      });
      const heard = reports();

      watchPlayers(bus.domicile, heard.on);

      expect(titles(await heard.next())).toEqual(Ok(["One"]));
    },
  );

  it("reports a failed read of a player that is still there", async () => {
    const bus = fakeBus({
      current: (call) =>
        call.member === "ListNames" ? Ok(names(MPV)) : Err(NO_REPLY),
    });
    const heard = reports();

    watchPlayers(bus.domicile, heard.on);

    expect(await heard.next()).toEqual(Err(NO_REPLY));
  });

  it.each<[string, Result<DbusBody, SystemError>]>([
    ["fails", Err(NO_REPLY)],
    ["answers no properties", Ok({ body: ["what?"], signature: "s" })],
    ["answers nothing", Ok({ body: [], signature: "" })],
  ])(
    "leaves out a player that %s while others can be read",
    async (_, broken) => {
      const bus = fakeBus({
        current: (call) => {
          if (call.member === "ListNames") {
            return Ok(names(MPV, SPOTIFY));
          } else {
            return call.destination === SPOTIFY
              ? broken
              : mpvPlays("One")(call);
          }
        },
      });
      const heard = reports();

      watchPlayers(bus.domicile, heard.on);

      expect(titles(await heard.next())).toEqual(Ok(["One"]));
    },
  );

  it("reports a player that answers no properties when it is the only one", async () => {
    const bus = fakeBus({
      current: (call) =>
        call.member === "ListNames"
          ? Ok(names(MPV))
          : Ok({ body: ["what?"], signature: "s" }),
    });
    const heard = reports();

    watchPlayers(bus.domicile, heard.on);

    expect((await heard.next()).isErr()).toBe(true);
  });

  describe("with a player that never answers", () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it("leaves it out, and keeps reading the others", async () => {
      jest.useFakeTimers();
      const title = { current: "One" };
      const bus = fakeBus({
        current: (call) => {
          if (call.member === "ListNames") {
            return Ok(names(MPV, SPOTIFY));
          }
          return call.destination === SPOTIFY
            ? new Promise(() => undefined)
            : mpvPlays(title.current)(call);
        },
      });
      const heard: Result<string[], SystemError>[] = [];
      watchPlayers(bus.domicile, (report) => heard.push(titles(report)));
      await settle();
      jest.advanceTimersByTime(SILENT_MS);
      await settle();

      title.current = "Two";
      bus.send(1, seeked);
      await settle();

      expect(heard).toEqual([Ok(["One"]), Ok(["Two"])]);
    });

    it("lists it once it answers", async () => {
      jest.useFakeTimers();
      const awake = Promise.withResolvers<void>();
      const bus = fakeBus({
        current: async (call) => {
          if (call.member === "ListNames") {
            return Ok(names(MPV, SPOTIFY));
          } else if (call.destination === SPOTIFY) {
            await awake.promise;
            return mpvPlays("Two")(call);
          } else {
            return mpvPlays("One")(call);
          }
        },
      });
      const heard: Result<string[], SystemError>[] = [];
      watchPlayers(bus.domicile, (report) => heard.push(titles(report)));
      await settle();
      jest.advanceTimersByTime(SILENT_MS);
      await settle();

      awake.resolve();
      await settle();

      expect(heard).toEqual([Ok(["One"]), Ok(["One", "Two"])]);
    });
  });

  it("reports a match that ends with an error", async () => {
    const bus = fakeBus({ current: mpvPlays("One") });
    const heard = reports();
    watchPlayers(bus.domicile, heard.on);
    await heard.next();

    bus.end(1, NO_REPLY);

    expect(await heard.next()).toEqual(Err(NO_REPLY));
  });

  it("stops every match when stopped before they start, and reports nothing", async () => {
    const bus = fakeBus({ current: mpvPlays("One") });
    const heard: Result<Player[], SystemError>[] = [];

    const stop = watchPlayers(bus.domicile, (report) => heard.push(report));
    stop();
    await Bun.sleep(0);

    expect(bus.stopped).toBe(3);
    expect(heard).toEqual([]);
    expect(bus.calls).toEqual([]);
  });

  it("reports a refused match, and stops the other", async () => {
    const bus = fakeBus({ current: mpvPlays("One") }, SERVICE_UNKNOWN);
    const heard = reports();

    watchPlayers(bus.domicile, heard.on);

    expect(await heard.next()).toEqual(Err(SERVICE_UNKNOWN));
    expect(bus.stopped).toBe(1);
  });

  it("stops every match when stopped", async () => {
    const bus = fakeBus({ current: mpvPlays("One") });
    const heard = reports();
    const stop = watchPlayers(bus.domicile, heard.on);
    await heard.next();

    stop();

    expect(bus.stopped).toBe(3);
  });
});

describe(readPlayers, () => {
  it("leaves out playerctld, which passes calls on to another player", async () => {
    const bus = fakeBus({
      current: (call) =>
        call.member === "ListNames"
          ? Ok(names(MPV, PLAYERCTLD))
          : mpvPlays("One")(call),
    });

    expect(titles(await readPlayers(bus.domicile))).toEqual(Ok(["One"]));
  });

  it("finds no players when only playerctld runs", async () => {
    const bus = fakeBus({
      current: (call) =>
        call.member === "ListNames"
          ? Ok(names(PLAYERCTLD))
          : Err(NO_ACTIVE_PLAYER),
    });

    expect(await readPlayers(bus.domicile)).toEqual(Ok([]));
  });
});

describe(readPlayer, () => {
  it("dates the reading from before the call", async () => {
    const bus = fakeBus({ current: mpvPlays("One") });
    const callsBefore: number[] = [];

    const read = await readPlayer(bus.domicile, MPV, () => {
      callsBefore.push(bus.calls.length);
      return 1234;
    });

    expect(read.map(({ readAt }) => readAt)).toEqual(Ok(1234));
    expect(callsBefore).toEqual([0]);
  });

  it("fails when the player's name cannot be read", async () => {
    const bus = fakeBus({
      current: (call) =>
        call.body?.[0] === "org.mpris.MediaPlayer2"
          ? Err(NO_REPLY)
          : mpvPlays("One")(call),
    });

    expect(await readPlayer(bus.domicile, MPV)).toEqual(Err(NO_REPLY));
  });

  it("counts a property of the wrong type as missing", async () => {
    const bus = fakeBus({
      current: (call) =>
        Ok(
          call.body?.[0] === "org.mpris.MediaPlayer2"
            ? { body: [{}], signature: "a{sv}" }
            : {
                body: [
                  {
                    CanPause: { signature: "b", value: false },
                    Metadata: {
                      signature: "a{sv}",
                      value: {
                        "xesam:artist": { signature: "s", value: "Sine" },
                        "xesam:title": { signature: "s", value: "One" },
                      },
                    },
                    PlaybackStatus: { signature: "s", value: "Buffering" },
                  },
                ],
                signature: "a{sv}",
              },
        ),
    });

    const read = (await readPlayer(bus.domicile, MPV)).match({
      Err: () => undefined,
      Ok: (player) => player,
    });

    expect(read).toMatchObject({
      artists: [],
      canPause: false,
      canPlay: true,
      identity: "mpv",
      length: undefined,
      status: "Stopped",
      title: "One",
    });
  });
});

describe(control, () => {
  it("asks the player itself", async () => {
    const bus = fakeBus({
      current: () => Ok({ body: [], signature: "" }),
    });

    expect(await control(bus.domicile, MPV, "Next")).toEqual(Ok("done"));
    expect(bus.calls).toEqual([
      {
        bus: Bus.Session,
        destination: MPV,
        interface: "org.mpris.MediaPlayer2.Player",
        member: "Next",
        path: "/org/mpris/MediaPlayer2",
      },
    ]);
  });
});

describe(positionAt, () => {
  const at = (status: Player["status"], rate = 1) =>
    ({
      length: 10_000_000,
      position: 4_000_000,
      rate,
      readAt: 1000,
      status,
    }) as Player;

  it("moves on while playing, at the player's rate", () => {
    expect(positionAt(at("Playing"), 3000)).toBe(6_000_000);
    expect(positionAt(at("Playing", 2), 3000)).toBe(8_000_000);
  });

  it("stays while paused, and stops at the track's end", () => {
    expect(positionAt(at("Paused"), 3000)).toBe(4_000_000);
    expect(positionAt(at("Playing"), 60_000)).toBe(10_000_000);
  });
});

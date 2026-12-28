import { describe, expect, it } from "bun:test";
import type { Result } from "@cprussin/option-result";
import { Ok } from "@cprussin/option-result";
import type { DbusCall, SystemError } from "@domicile-desktop/sdk/system";
import type { Player, Status } from "@domicile-desktop/system-media/media";
import { renderHook } from "@testing-library/react";

import { usePlayerKeys } from "./usePlayerKeys";

const player = (name: string, status: Status): Player => ({
  album: "",
  art: undefined,
  artists: [],
  canGoNext: true,
  canGoPrevious: true,
  canPause: true,
  canPlay: true,
  canSeek: true,
  identity: name,
  length: undefined,
  name,
  position: 0,
  rate: 1,
  readAt: 0,
  status,
  title: "",
  track: undefined,
});

/** The keys on a desk whose players are `players`, and what they ask of whom. */
const keysOn = (players: readonly Player[] | undefined) => {
  const asked: string[] = [];
  const listeners: (() => void)[] = [];
  const state: { now: Result<Player[], SystemError> | undefined } = {
    now: undefined,
  };
  const { result } = renderHook(() =>
    usePlayerKeys(
      {
        dbus: {
          call: ({ destination, member }: DbusCall) => {
            asked.push(`${destination} ${member}`);
            return Promise.resolve(Ok({ body: [], signature: "" }));
          },
        },
      },
      {
        current: () => state.now,
        subscribe: (changed) => {
          listeners.push(changed);
          return () => undefined;
        },
      },
    ),
  );
  if (players !== undefined) {
    state.now = Ok([...players]);
    for (const changed of listeners) {
      changed();
    }
  }
  return { asked, keys: result.current };
};

describe("usePlayerKeys", () => {
  it("asks the player that is playing", () => {
    const { asked, keys } = keysOn([
      player("mpv", "Paused"),
      player("spotify", "Playing"),
    ]);

    keys.playPause();
    keys.next();
    keys.previous();
    keys.stop();

    expect(asked).toEqual([
      "spotify PlayPause",
      "spotify Next",
      "spotify Previous",
      "spotify PlayPause",
    ]);
  });

  it("starts nothing on Stop", () => {
    const { asked, keys } = keysOn([player("mpv", "Paused")]);

    keys.stop();

    expect(asked).toEqual([]);
  });

  it("does nothing with no player, or before the first reading", () => {
    const none = keysOn([]);
    const unread = keysOn(undefined);

    none.keys.playPause();
    unread.keys.playPause();

    expect([...none.asked, ...unread.asked]).toEqual([]);
  });
});

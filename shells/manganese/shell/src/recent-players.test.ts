import { describe, expect, it } from "bun:test";
import type { Status } from "@domicile-desktop/system-media/media";

import { chosenPlayer, recentPlayers } from "./recent-players";

const player = (name: string, status: Status) => ({ name, status });

/** What the keys act on after each of `readings`, in turn. */
const chosenAfter = (
  ...readings: readonly (readonly ReturnType<typeof player>[])[]
) =>
  chosenPlayer(
    readings.reduce<readonly ReturnType<typeof player>[]>(recentPlayers, []),
  )?.name;

describe("chosenPlayer", () => {
  it("is the one playing", () => {
    expect(
      chosenAfter([player("mpv", "Paused"), player("spotify", "Playing")]),
    ).toBe("spotify");
  });

  it("is the last that played once none plays", () => {
    expect(
      chosenAfter(
        [player("mpv", "Paused"), player("spotify", "Paused")],
        [player("mpv", "Paused"), player("spotify", "Playing")],
        [player("mpv", "Paused"), player("spotify", "Paused")],
      ),
    ).toBe("spotify");
  });

  it("is the one that started last of two playing", () => {
    expect(
      chosenAfter(
        [player("mpv", "Playing"), player("spotify", "Paused")],
        [player("mpv", "Playing"), player("spotify", "Playing")],
      ),
    ).toBe("spotify");
  });

  it("is one still playing over one that played since and paused", () => {
    expect(
      chosenAfter(
        [player("mpv", "Playing"), player("spotify", "Paused")],
        [player("mpv", "Playing"), player("spotify", "Playing")],
        [player("mpv", "Playing"), player("spotify", "Paused")],
      ),
    ).toBe("mpv");
  });

  it("is the one that played before when the last quits", () => {
    expect(
      chosenAfter(
        [player("chromium", "Paused"), player("mpv", "Playing")],
        [
          player("chromium", "Paused"),
          player("mpv", "Paused"),
          player("spotify", "Playing"),
        ],
        [player("chromium", "Paused"), player("mpv", "Paused")],
      ),
    ).toBe("mpv");
  });

  it("is one that never played when none has", () => {
    expect(chosenAfter([player("mpv", "Stopped")])).toBe("mpv");
  });

  it("is none with no player", () => {
    expect(chosenAfter([player("mpv", "Playing")], [])).toBeUndefined();
  });
});

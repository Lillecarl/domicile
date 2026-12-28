import { describe, expect, it } from "bun:test";
import { act, renderHook } from "@testing-library/react";

import type { Request } from "./audio.fixture";
import { device, heldSound, laptop } from "./audio.fixture";
import { useVolumeWheel } from "./useVolumeWheel";

/** The wheel over a default output at 50%, and a clock to move by hand. */
const wheel = () => {
  const sound = heldSound();
  const clock = { now: 0 };
  sound.audio.subscribe(() => undefined);
  sound.report(laptop);
  const { result } = renderHook(() =>
    useVolumeWheel(sound.audio, sound.server, () => clock.now),
  );
  return {
    clock,
    notch: (deltaY: number) => {
      act(() => {
        result.current(deltaY);
      });
    },
    sound,
  };
};

const at = (volume: number) => ({
  ...laptop,
  outputs: [device({ default: true, volume })],
});

const asked = (...volumes: readonly number[]): Request[] =>
  volumes.map((volume) => ["setVolume", "output:speakers", volume]);

describe("useVolumeWheel", () => {
  // The server reports a change tens of milliseconds after it is asked for.
  it("steps once a notch, however late the server reports", () => {
    const { clock, notch, sound } = wheel();
    notch(-100);
    clock.now += 60;
    notch(-100);
    sound.report(at(0.55));
    clock.now += 60;
    notch(-100);

    expect(sound.asked).toEqual(asked(0.55, 0.6, 0.65));
  });

  it("starts from the server's volume once the wheel rests", () => {
    const { clock, notch, sound } = wheel();
    notch(-100);
    sound.report(at(0.2));
    clock.now += 1000;
    notch(100);

    expect(sound.asked).toEqual(asked(0.55, 0.15));
  });

  it("starts from another output's own volume as it becomes the default", () => {
    const { notch, sound } = wheel();
    notch(-100);
    sound.report({
      ...laptop,
      outputs: [device({ default: true, id: "output:hdmi", volume: 1 })],
    });
    notch(100);

    expect(sound.asked).toEqual([
      ...asked(0.55),
      ["setVolume", "output:hdmi", 0.95],
    ]);
  });
});

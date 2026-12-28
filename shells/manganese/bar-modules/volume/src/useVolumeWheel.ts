import { useWheelSteps } from "@domicile-desktop/manganese-bar/use-wheel-steps";
import type { SharedWatch } from "@domicile-desktop/sdk-react/shared-watch";
import type { Audio } from "@domicile-desktop/system-audio/audio";
import type { SoundControls } from "@domicile-desktop/system-audio/react";
import { useRef } from "react";
import { ask } from "./ask";
import { stepped } from "./stepped";

/** How long, in milliseconds, after a step the wheel counts as turning. */
const TURNING_MS = 500;

/** The step last taken: when, and the volume asked of which output. */
type Step = { at: number; output: string; volume: number };

/**
 * Turns the default output's volume with the wheel; pass it each `deltaY`.
 *
 * While the wheel turns, a step starts from the volume the last one asked for:
 * the server reports it too late for quick notches.
 */
export const useVolumeWheel = (
  audio: SharedWatch<Audio>,
  server: SoundControls,
  now: () => number = uptime,
) => {
  const last = useRef<Step | undefined>(undefined);
  return useWheelSteps((direction) => {
    const output = audio.current()?.outputs.find((device) => device.default);
    if (output !== undefined) {
      const at = now();
      const step = last.current;
      const from =
        step?.output === output.id && at - step.at < TURNING_MS
          ? step.volume
          : output.volume;
      const volume = stepped(from, direction);
      last.current = { at, output: output.id, volume };
      ask(server.setVolume(output.id, volume));
    }
  });
};

const uptime = () => performance.now();

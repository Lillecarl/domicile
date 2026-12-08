import type { Microphone } from "@domicile-desktop/manganese-portal-dialog/portal-dialog-props";
import type { Audio } from "@domicile-desktop/system-audio/audio";
import { MeterKind } from "@domicile-desktop/system-audio/audio";

/**
 * The microphones the screen recording offers: each input, by the node its
 * level meter records from, leaving out outputs' monitors and inputs a filter
 * records from, as the sound panel does. None before the sound server says.
 */
export const recordingMicrophones = (
  audio: Audio | undefined,
): readonly Microphone[] =>
  audio === undefined
    ? []
    : audio.inputs
        .filter((input) => !input.monitor && !input.filtered)
        .map((input) => {
          const meter = audio.meters.get(input.id);
          if (meter?.kind === MeterKind.Source) {
            return {
              default: input.default,
              description: input.description,
              node: meter.name,
            };
          } else {
            throw new Error(`input ${input.id} has no source to meter`);
          }
        });

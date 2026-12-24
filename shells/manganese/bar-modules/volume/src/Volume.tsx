import type { Result } from "@cprussin/option-result";
import { useWheelSteps } from "@domicile-desktop/manganese-bar/use-wheel-steps";
import type { SystemError } from "@domicile-desktop/sdk/system";
import { AnimatedSpeakerIcon } from "@domicile-desktop/sdk-component-library/AnimatedSpeakerIcon";
import { Drilldown } from "@domicile-desktop/sdk-component-library/Drilldown";
import { Panel } from "@domicile-desktop/sdk-component-library/Panel";
import { Popover } from "@domicile-desktop/sdk-component-library/Popover";
import { Tooltip } from "@domicile-desktop/sdk-component-library/Tooltip";
import type { SharedWatch } from "@domicile-desktop/sdk-react/shared-watch";
import { useSharedWatch } from "@domicile-desktop/sdk-react/use-shared-watch";
import { isAbsent } from "@domicile-desktop/sdk-react/watch-presence";
import type { Audio } from "@domicile-desktop/system-audio/audio";
import type { SoundControls } from "@domicile-desktop/system-audio/react";
import { css, cva } from "../styled-system/css";
import { barButton } from "../styled-system/patterns";
import { ask } from "./ask";
import { Level } from "./Level";
import { Mixer } from "./Mixer";
import { primary } from "./primary";
import { Speaker, speakerLabel } from "./Speaker";
import { stepped } from "./stepped";

type Props = {
  /** The sound server's state. */
  audio: SharedWatch<Audio>;
  /** Whether the machine has a sound card, from `/sys`. */
  hardware: SharedWatch<Result<boolean, SystemError>>;
  /** Whether the desktop is locked; see below. */
  locked?: boolean | undefined;
  /** The target of volume changes. */
  server: SoundControls;
};

/**
 * Top bar volume item: a speaker icon that opens the {@link Mixer}. The wheel
 * over the icon changes the default output's volume; a middle click mutes or
 * unmutes it.
 *
 * Dims while the default output is muted. Until a sound server reports, it is
 * a dimmed icon alone on a machine with a sound card, and nothing on one
 * without. The mixer meters only while open, because metering a microphone
 * records it.
 *
 * On a locked desktop the panel holds only the default output's volume and
 * mute, the requests a locked desktop allows.
 */
export const Volume = ({
  audio: watch,
  hardware,
  locked = false,
  server,
}: Props) => {
  const audio = useSharedWatch(watch);
  const present = useSharedWatch(hardware);
  const output = audio?.outputs.find((device) => device.default);
  const turn = useWheelSteps((direction) => {
    if (output !== undefined) {
      ask(server.setVolume(output.id, stepped(output, direction)));
    }
  });

  if (audio === undefined) {
    return isAbsent(present) ? undefined : (
      <Tooltip
        content="Sound unavailable"
        tone="overPhoto"
        trigger={
          <span
            aria-label="Sound unavailable"
            className={unavailableStyles}
            role="img"
          >
            <AnimatedSpeakerIcon muted size={15} volume={0} weight="bold" />
          </span>
        }
      />
    );
  } else {
    return (
      <Popover
        align="center"
        side="bottom"
        tone="overPhoto"
        trigger={
          <button
            aria-label={speakerLabel(output)}
            className={triggerStyles({ muted: output?.muted === true })}
            onAuxClick={(event) => {
              if (event.button === 1 && output !== undefined) {
                ask(server.setMuted(output.id, !output.muted));
              }
            }}
            onWheel={({ deltaY }) => {
              turn(deltaY);
            }}
            type="button"
          >
            <Speaker output={output} />
          </button>
        }
        wide={!locked}
      >
        {locked ? (
          <OutputLevel audio={audio} server={server} />
        ) : (
          <span className={mixerStyles}>
            <Drilldown>
              <Panel title="Sound">
                <Mixer audio={audio} server={server} />
              </Panel>
            </Drilldown>
          </span>
        )}
      </Popover>
    );
  }
};

/** The default output's volume and mute, unmetered. */
const OutputLevel = ({
  audio,
  server,
}: {
  audio: Audio;
  server: SoundControls;
}) => {
  const output = primary(audio.outputs);
  return output === undefined ? undefined : (
    <span className={outputLevelStyles}>
      <Level
        direction="output"
        label="Volume"
        level={output.volume}
        muted={output.muted}
        onLevel={(level) => {
          ask(server.setVolume(output.id, level));
        }}
        onMuted={(muted) => {
          ask(server.setMuted(output.id, muted));
        }}
      />
    </span>
  );
};

const triggerStyles = cva({
  base: barButton.raw(),
  variants: {
    muted: {
      false: {},
      // Dims the icon alone, so the hover background stays as strong.
      true: { "& > svg": { opacity: "inactive" } },
    },
  },
});

// The button's box, so the bar's spacing stays the same.
const unavailableStyles = css({
  alignItems: "center",
  blockSize: 7,
  display: "inline-flex",
  flexShrink: 0,
  inlineSize: 7,
  justifyContent: "center",
  opacity: "inactive",
});

// As wide as the brightness item's slider.
// A popover's usual width, which the mixer's pages keep too.
const mixerStyles = css({
  display: "block",
  inlineSize: 88,
  maxInlineSize: "100%",
});

const outputLevelStyles = css({
  display: "block",
  inlineSize: 60,
});

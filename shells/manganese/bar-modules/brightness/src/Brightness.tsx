import type { Result } from "@cprussin/option-result";
import { useWheelSteps } from "@domicile-desktop/manganese-bar/use-wheel-steps";
import type { SystemError } from "@domicile-desktop/sdk/system";
import { Popover } from "@domicile-desktop/sdk-component-library/Popover";
import { Switch } from "@domicile-desktop/sdk-component-library/Switch";
import { Tooltip } from "@domicile-desktop/sdk-component-library/Tooltip";
import type { SharedWatch } from "@domicile-desktop/sdk-react/shared-watch";
import { useSharedWatch } from "@domicile-desktop/sdk-react/use-shared-watch";
import { isAbsent } from "@domicile-desktop/sdk-react/watch-presence";
import type { SharedBacklight } from "@domicile-desktop/system-backlight/shared-backlight";
import { LightbulbIcon } from "@phosphor-icons/react/dist/ssr/Lightbulb";
import { LightbulbFilamentIcon } from "@phosphor-icons/react/dist/ssr/LightbulbFilament";
import { SunHorizonIcon } from "@phosphor-icons/react/dist/ssr/SunHorizon";
import { css } from "../styled-system/css";
import { barButton } from "../styled-system/patterns";
import { BrightnessSlider } from "./BrightnessSlider";
import type { NightLight } from "./night-light";
import { useBrightness } from "./useBrightness";

/** How far one wheel step over the icon moves the brightness. */
const WHEEL_STEP = 0.05;

type Props = {
  /** The desk's backlight. */
  backlight: SharedBacklight;
  /** Whether the machine has a backlight, from `/sys`. */
  hardware: SharedWatch<Result<boolean, SystemError>>;
  /** The desk's night light. */
  nightLight: NightLight;
};

/**
 * The brightness control on the bar: a light bulb icon that reflects the level,
 * opens a slider and the night light switch, and responds to the wheel. See
 * {@link useBrightness}.
 *
 * Until there is a level, a dimmed bulb alone on a machine with a backlight.
 * On one without, such as a desktop with external monitors, a sunset that opens
 * the night light switch alone.
 */
export const Brightness = ({ backlight, hardware, nightLight }: Props) => {
  const control = useBrightness(backlight);
  const present = useSharedWatch(hardware);
  const nightLightOn = useSharedWatch(nightLight.on) ?? false;
  const turn = useWheelSteps((direction) => {
    if (control !== undefined) {
      control.ask(stepped(control.shown, direction));
    }
  });

  if (control === undefined) {
    return isAbsent(present) ? (
      <Popover
        align="center"
        label="Night light"
        side="bottom"
        tone="overPhoto"
        trigger={
          <button
            aria-label={`Night light ${nightLightOn ? "on" : "off"}`}
            className={triggerStyles}
            type="button"
          >
            <SunHorizonIcon size={15} weight={nightLightOn ? "fill" : "bold"} />
          </button>
        }
      >
        <span className={panelStyles}>
          <NightLightSwitch nightLight={nightLight} on={nightLightOn} />
        </span>
      </Popover>
    ) : (
      <Tooltip
        content="Brightness unavailable"
        tone="overPhoto"
        trigger={
          <span
            aria-label="Brightness unavailable"
            className={unavailableStyles}
            role="img"
          >
            <LightbulbIcon size={15} weight="bold" />
          </span>
        }
      />
    );
  } else {
    const percent = Math.round(control.shown * 100);
    return (
      <Popover
        align="center"
        label="Brightness"
        side="bottom"
        tone="overPhoto"
        trigger={
          <button
            aria-label={`Brightness ${percent}%`}
            className={triggerStyles}
            data-intensity={intensityOf(control.shown)}
            onWheel={({ deltaY }) => {
              turn(deltaY);
            }}
            type="button"
          >
            <Bulb level={control.shown} />
          </button>
        }
      >
        <span className={panelStyles}>
          <BrightnessSlider control={control} />
          <NightLightSwitch nightLight={nightLight} on={nightLightOn} />
        </span>
      </Popover>
    );
  }
};

const NightLightSwitch = ({
  nightLight,
  on,
}: {
  nightLight: NightLight;
  on: boolean;
}) => (
  <Switch
    checked={on}
    label="Night light"
    onCheckedChange={nightLight.toggle}
  />
);

// Not the library's `Button`: its ghost variant uses `muted` text, which is
// unreadable over the wallpaper.
const triggerStyles = barButton();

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

const panelStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: 3,
  inlineSize: 60,
});

/** The bulb icon's three brightness steps. */
type Intensity = "dim" | "half" | "full";

const intensityOf = (level: number): Intensity => {
  if (level < 1 / 3) {
    return "dim";
  } else if (level < 2 / 3) {
    return "half";
  } else {
    return "full";
  }
};

/** A bulb whose style follows the level: empty, lit filament, then filled. */
const Bulb = ({ level }: { level: number }) => {
  switch (intensityOf(level)) {
    case "dim":
      return <LightbulbIcon size={15} weight="bold" />;
    case "half":
      return <LightbulbFilamentIcon size={15} weight="bold" />;
    case "full":
      return <LightbulbIcon size={15} weight="fill" />;
  }
};

/** One wheel step from `level`, rounded to a percent and clamped to 0–1. */
const stepped = (level: number, direction: -1 | 1) =>
  Math.min(
    1,
    Math.max(0, Math.round((level + direction * WHEEL_STEP) * 100) / 100),
  );

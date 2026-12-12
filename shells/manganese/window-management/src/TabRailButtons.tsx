// The controls manganese puts on a tab rail. See `title-controls.tsx`.

import { AnimatedFloatIcon } from "@domicile-desktop/sdk-component-library/AnimatedFloatIcon";
import { AnimatedMaximizeIcon } from "@domicile-desktop/sdk-component-library/AnimatedMaximizeIcon";
import { AnimatedPlusIcon } from "@domicile-desktop/sdk-component-library/AnimatedPlusIcon";
import { Button } from "@domicile-desktop/sdk-component-library/Button";

import { useTabRail } from "./tab-rail-context";

type NewTabProps = {
  /** Its tooltip and accessible name. Defaults to "New tab". */
  label?: string | undefined;
  /**
   * A `domicile` command to run, such as `["open", "file:///start.html"]` or
   * `["exec", "foot"]`. Opens the launcher when left out.
   */
  run?: readonly string[] | undefined;
};

/** Opens a tab in the rail's group: the launcher, or what `run` opens. */
export const NewTabButton = ({ label = "New tab", run }: NewTabProps) => {
  const rail = useTabRail();
  return (
    <Button
      label={label}
      onClick={() => {
        if (run === undefined) {
          rail.newTab();
        } else {
          rail.run(run);
        }
      }}
      size="xs"
      variant="ghost"
    >
      <AnimatedPlusIcon size={12} />
    </Button>
  );
};

/** Floats the rail's whole group, or tiles it. */
export const FloatGroupButton = () => {
  const { floating, toggleFloating } = useTabRail();
  return (
    <Button
      label={floating ? "Tile group" : "Float group"}
      onClick={toggleFloating}
      size="xs"
      variant="ghost"
    >
      <AnimatedFloatIcon floating={floating} size={12} />
    </Button>
  );
};

/** Fills the screen with the rail's whole group, or gives it back. */
export const MaximizeGroupButton = () => {
  const { fullscreen, toggleFullscreen } = useTabRail();
  return (
    <Button
      label={fullscreen ? "Restore group" : "Maximize group"}
      onClick={toggleFullscreen}
      size="xs"
      variant="ghost"
    >
      <AnimatedMaximizeIcon maximized={fullscreen} size={12} />
    </Button>
  );
};

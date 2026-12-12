// The controls manganese puts at a tab's end. See `title-controls.tsx`.

import { AnimatedCloseIcon } from "@domicile-desktop/sdk-component-library/AnimatedCloseIcon";
import { AnimatedFloatIcon } from "@domicile-desktop/sdk-component-library/AnimatedFloatIcon";
import { AnimatedMaximizeIcon } from "@domicile-desktop/sdk-component-library/AnimatedMaximizeIcon";
import { Button } from "@domicile-desktop/sdk-component-library/Button";

import { useTab } from "./tab-context";

/** Floats the tab's window, or tiles it. */
export const FloatTabButton = () => {
  const { floating, toggleFloating } = useTab();
  return (
    <Button
      label={floating ? "Tile" : "Float"}
      onClick={toggleFloating}
      size="sm"
      variant="ghost"
    >
      <AnimatedFloatIcon floating={floating} size={14} />
    </Button>
  );
};

/** Fills the screen with the tab's window, or gives it back. */
export const MaximizeTabButton = () => {
  const { fullscreen, toggleFullscreen } = useTab();
  return (
    <Button
      label={fullscreen ? "Restore" : "Maximize"}
      onClick={toggleFullscreen}
      size="sm"
      variant="ghost"
    >
      <AnimatedMaximizeIcon maximized={fullscreen} size={14} />
    </Button>
  );
};

/** Closes the tab's window. */
export const CloseTabButton = () => {
  const { close } = useTab();
  return (
    <Button label="Close" onClick={close} size="sm" variant="ghost">
      <AnimatedCloseIcon size={14} />
    </Button>
  );
};

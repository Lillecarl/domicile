import type { Keymaps } from "@domicile-desktop/sdk/keymap-choice";
import { AnimatedKeyboardIcon } from "@domicile-desktop/sdk-component-library/AnimatedKeyboardIcon";
import {
  ChoiceList,
  RadioRow,
} from "@domicile-desktop/sdk-component-library/ChoiceRow";
import { Popover } from "@domicile-desktop/sdk-component-library/Popover";
import type { SharedWatch } from "@domicile-desktop/sdk-react/shared-watch";
import { useSharedWatch } from "@domicile-desktop/sdk-react/use-shared-watch";
import { KeyboardIcon } from "@phosphor-icons/react/dist/ssr/Keyboard";
import { useState } from "react";

import { barButton } from "../styled-system/patterns";

type Props = {
  /** The config's keymaps and the active one. */
  keymaps: SharedWatch<Keymaps>;
  /** Switches the desktop to the keymap named. */
  onSelect: (name: string) => void;
  /** Whether to show nothing while the first keymap, the default, is active. */
  hideDefault: boolean;
};

/**
 * The keymap the desktop types on, by name. A click lists every keymap to
 * switch to. Shows nothing for a keyboard with one keymap.
 */
export const Keymap = ({ hideDefault, keymaps, onSelect }: Props) => {
  const listed = useSharedWatch(keymaps);
  const [open, setOpen] = useState(false);
  if (listed === undefined || !shows(listed, hideDefault)) {
    // Hidden with its list open, it would come back open.
    if (open) {
      setOpen(false);
    }
    return undefined;
  } else {
    const label = `Keymap: ${listed.active}`;
    return (
      <Popover
        align="center"
        label="Keymap"
        onOpenChange={setOpen}
        open={open}
        side="bottom"
        tone="overPhoto"
        tooltip={label}
        trigger={
          <button aria-label={label} className={triggerStyles} type="button">
            <AnimatedKeyboardIcon cue={listed.active} size={15} />
            {listed.active}
          </button>
        }
      >
        <ChoiceList<string>
          aria-label="Keymap"
          onValueChange={(name) => {
            onSelect(name);
            setOpen(false);
          }}
          value={listed.active}
        >
          {listed.keymaps.map(({ description, name }) => (
            <RadioRow
              detail={description}
              icon={<KeyboardIcon weight="duotone" />}
              key={name}
              name={name}
              value={name}
            />
          ))}
        </ChoiceList>
      </Popover>
    );
  }
};

/** Whether `listed` is worth showing. */
const shows = (listed: Keymaps, hideDefault: boolean): boolean =>
  listed.keymaps.length > 1 &&
  !(hideDefault && listed.active === listed.keymaps[0]?.name);

// Not the library's `Button`: its ghost variant uses `muted` text, which is
// unreadable over the wallpaper.
// Capitals, like the mode item, since the bar's text is always white.
const triggerStyles = barButton({
  fontSize: "ui",
  fontWeight: "semibold",
  gap: 1,
  inlineSize: "auto",
  minInlineSize: 7,
  paddingInline: 1.5,
  textTransform: "uppercase",
});

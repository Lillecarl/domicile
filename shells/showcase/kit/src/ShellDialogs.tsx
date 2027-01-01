// The dialogs applications ask for through xdg-desktop-portal, from the
// library, in the shell's colors: see `themeDialogs`.

import { PortalDialogs } from "@domicile-desktop/manganese-portal-dialogs";
import { useDomicile } from "@domicile-desktop/sdk-react/domicile-provider";

import { DialogScreens } from "./DialogScreens";
import { useDesk } from "./desk";

type Props = {
  /** The screen the user is on. */
  screen: string | undefined;
  /** The shell's chords, a constant. See `ownedChords`. */
  chords: readonly string[];
};

export const ShellDialogs = ({ chords, screen }: Props) => {
  const domicile = useDomicile();
  const { borrowKeyboard } = useDesk();
  return (
    <DialogScreens>
      <PortalDialogs
        domicile={domicile}
        holdKeyboard={borrowKeyboard}
        screen={screen}
        shellChords={chords}
      />
    </DialogScreens>
  );
};

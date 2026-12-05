// Manganese's chrome on the desktop from `useDomicile`, with the desktop's
// theme and look. `runManganese` mounts it.

import type { BarLayout } from "@domicile-desktop/manganese-bar/bar-layout";
import type { ApplicationsConfig } from "@domicile-desktop/manganese-launcher/applications-config";
import type { Inbox } from "@domicile-desktop/manganese-notifications/inbox";
import type { Wallpapers } from "@domicile-desktop/manganese-wallpaper/wallpapers";
import type { FloatingRules } from "@domicile-desktop/manganese-window-management/floating/floating-rules";
import type { ShellKeybindings } from "@domicile-desktop/sdk/own-keybindings";
import { applyAppearance } from "@domicile-desktop/sdk-component-library/appearance";
import { useAppearance } from "@domicile-desktop/sdk-react/appearance";
import { useDomicile } from "@domicile-desktop/sdk-react/domicile-provider";
import { useLayoutEffect, useMemo } from "react";

import { Shell } from "./Shell";
import { hostTheme } from "./theme/host-theme";

type Props = {
  readonly applications: ApplicationsConfig;
  readonly bar?: BarLayout | undefined;
  readonly floating: FloatingRules;
  readonly inboxes?: readonly Inbox[] | undefined;
  readonly keybindings?: ShellKeybindings | undefined;
  readonly wallpapers?: Wallpapers | undefined;
};

/** Manganese, from `runManganese`'s parsed options. */
export const Manganese = ({
  applications,
  bar,
  floating,
  inboxes,
  keybindings,
  wallpapers,
}: Props) => {
  const domicile = useDomicile();
  // Once per desktop: the theme provider re-registers when the source changes.
  const theme = useMemo(() => hostTheme(domicile), [domicile]);
  // The config's accent, contrast and motion, which the settings portal also
  // serves windows. Applied before the first paint.
  const appearance = useAppearance();
  useLayoutEffect(() => {
    applyAppearance(appearance);
  }, [appearance]);
  return (
    <Shell
      applications={applications}
      bar={bar}
      floating={floating}
      inboxes={inboxes}
      keybindings={keybindings}
      theme={theme}
      wallpapers={wallpapers}
    />
  );
};

import type { BarLayout } from "@domicile-desktop/manganese-bar/bar-layout";
import type { ApplicationsConfig } from "@domicile-desktop/manganese-launcher/applications-config";
import type { Inbox } from "@domicile-desktop/manganese-notifications/inbox";
import { DEFAULT_WALLPAPERS } from "@domicile-desktop/manganese-wallpaper/photos";
import type { Wallpapers } from "@domicile-desktop/manganese-wallpaper/wallpapers";
import type { FloatingRules } from "@domicile-desktop/manganese-window-management/floating/floating-rules";
import { DEFAULT_KEYBINDINGS } from "@domicile-desktop/manganese-window-management/keyboard/commands";
import { hostDisplays } from "@domicile-desktop/manganese-window-management/screens/host-displays";
import type {
  TabControls,
  TabRailControls,
} from "@domicile-desktop/manganese-window-management/title-controls";
import {
  TitleControlsContext,
  titleControlsOf,
} from "@domicile-desktop/manganese-window-management/title-controls";
import type { ShellKeybindings } from "@domicile-desktop/sdk/own-keybindings";
import { DisplayProvider } from "@domicile-desktop/sdk-component-library/DisplayProvider";
import { Provider } from "@domicile-desktop/sdk-component-library/Provider";
import type { ThemeSource } from "@domicile-desktop/sdk-component-library/theme-source";
import { useDomicile } from "@domicile-desktop/sdk-react/domicile-provider";
import { useMemo } from "react";
import { Desktop } from "./Desktop";
import { DEFAULT_BAR } from "./default-bars";
import type { ManganeseTheme } from "./theme/shell-theme";

type Props = {
  /**
   * What the launcher offers beside files. Must be stable: a new one reads
   * the installed applications again.
   */
  applications: ApplicationsConfig;
  /** The layout of every monitor's bar. Defaults to manganese's. */
  bar?: BarLayout | undefined;
  /** Which client windows open floating, besides dialogs. Defaults to none. */
  floating?: FloatingRules | undefined;
  /** The inboxes listed in the notification drawer. Defaults to none. */
  inboxes?: readonly Inbox[] | undefined;
  /** The keys this desktop binds, under the config's. Defaults to sway's. */
  keybindings?: ShellKeybindings | undefined;
  /** The controls at a tab's end. Each list defaults to manganese's. */
  tab?: Partial<TabControls> | undefined;
  /** The controls on a tab rail. Each list defaults to manganese's. */
  tabRail?: Partial<TabRailControls> | undefined;
  /**
   * The source of the theme, and where the bar's toggle sends changes.
   *
   * Must be stable: the provider re-registers when its identity changes.
   */
  theme: ThemeSource;
  /** Token overrides, under the config's. Defaults to none. */
  themeOverrides?: ManganeseTheme | undefined;
  /** Each theme's wallpaper photographs. Defaults to manganese's. */
  wallpapers?: Wallpapers | undefined;
};

/**
 * The reference shell chrome, on the desktop from `useDomicile`.
 *
 * Holds the single {@link DisplayProvider} every `<Screen>` reads from.
 */
export const Shell = ({
  applications,
  bar = DEFAULT_BAR,
  floating = NO_FLOATING_RULES,
  inboxes = NO_INBOXES,
  keybindings = DEFAULT_SHELL_KEYBINDINGS,
  tab,
  tabRail,
  theme,
  themeOverrides = NO_THEME_OVERRIDES,
  wallpapers = DEFAULT_WALLPAPERS,
}: Props) => {
  const domicile = useDomicile();
  // Once per desktop: the provider re-registers when the source changes.
  const displays = useMemo(() => hostDisplays(domicile), [domicile]);
  // Once per change: every tab and strip draws again when it changes.
  const controls = useMemo(() => titleControlsOf(tab, tabRail), [tab, tabRail]);
  return (
    <Provider theme={theme}>
      <DisplayProvider source={displays}>
        <TitleControlsContext value={controls}>
          <Desktop
            applications={applications}
            bar={bar}
            floating={floating}
            inboxes={inboxes}
            keybindings={keybindings}
            themeOverrides={themeOverrides}
            wallpapers={wallpapers}
          />
        </TitleControlsContext>
      </DisplayProvider>
    </Provider>
  );
};

/** No floating rules, defined once so the reference is stable. */
const NO_FLOATING_RULES: FloatingRules = [];

/** No token overrides, defined once so the reference is stable. */
const NO_THEME_OVERRIDES: ManganeseTheme = {};

/** No inboxes, defined once so the reference is stable. */
const NO_INBOXES: readonly Inbox[] = [];

/** Manganese's default keybindings, defined once so the reference is stable. */
const DEFAULT_SHELL_KEYBINDINGS: ShellKeybindings = {
  keybindings: DEFAULT_KEYBINDINGS,
};

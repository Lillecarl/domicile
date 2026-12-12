// Manganese's entry point. `runManganese` builds a `Shell` that mounts the
// React chrome with `@domicile-desktop/sdk-react`; `Shell` is the default build. Bar items, commands and the rest live in the `manganese-*` packages.
// Importing this module only installs its stylesheet.

import type { BarLayout } from "@domicile-desktop/manganese-bar/bar-layout";
import type { ApplicationsOptions } from "@domicile-desktop/manganese-launcher/applications-config";
import { applicationsConfigSchema } from "@domicile-desktop/manganese-launcher/applications-config";
import type { Inbox } from "@domicile-desktop/manganese-notifications/inbox";
import type { WallpapersOptions } from "@domicile-desktop/manganese-wallpaper/wallpapers";
import { wallpapersSchema } from "@domicile-desktop/manganese-wallpaper/wallpapers";
import type { FloatingOptions } from "@domicile-desktop/manganese-window-management/floating/floating-rules";
import { floatingRulesSchema } from "@domicile-desktop/manganese-window-management/floating/floating-rules";
import type {
  TabControls,
  TabRailControls,
} from "@domicile-desktop/manganese-window-management/title-controls";
import type { ShellKeybindings } from "@domicile-desktop/sdk/own-keybindings";
import type { Shell as ShellModule } from "@domicile-desktop/sdk/shell";
import { SystemErrorKind } from "@domicile-desktop/sdk/system";
import {
  applyTheme,
  DEFAULT_THEME,
} from "@domicile-desktop/sdk-component-library/theme-core";
import { mount } from "@domicile-desktop/sdk-react/mount";
import { lockScreenReadouts as audio } from "@domicile-desktop/system-audio/lock-screen";
import { lockScreenReadouts as backlight } from "@domicile-desktop/system-backlight/lock-screen";
import { lockScreenReadouts as battery } from "@domicile-desktop/system-battery/lock-screen";
import { lockScreenReadouts as bluetooth } from "@domicile-desktop/system-bluetooth/lock-screen";
import { Manganese } from "./Manganese";
import { rememberedTheme } from "./theme/remembered-theme";
import type { ManganeseTheme } from "./theme/shell-theme";
import { checkedTheme } from "./theme/shell-theme";

// The desktop's default face, which the `font` option can replace.
import "@domicile-desktop/sdk-component-library/fonts/inter.css";
// Prebuilt by `panda cssgen` (`prepare`), with the rules for every manganese
// package, so a shell that imports manganese needs no Panda step. After
// `./Manganese`, so it comes after the component library's own sheet, whose
// rules it repeats in its own order.
import "../styled-system/styles.css";

export {
  commonsPhoto,
  DEFAULT_WALLPAPERS,
} from "@domicile-desktop/manganese-wallpaper/photos";
export { DEFAULT_BAR } from "./default-bars";
/** Read by the builder into `options.json`, for the Settings app. */
export { options } from "./options";

/** Options for `runManganese`. */
export type ManganeseOptions = {
  /**
   * What the launcher offers beside files: `omit`, desktop file IDs to hide,
   * and `bookmarks`, pages to open by name. See `docs/LAUNCHER.md`.
   */
  readonly applications?: ApplicationsOptions;
  /**
   * Each monitor's bar: `left`, `center` and `right` columns of items, such as
   * `[<Clock />]`. Defaults to `DEFAULT_BAR`. See `docs/TOP-BAR.md`.
   */
  readonly bar?: BarLayout;
  /**
   * Client windows that open floating at the size they drew, as sway's
   * `for_window [app_id=…] floating enable`. Each rule matches regular
   * expressions on the `app` id and `title`. Dialogs float without one. See
   * `@domicile-desktop/manganese-window-management`'s
   * `docs/WINDOW-MANAGEMENT.md`.
   */
  readonly floating?: FloatingOptions;
  /**
   * Inboxes listed in the notification drawer, above the notifications, such
   * as `[gmailInbox({ … }), messagesInbox()]`. Their unread conversations
   * count toward the bell. Defaults to none. See `docs/TOP-BAR.md#inboxes`.
   */
  readonly inboxes?: readonly Inbox[];
  /**
   * Shell keybindings, below any the config binds. Defaults to
   * `DEFAULT_KEYBINDINGS` (sway's, on Meta).
   */
  readonly keybindings?: ShellKeybindings;
  /**
   * The launcher's hint in its empty box. Defaults to what it opens, naming a
   * few tags, such as `!yt`.
   */
  readonly launcherHint?: string;
  /**
   * The controls at the end of every tab: `onHover`, shown under the pointer
   * (defaults to float and maximize), and `always` (defaults to close). See
   * `@domicile-desktop/manganese-window-management`'s
   * `docs/WINDOW-MANAGEMENT.md#tab-controls`.
   */
  readonly tab?: Partial<TabControls>;
  /**
   * The controls on a tab rail: `afterTabs`, just past the last tab (defaults
   * to the new-tab button), and `end`, at its far end (defaults to the group's
   * float and maximize). See `docs/WINDOW-MANAGEMENT.md#tab-controls`.
   */
  readonly tabRail?: Partial<TabRailControls>;
  /**
   * Overrides of manganese's design tokens, such as
   * `{ colors: { background: "#000000" } }`: a value for every condition, or
   * one per condition. The config's `shell_options.theme` goes over it. See
   * "Theming" in `docs/guidelines/STYLING.md` and `docs/TOKENS.md`.
   */
  readonly theme?: ManganeseTheme;
  /**
   * Each theme's wallpaper photographs, `dark` and `light`: web addresses,
   * and paths to images or folders of them.
   * A theme left out keeps `DEFAULT_WALLPAPERS`. See
   * `@domicile-desktop/manganese-wallpaper`'s `docs/WALLPAPER.md`.
   */
  readonly wallpapers?: WallpapersOptions;
};

/** Every option, so one `runManganese` doesn't have can be named. */
const OPTIONS: Readonly<Record<keyof ManganeseOptions, true>> = {
  applications: true,
  bar: true,
  floating: true,
  inboxes: true,
  keybindings: true,
  launcherHint: true,
  tab: true,
  tabRail: true,
  theme: true,
  wallpapers: true,
};

/**
 * The calls a locked desktop runs for manganese's lock screen bar: the
 * battery, brightness, volume and Bluetooth.
 */
const LOCK_SCREEN_READOUTS = [...battery, ...backlight, ...audio, ...bluetooth];

const logLockReadoutsFailure = (error: unknown): void => {
  // biome-ignore lint/suspicious/noConsole: the desktop keeps the list it had, and the lock screen shows less
  console.error("could not set the lock screen readouts", error);
};

/** Build a `Shell` that mounts manganese with `options`. */
export const runManganese = (options: ManganeseOptions = {}): ShellModule => {
  for (const key of Object.keys(options)) {
    if (!Object.hasOwn(OPTIONS, key)) {
      // biome-ignore lint/suspicious/noConsole: the option does nothing, and the shell's author should learn why
      console.error(`runManganese: ${key}: no such option`);
    }
  }
  // Parsed when the config is built, so a bad bookmark or pattern fails it.
  const applications = applicationsConfigSchema.parse(options.applications);
  const floating = floatingRulesSchema.parse(options.floating);
  const wallpapers = wallpapersSchema.parse(options.wallpapers);
  const themeOverrides = checkedTheme(options.theme ?? NO_THEME);
  const App = () => (
    <Manganese
      applications={applications}
      bar={options.bar}
      floating={floating}
      inboxes={options.inboxes}
      keybindings={options.keybindings}
      launcherHint={options.launcherHint}
      tab={options.tab}
      tabRail={options.tabRail}
      themeOverrides={themeOverrides}
      wallpapers={wallpapers}
    />
  );
  return (root, domicile) => {
    // The last-seen theme, so the first paint has no theme flash (the
    // stylesheet ships below; see
    // `@domicile-desktop/sdk-vite`). The compositor owns
    // the theme (`theme.mode`) and corrects this guess. Defaults to dark, as
    // `theme.mode` does.
    applyTheme(rememberedTheme() ?? DEFAULT_THEME);
    // A page reloaded while locked is refused; the list it sent before stays.
    domicile.session
      .setLockReadouts(LOCK_SCREEN_READOUTS)
      .then((set) => {
        set.match({
          Err: (error) => {
            if (error.kind !== SystemErrorKind.Locked) {
              logLockReadoutsFailure(error);
            }
          },
          Ok: () => undefined,
        });
      })
      .catch(logLockReadoutsFailure);
    mount(App)(root, domicile);
  };
};

/** No overrides, defined once so the reference is stable. */
const NO_THEME: ManganeseTheme = {};

/** The default shell, loaded by `"shell": "@domicile-desktop/manganese"`. */
export const Shell: ShellModule = runManganese();

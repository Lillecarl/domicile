// What Settings' search finds: its pages, its settings, and the options the
// shell declares.

import { PAGE_IDS, PAGES, PageId } from "./pages";
import type { ShellOption } from "./shell-options";

/** A setting on a page, named as its row is. */
export type Setting = {
  page: PageId;
  title: string;
  /** Other words a person might search for it by. */
  words: string;
};

/** The settings search finds, in the order of their pages. */
export const SETTINGS: readonly Setting[] = [
  { page: PageId.Appearance, title: "Theme", words: "dark light mode" },
  { page: PageId.Appearance, title: "Accent color", words: "highlight" },
  { page: PageId.Appearance, title: "Contrast", words: "accessibility high" },
  { page: PageId.Appearance, title: "Icon theme", words: "icons" },
  {
    page: PageId.Appearance,
    title: "Reduce motion",
    words: "animation accessibility",
  },
  { page: PageId.Displays, title: "Highest scale", words: "zoom size dpi" },
  { page: PageId.Displays, title: "New profile", words: "arrangement hdr" },
  { page: PageId.Keyboard, title: "Layout", words: "language qwerty dvorak" },
  { page: PageId.Keyboard, title: "Variant", words: "dvorak colemak" },
  { page: PageId.Keyboard, title: "Options", words: "caps lock escape xkb" },
  { page: PageId.Keyboard, title: "New keymap", words: "layout switch" },
  {
    page: PageId.Power,
    title: "Blank the screens after",
    words: "turn off sleep idle dark",
  },
  { page: PageId.Power, title: "Lock after", words: "idle password" },
  { page: PageId.Power, title: "PAM service", words: "password sign in" },
  { page: PageId.Apps, title: "Open at startup", words: "autostart commands" },
  {
    page: PageId.Apps,
    title: "Launcher search leaves out",
    words: "files hidden omit",
  },
  { page: PageId.Apps, title: "Use the camera", words: "lockdown permission" },
  {
    page: PageId.Apps,
    title: "Use the microphone",
    words: "lockdown permission",
  },
  { page: PageId.Apps, title: "Use your location", words: "lockdown" },
  { page: PageId.Privacy, title: "Block ads and trackers", words: "adblock" },
  { page: PageId.Privacy, title: "Block popups", words: "windows" },
  { page: PageId.Privacy, title: "Hide cookie banners", words: "consent" },
  {
    page: PageId.Privacy,
    title: "Block cookies from other sites",
    words: "third party tracking",
  },
  {
    page: PageId.Extensions,
    title: "Load an unpacked folder",
    words: "developer",
  },
  { page: PageId.Agents, title: "Connect from the web", words: "claude relay" },
  { page: PageId.Advanced, title: "Save logs", words: "bug report export" },
  { page: PageId.Advanced, title: "Detailed logging", words: "debug" },
];

/** The pages and settings that hold every word of `query`. */
export const found = (
  query: string,
  options: readonly ShellOption[],
): { pages: PageId[]; settings: Setting[] } => {
  const words = query.toLowerCase().split(/\s+/u);
  const holds = (...texts: string[]) => {
    const text = texts.join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  };
  return {
    pages: PAGE_IDS.filter((page) =>
      holds(PAGES[page].title, PAGES[page].words),
    ),
    settings: [
      ...SETTINGS,
      ...options.map(({ group, title }) => ({
        page: PageId.Shell,
        title,
        words: group,
      })),
    ].filter(({ page, title, words: others }) =>
      holds(title, others, PAGES[page].title),
    ),
  };
};

// What Settings' search finds: its pages, its settings, and the options the
// shell declares.

import { PAGES, PageId } from "./pages";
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
  { page: PageId.Appearance, title: "Font", words: "text typeface size" },
  {
    page: PageId.Appearance,
    title: "Fixed-width font",
    words: "monospace code terminal",
  },
  {
    page: PageId.Appearance,
    title: "Text size",
    words: "font bigger larger smaller accessibility",
  },
  {
    page: PageId.Appearance,
    title: "Reduce motion",
    words: "animation accessibility",
  },
  { page: PageId.Displays, title: "Highest scale", words: "zoom size dpi" },
  { page: PageId.Displays, title: "New profile", words: "arrangement hdr" },
  {
    page: PageId.Displays,
    title: "Described displays",
    words: "monitor virtual size",
  },
  { page: PageId.Keyboard, title: "Layout", words: "language qwerty dvorak" },
  { page: PageId.Keyboard, title: "Variant", words: "dvorak colemak" },
  {
    page: PageId.Keyboard,
    title: "Model",
    words: "pc105 kind",
  },
  {
    page: PageId.Keyboard,
    title: "Rules",
    words: "xkb layouts",
  },
  { page: PageId.Keyboard, title: "Options", words: "caps lock escape xkb" },
  { page: PageId.Keyboard, title: "New keymap", words: "layout switch" },
  {
    page: PageId.Keyboard,
    title: "Shortcuts",
    words: "keys bindings hotkeys gestures commands",
  },
  {
    page: PageId.Pointer,
    title: "Pointer speed",
    words: "touchpad trackpad acceleration",
  },
  {
    page: PageId.Pointer,
    title: "Scroll speed",
    words: "touchpad two fingers",
  },
  {
    page: PageId.Pointer,
    title: "Speed up long scrolls",
    words: "acceleration momentum",
  },
  {
    page: PageId.Pointer,
    title: "Natural scrolling",
    words: "reverse direction invert",
  },
  { page: PageId.Pointer, title: "Pause while typing", words: "palm disable" },
  { page: PageId.Pointer, title: "Tap to click", words: "touchpad tapping" },
  {
    page: PageId.Pointer,
    title: "Tap twice and hold to drag",
    words: "touchpad",
  },
  {
    page: PageId.Pointer,
    title: "Keep dragging when a finger lifts",
    words: "drag lock",
  },
  {
    page: PageId.Pointer,
    title: "Right-click with",
    words: "two fingers corner secondary",
  },
  {
    page: PageId.Pointer,
    title: "Middle-click with both buttons",
    words: "paste",
  },
  { page: PageId.Pointer, title: "Mouse speed", words: "pointer sensitivity" },
  { page: PageId.Pointer, title: "Wheel speed", words: "mouse scroll" },
  { page: PageId.Pointer, title: "Mouse acceleration", words: "flat gaming" },
  {
    page: PageId.Pointer,
    title: "Natural scrolling with a mouse",
    words: "reverse direction wheel",
  },
  {
    page: PageId.Pointer,
    title: "Middle-click with both mouse buttons",
    words: "paste",
  },
  { page: PageId.Pointer, title: "Pointer theme", words: "cursor" },
  {
    page: PageId.Pointer,
    title: "Pointer size",
    words: "cursor large accessibility",
  },
  {
    page: PageId.Pointer,
    title: "Hide the pointer while typing",
    words: "cursor",
  },
  {
    page: PageId.Power,
    title: "Blank the screens after",
    words: "turn off sleep idle dark",
  },
  { page: PageId.Power, title: "Lock after", words: "idle password" },
  {
    page: PageId.Power,
    title: "Password check",
    words: "pam service sign in lock",
  },
  {
    page: PageId.Advanced,
    title: "Setup",
    words: "run setup again first welcome tour start over",
  },
  {
    page: PageId.Advanced,
    title: "Edit as code",
    words: "config file json shell source",
  },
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
  {
    page: PageId.Apps,
    title: "Play sound",
    words: "lockdown audio",
  },
  {
    page: PageId.Apps,
    title: "Print",
    words: "lockdown printer",
  },
  {
    page: PageId.Apps,
    title: "Save files",
    words: "lockdown download",
  },
  {
    page: PageId.Apps,
    title: "Open other apps",
    words: "lockdown links",
  },
  { page: PageId.Privacy, title: "Block ads and trackers", words: "adblock" },
  { page: PageId.Privacy, title: "Block popups", words: "windows" },
  {
    page: PageId.Privacy,
    title: "Hide your device's details",
    words: "fingerprinting tracking",
  },
  { page: PageId.Privacy, title: "Hide cookie banners", words: "consent" },
  {
    page: PageId.Privacy,
    title: "Block cookies from other sites",
    words: "third party tracking",
  },
  {
    page: PageId.Privacy,
    title: "Remove tracking from links",
    words: "urls parameters",
  },
  {
    page: PageId.Privacy,
    title: "Ask sites not to sell or share your data",
    words: "global privacy control gpc do not track",
  },
  {
    page: PageId.Privacy,
    title: "Hide your local network address",
    words: "ip webrtc",
  },
  {
    page: PageId.Extensions,
    title: "Load an unpacked folder",
    words: "developer",
  },
  { page: PageId.Agents, title: "Connect from the web", words: "claude relay" },
  { page: PageId.Advanced, title: "Save logs", words: "bug report export" },
  {
    page: PageId.Advanced,
    title: "Hide web addresses and window titles",
    words: "logs private",
  },
  { page: PageId.Advanced, title: "Detailed logging", words: "debug" },
];

/** Those of `pages`, and the settings, that hold every word of `query`. */
export const found = (
  query: string,
  options: readonly ShellOption[],
  pages: readonly PageId[],
): { pages: PageId[]; settings: Setting[] } => {
  const words = query.toLowerCase().split(/\s+/u);
  const holds = (...texts: string[]) => {
    const text = texts.join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  };
  return {
    pages: pages.filter((page) => holds(PAGES[page].title, PAGES[page].words)),
    settings: [
      ...SETTINGS,
      ...options.map(({ group, page, title }) => ({
        page,
        title,
        words: group,
      })),
    ].filter(({ page, title, words: others }) =>
      holds(title, others, PAGES[page].title),
    ),
  };
};

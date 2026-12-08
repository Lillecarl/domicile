// The app's pages, in the order the sidebar lists them.

export enum PageId {
  Appearance,
  Keyboard,
  Displays,
  Power,
  Privacy,
  Launcher,
  Startup,
  Shell,
  Extensions,
  Profiles,
  Agents,
  Permissions,
  SiteData,
  Code,
  Troubleshooting,
}

/**
 * Each page's name, what it holds, and the config sections it changes, whose
 * temporary changes it shows.
 */
export const PAGES = [
  {
    description: "Theme, accent color, contrast, motion and icons.",
    id: PageId.Appearance,
    sections: [["theme"]],
    title: "Appearance",
  },
  {
    description:
      "The keyboard layout, as xkb names it, or the keymaps to switch between.",
    id: PageId.Keyboard,
    sections: [["input"]],
    title: "Keyboard",
  },
  {
    description: "Where each monitor goes, and how large things are on it.",
    id: PageId.Displays,
    sections: [["output"]],
    title: "Displays",
  },
  {
    description: "When the screens go dark, and how the desktop unlocks.",
    id: PageId.Power,
    sections: [["idle"], ["lock"]],
    title: "Power & lock",
  },
  {
    description:
      "What sites can learn about you in browser windows, and what apps are asked not to do.",
    id: PageId.Privacy,
    sections: [["browser", "profiles"], ["lockdown"]],
    title: "Privacy",
  },
  {
    description: "What the launcher's file search leaves out.",
    id: PageId.Launcher,
    sections: [["files"]],
    title: "Launcher",
  },
  {
    description: "Commands run once when the desktop starts.",
    id: PageId.Startup,
    title: "Startup",
  },
  {
    description: "The options the shell declares.",
    id: PageId.Shell,
    sections: [["shell_options"]],
    title: "Shell",
  },
  {
    description:
      "Chrome extensions in browser windows, installed in every profile. Turn each on in the profiles you choose.",
    id: PageId.Extensions,
    title: "Extensions",
  },
  {
    description:
      "Each profile keeps its own sign-ins, saved data and extensions. Pages from every profile share your windows.",
    id: PageId.Profiles,
    title: "Profiles",
  },
  {
    description:
      "Apps like Claude Code that can see and use your desktop. Each asks before it starts.",
    id: PageId.Agents,
    sections: [["agents"]],
    title: "Agents",
  },
  {
    description: "What each site may use: the camera, your location and more.",
    id: PageId.Permissions,
    title: "Site permissions",
  },
  {
    description: "What each site stores on this computer: cookies and more.",
    id: PageId.SiteData,
    title: "Site data",
  },
  {
    description: "The config file and the shell, as code.",
    id: PageId.Code,
    title: "Code",
  },
  {
    description: "Logs to send along when something goes wrong.",
    id: PageId.Troubleshooting,
    title: "Troubleshooting",
  },
] as const;

/**
 * The name a page goes by in Settings' address, `#privacy` or `#site-data`:
 * its id's name in kebab case. `domicile-settings privacy` opens there.
 */
export const pageName = (page: PageId): string =>
  PageId[page].replaceAll(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();

/**
 * The page `hash`, an address's `#<name>`, names, if it names one. It is
 * matched as it stands, not percent-decoded: a page's name is only `a-z` and
 * `-`, which no address escapes, so a malformed escape names no page rather
 * than throwing.
 */
export const pageNamed = (hash: string): PageId | undefined =>
  pageCalled(hash.replace(/^#/, ""));

/**
 * The page an address names: its hash's, as `domicile-settings privacy` opens
 * it, or else its path's, `domicile://settings/privacy`, each matched as it
 * stands.
 */
export const pageAddressed = ({
  hash,
  pathname,
}: Pick<Location, "hash" | "pathname">): PageId | undefined =>
  pageNamed(hash) ?? pageCalled(pathname.replaceAll(/^\/+|\/+$/g, ""));

/** The page `name` names, in any case. */
const pageCalled = (name: string): PageId | undefined => {
  const lower = name.toLowerCase();
  return PAGES.find((page) => pageName(page.id) === lower)?.id;
};

// The app's pages: what each is called, where the sidebar lists it, and the
// address that opens it.

import type { ConfigPath } from "./config-document";

export enum PageId {
  Appearance,
  Displays,
  Keyboard,
  Power,
  Apps,
  Profiles,
  Privacy,
  Extensions,
  Agents,
  Advanced,
  Shell,
  Permissions,
  SiteData,
}

type PageInfo = {
  title: string;
  /** Other words a person might search for it by. */
  words: string;
  /** The config sections it changes, whose temporary changes it shows. */
  sections: readonly ConfigPath[];
  /** The page a row opens it from, if it isn't in the sidebar. */
  parent?: PageId;
};

export const PAGES: Readonly<Record<PageId, PageInfo>> = {
  [PageId.Appearance]: {
    sections: [["theme"]],
    title: "Appearance",
    words: "look theme style",
  },
  [PageId.Displays]: {
    sections: [["output"]],
    title: "Displays",
    words: "monitor screen arrangement resolution",
  },
  [PageId.Keyboard]: {
    sections: [["input"]],
    title: "Keyboard",
    words: "keymap xkb typing",
  },
  [PageId.Power]: {
    sections: [["idle"], ["lock"]],
    title: "Power & lock",
    words: "sleep idle password",
  },
  [PageId.Apps]: {
    sections: [["files"], ["lockdown"]],
    title: "Apps",
    words: "launcher startup autostart",
  },
  [PageId.Profiles]: {
    sections: [],
    title: "Profiles",
    words: "browser private work sites accounts",
  },
  [PageId.Privacy]: {
    sections: [["browser", "profiles"]],
    title: "Privacy",
    words: "browser protections tracking",
  },
  [PageId.Extensions]: {
    sections: [],
    title: "Extensions",
    words: "browser add-ons chrome",
  },
  [PageId.Agents]: {
    sections: [["agents"]],
    title: "Agents",
    words: "ai claude code mcp",
  },
  [PageId.Advanced]: {
    sections: [],
    title: "Advanced",
    words: "config file code logs troubleshooting debug",
  },
  [PageId.Shell]: {
    parent: PageId.Appearance,
    sections: [["shell_options"]],
    title: "Desktop options",
    words: "shell bar clock wallpaper",
  },
  [PageId.Permissions]: {
    parent: PageId.Privacy,
    sections: [],
    title: "Site permissions",
    words: "camera microphone location notifications allow block",
  },
  [PageId.SiteData]: {
    parent: PageId.Privacy,
    sections: [],
    title: "Site data",
    words: "cookies storage clear",
  },
};

export const PAGE_IDS: readonly PageId[] = Object.keys(PAGES).map(Number);

/** The sidebar's groups: the desktop, the browser, then the rest. */
export const SIDEBAR: readonly (readonly PageId[])[] = [
  [
    PageId.Appearance,
    PageId.Displays,
    PageId.Keyboard,
    PageId.Power,
    PageId.Apps,
  ],
  [PageId.Profiles, PageId.Privacy, PageId.Extensions],
  [PageId.Agents, PageId.Advanced],
];

/** Names that open the page holding what they name. */
const ALIASES: ReadonlyMap<string, PageId> = new Map([
  ["code", PageId.Advanced],
  ["launcher", PageId.Apps],
  ["startup", PageId.Apps],
  ["troubleshooting", PageId.Advanced],
]);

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
  return (
    PAGE_IDS.find((page) => pageName(page) === lower) ?? ALIASES.get(lower)
  );
};

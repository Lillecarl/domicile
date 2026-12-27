// The app's pages: what each is called, where the sidebar lists it, and the
// address that opens it.

import type { ConfigPath } from "./config-document";

export enum PageId {
  Appearance,
  Displays,
  Keyboard,
  Pointer,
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
  Flags,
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
    // The pointer's part of `theme` is on Touchpad & mouse.
    sections: [
      ["theme", "mode"],
      ["theme", "accent_color"],
      ["theme", "contrast"],
      ["theme", "icon_theme"],
      ["theme", "font_name"],
      ["theme", "monospace_font_name"],
      ["theme", "text_scale_percent"],
      ["theme", "reduced_motion"],
    ],
    title: "Appearance",
    words: "look theme style",
  },
  [PageId.Displays]: {
    sections: [["output"]],
    title: "Displays",
    words: "monitor screen arrangement resolution",
  },
  [PageId.Keyboard]: {
    sections: [["input", "keyboard"]],
    title: "Keyboard",
    words: "keymap xkb typing",
  },
  [PageId.Pointer]: {
    sections: [
      ["input", "touchpad"],
      ["input", "mouse"],
      ["theme", "cursor_theme"],
      ["theme", "cursor_size"],
      ["theme", "cursor_hide_when_typing"],
    ],
    title: "Touchpad & mouse",
    words: "pointer cursor trackpad scroll",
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
    // Its options, and the other pages', are the shell's to declare.
    sections: [],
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
  [PageId.Flags]: {
    parent: PageId.Advanced,
    sections: [],
    title: "Chromium flags",
    words: "browser experiments chrome features",
  },
};

export const PAGE_IDS: readonly PageId[] = Object.keys(PAGES).map(Number);

/** The sidebar's groups: the desktop, the browser, then the rest. */
export const SIDEBAR: readonly (readonly PageId[])[] = [
  [
    PageId.Appearance,
    PageId.Displays,
    PageId.Keyboard,
    PageId.Pointer,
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
  ["mouse", PageId.Pointer],
  ["startup", PageId.Apps],
  ["touchpad", PageId.Pointer],
  ["troubleshooting", PageId.Advanced],
]);

/**
 * The name a page goes by in Settings' address, `#privacy` or `#site-data`:
 * its id's name in kebab case. `domicile-settings privacy` opens there.
 */
export const pageName = (page: PageId): string =>
  PageId[page].replaceAll(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();

/** `page`'s title in kebab case, `touchpad-and-mouse`, which opens it too. */
const titleName = (page: PageId): string =>
  PAGES[page].title.replaceAll("&", "and").replaceAll(" ", "-").toLowerCase();

/** A place in Settings: a page, and on Flags the flag it opens on. */
export type Place = {
  page: PageId;
  flag?: string | undefined;
};

/**
 * The place `hash`, an address's `#<name>` or `#flags/<id>`, names, if it
 * names one. It is matched as it stands, not percent-decoded: a page's name
 * and a flag's id hold nothing an address escapes, so a malformed escape names
 * no place rather than throwing.
 */
export const placeNamed = (hash: string): Place | undefined =>
  placeCalled(hash.replace(/^#/, ""));

/**
 * The place an address names: its hash's, as `domicile-settings privacy` opens
 * it, or else its path's, `domicile://settings/privacy`, each matched as it
 * stands.
 */
export const placeAddressed = ({
  hash,
  pathname,
}: Pick<Location, "hash" | "pathname">): Place | undefined =>
  placeNamed(hash) ?? placeCalled(pathname.replaceAll(/^\/+|\/+$/g, ""));

/** Whether an address names setup, `#setup` or `domicile://settings/setup`. */
export const namesSetup = ({
  hash,
  pathname,
}: Pick<Location, "hash" | "pathname">): boolean =>
  [hash.replace(/^#/, ""), pathname.replaceAll(/^\/+|\/+$/g, "")].some(
    (name) => name.toLowerCase() === "setup",
  );

/**
 * What `hash` names, if Settings has no such page. `domicile open` hands a
 * page over in the hash, whether typed as `domicile-settings nope` or
 * `domicile://settings/nope`.
 */
export const unknownPage = (hash: string): string | undefined =>
  hash.length <= 1 ||
  placeNamed(hash) !== undefined ||
  namesSetup({ hash, pathname: "" })
    ? undefined
    : hash.replace(/^#/, "");

/** The place `name` names, in any case. */
const placeCalled = (name: string): Place | undefined => {
  const lower = name.toLowerCase();
  const flag = /^flags\/([\w-]+)$/.exec(lower)?.[1];
  const page =
    PAGE_IDS.find(
      (each) => pageName(each) === lower || titleName(each) === lower,
    ) ?? ALIASES.get(lower);
  if (flag !== undefined) {
    return { flag, page: PageId.Flags };
  } else if (page === undefined) {
    return undefined;
  } else {
    return { page };
  }
};

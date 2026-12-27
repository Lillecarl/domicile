// What the desk's launcher offers: the chapters, the terminal, and the
// site's own pages. Each runs a pretend command the desk carries out.

import type { InstalledApp } from "@domicile-desktop/sdk/system";

const COMMAND = "domicile-site";

/** The command that opens a terminal, as a shell asks for one. */
export const siteTerminal: readonly string[] = [COMMAND, "terminal"];

/** Pages of the site, and beyond it, that open in a tab of their own. */
const TABS: readonly {
  slug: string;
  name: string;
  comment: string;
  url: string;
}[] = [
  {
    comment: "Every way to get the real thing",
    name: "Install Domicile",
    slug: "install",
    url: "/docs/install",
  },
  { comment: "Opens in a new tab", name: "Docs", slug: "docs", url: "/docs" },
  {
    comment: "Opens in a new tab",
    name: "GitHub",
    slug: "github",
    url: "https://github.com/cprussin/domicile",
  },
];

const app = (
  slug: string,
  name: string,
  comment: string,
  command: string[],
): InstalledApp => ({
  command,
  comment,
  genericName: undefined,
  icon: undefined,
  id: `${COMMAND}-${slug}.desktop`,
  keywords: [],
  mimeTypes: [],
  name,
  noDisplay: false,
  origin: undefined,
  preview: undefined,
  terminal: false,
  windowClass: undefined,
});

/** The launcher's applications: one per chapter, then the rest. */
export const siteApps = (
  chapters: readonly { slug: string; title: string }[],
): InstalledApp[] => [
  ...chapters.map(({ slug, title }, index) =>
    app(slug, title, `Chapter ${(index + 1).toString()}`, [
      COMMAND,
      "chapter",
      slug,
    ]),
  ),
  app("terminal", "Terminal", "Try typing in it. Go on.", [
    COMMAND,
    "terminal",
  ]),
  ...TABS.map(({ slug, name, comment }) =>
    app(slug, name, comment, [COMMAND, "tab", slug]),
  ),
];

type Do = {
  /** Shows chapter `index`'s workspace. */
  goTo: (index: number) => void;
  /** Opens a terminal. */
  terminal: () => void;
  /** Opens `url` in a tab of its own. */
  open: (url: string) => void;
};

/**
 * Carries out what the launcher ran, if it's one of {@link siteApps}; says
 * whether it was.
 */
export const siteLaunch = (
  argv: readonly string[],
  chapters: readonly { slug: string }[],
  { goTo, terminal, open }: Do,
): boolean => {
  const [command, kind, what] = argv;
  if (command !== COMMAND) {
    return false;
  } else if (kind === "chapter") {
    const index = chapters.findIndex(({ slug }) => slug === what);
    if (index !== -1) {
      goTo(index);
    }
    return index !== -1;
  } else if (kind === "terminal") {
    terminal();
    return true;
  } else {
    const tab = TABS.find(({ slug }) => slug === what);
    if (tab !== undefined) {
      open(tab.url);
    }
    return tab !== undefined;
  }
};

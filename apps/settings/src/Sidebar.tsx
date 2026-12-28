import { SearchField } from "@domicile-desktop/sdk-component-library/SearchField";

import { flex, hstack } from "../styled-system/patterns";
import { PageIcon } from "./PageIcon";
import type { PageId } from "./pages";
import { PAGES, SIDEBAR } from "./pages";

type Props = {
  /** The page shown, or `undefined` while a search is. */
  page: PageId | undefined;
  onPage: (page: PageId) => void;
  query: string;
  onQuery: (query: string) => void;
  /** Shows the list, where a page has its place. */
  onReveal: () => void;
};

/** The search field over the list of pages. */
export const Sidebar = ({ onPage, onQuery, onReveal, page, query }: Props) => (
  <nav aria-label="Settings" className={sidebarStyles}>
    <SearchField
      hotkey
      label="Search settings"
      onReveal={onReveal}
      onSearch={onQuery}
      search={query}
    />
    {SIDEBAR.map((pages) => (
      <ul
        className={listStyles}
        data-searching={page === undefined ? "" : undefined}
        key={pages.join(" ")}
      >
        {pages.map((id) => (
          <li key={id}>
            <button
              aria-current={isIn(page, id) ? "page" : undefined}
              className={itemStyles}
              data-lists={id}
              onClick={() => {
                onPage(id);
              }}
              type="button"
            >
              <PageIcon page={id} />
              {PAGES[id].title}
            </button>
          </li>
        ))}
      </ul>
    ))}
  </nav>
);

/** Whether `page` is `listed`, or a page it opens. */
const isIn = (page: PageId | undefined, listed: PageId): boolean =>
  page !== undefined && (page === listed || PAGES[page].parent === listed);

/** As `App`'s: too narrow for a page beside the list. */
const NARROW = "@container (max-width: 42rem)";

const sidebarStyles = flex({
  blockSize: "100%",
  direction: "column",
  gap: 4,
  overflowY: "auto",
  padding: 3,
});

const listStyles = flex({
  // A narrow window shows what a search finds in their place.
  [NARROW]: { "&[data-searching]": { display: "none" } },
  direction: "column",
  gap: 0.5,
  listStyle: "none",
  margin: 0,
  padding: 0,
});

// A narrow window lists the pages with none beside them, so marks none.
const itemStyles = hstack({
  [NARROW]: { "&[aria-current=page]": { backgroundColor: "transparent" } },
  _focusVisible: {
    outline: "{spacing.0.5} solid {colors.accent}",
    outlineOffset: -0.5,
  },
  "& svg": { color: "muted", flexShrink: 0 },
  "&[aria-current=page]": {
    backgroundColor: "accentTint",
    fontWeight: "medium",
  },
  "&[aria-current=page] svg": { color: "accent" },
  backgroundColor: { _hover: "fillSubtle", base: "transparent" },
  blockSize: 8.5,
  borderRadius: "lg",
  borderStyle: "none",
  color: "foreground",
  cursor: "pointer",
  font: "inherit",
  fontSize: "ui",
  gap: 2.5,
  inlineSize: "100%",
  paddingInline: 2.5,
  textAlign: "start",
});

import { RowGroup } from "@domicile-desktop/sdk-component-library/RowGroup";

import { css } from "../styled-system/css";
import { OpenRow } from "./OpenRow";
import { Page } from "./Page";
import { PageIcon } from "./PageIcon";
import type { PageId } from "./pages";
import { PAGES } from "./pages";
import { found } from "./search";
import type { ShellOption } from "./shell-options";

type Props = {
  query: string;
  /** The options the shell declares. */
  options: readonly ShellOption[];
  /** Opens a page, at the setting titled `setting` if it is given. */
  onOpen: (page: PageId, setting?: string) => void;
};

/** The pages and settings that match a search, each opening its page. */
export const SearchResults = ({ onOpen, options, query }: Props) => {
  const { pages, settings } = found(query, options);
  const count = pages.length + settings.length;
  return (
    <Page title="Search">
      <p className={countStyles} role="status">
        {countText(count, query)}
      </p>
      {count > 0 && (
        <RowGroup>
          {pages.map((page) => (
            <OpenRow
              icon={<PageIcon page={page} />}
              key={page}
              onOpen={onOpen}
              page={page}
              title={PAGES[page].title}
            />
          ))}
          {settings.map(({ page, title }) => (
            <OpenRow
              detail={PAGES[page].title}
              icon={<PageIcon page={page} />}
              key={`${page}-${title}`}
              onOpen={() => {
                onOpen(page, title);
              }}
              page={page}
              title={title}
            />
          ))}
        </RowGroup>
      )}
    </Page>
  );
};

/** How many match, which a screen reader says as it changes. */
const countText = (count: number, query: string): string => {
  switch (count) {
    case 0:
      return `No setting matches “${query}”.`;
    case 1:
      return "1 match";
    default:
      return `${String(count)} matches`;
  }
};

const countStyles = css({ color: "muted", fontSize: "sm", margin: 0 });

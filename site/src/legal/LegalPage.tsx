import { readFileSync } from "node:fs";
import { join } from "node:path";

import { css } from "../../styled-system/css";
import { Markdown } from "../docs/Markdown";
import { PAGES, REPO_ROOT } from "../docs/pages";
import { DomicilePage } from "../page/DomicilePage";

type Props = {
  /** The markdown file, from the repository root. */
  source: string;
};

/** A policy page: one markdown file under the Domicile header. */
export const LegalPage = ({ source }: Props) => (
  <DomicilePage>
    <main className={mainStyles}>
      <Markdown
        from={source}
        pages={PAGES}
        source={readFileSync(join(REPO_ROOT, source), "utf8")}
      />
    </main>
  </DomicilePage>
);

const mainStyles = css({
  marginInline: "auto",
  maxInlineSize: "3xl",
  paddingBlock: 8,
  paddingInline: 6,
});

import { linkStyles, listStyles, navStyles } from "./contents-styles";
import { NestedContents } from "./NestedContents";
import type { PageSection } from "./sections";

type Props = { sections: readonly PageSection[] };

/**
 * A page's sections, each a link to its heading. Sections with subsections
 * list them under the one being read.
 */
export const Contents = ({ sections }: Props) =>
  sections.some((section) => section.subsections !== undefined) ? (
    <NestedContents sections={sections} />
  ) : (
    <nav aria-label="On this page" className={navStyles}>
      <ul className={listStyles}>
        {sections.map((section) => (
          <li key={section.id}>
            <a className={linkStyles} href={`#${section.id}`}>
              {section.title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );

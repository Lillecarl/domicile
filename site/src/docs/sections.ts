// A docs page's sections, for its contents.

import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

import { slugger } from "./slugger";
import { textOf } from "./text-of";

/** A heading: what it says and the id it renders with. */
export type PageHeading = { id: string; title: string };

/** A `##` heading, with the `###` headings under it when asked for. */
export type PageSection = PageHeading & {
  subsections?: readonly PageHeading[];
};

/**
 * The `##` headings in `source`, in order, each with its `###` headings when
 * `subsections` is set. Ids count every heading before them, as `Markdown`
 * and GitHub number repeats.
 */
export const sectionsOf = (
  source: string,
  { subsections = false }: { subsections?: boolean } = {},
): readonly PageSection[] => {
  const slug = slugger();
  const sections: { id: string; title: string; subsections: PageHeading[] }[] =
    [];
  for (const heading of headings(
    fromMarkdown(source, {
      extensions: [gfm()],
      mdastExtensions: [gfmFromMarkdown()],
    }),
  )) {
    const title = textOf(heading);
    const id = slug(title);
    if (heading.depth === 2) {
      sections.push({ id, subsections: [], title });
    } else if (heading.depth === 3) {
      sections.at(-1)?.subsections.push({ id, title });
    }
  }
  return sections.map((section) =>
    subsections ? section : { id: section.id, title: section.title },
  );
};

/** Every heading under `node`, in document order. */
const headings = (node: Nodes): Extract<Nodes, { type: "heading" }>[] => {
  if (node.type === "heading") {
    return [node];
  } else {
    return "children" in node
      ? node.children.flatMap((child: Nodes) => headings(child))
      : [];
  }
};

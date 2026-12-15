"use client";

import { useEffect, useState } from "react";

import { css } from "../../styled-system/css";
import { linkStyles, listStyles, navStyles } from "./contents-styles";
import type { PageSection } from "./sections";

type Props = { sections: readonly PageSection[] };

/** Where a heading counts as reached: just below the top of the viewport. */
const READ_LINE_PX = 96;

/**
 * A page's sections, each with its subsections listed only while the reader
 * is in it, and the heading being read marked. Before a script runs, the
 * first section is open, so the newest release's parts show.
 */
export const NestedContents = ({ sections }: Props) => {
  const [active, setActive] = useState<Active>({
    section: sections[0]?.id,
    subsection: undefined,
  });
  useEffect(() => {
    let frame: number | undefined;
    const update = () => {
      frame = undefined;
      setActive((last) => {
        const next = activeAt(sections);
        return next.section === last.section &&
          next.subsection === last.subsection
          ? last
          : next;
      });
    };
    const schedule = () => {
      frame ??= requestAnimationFrame(update);
    };
    update();
    // Media loading above the read line moves headings without a scroll.
    const resizes = new ResizeObserver(schedule);
    resizes.observe(document.body);
    addEventListener("scroll", schedule, { passive: true });
    addEventListener("hashchange", schedule);
    addEventListener("resize", schedule);
    return () => {
      resizes.disconnect();
      removeEventListener("scroll", schedule);
      removeEventListener("hashchange", schedule);
      removeEventListener("resize", schedule);
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }
    };
  }, [sections]);
  return (
    <nav aria-label="On this page" className={navStyles}>
      <ul className={listStyles}>
        {sections.map((section) => (
          <li key={section.id}>
            <a
              aria-current={
                section.id === active.section && active.subsection === undefined
                  ? "location"
                  : undefined
              }
              className={linkStyles}
              href={`#${section.id}`}
            >
              {section.title}
            </a>
            {section.id === active.section &&
            (section.subsections?.length ?? 0) > 0 ? (
              <ul className={subListStyles}>
                {section.subsections?.map((subsection) => (
                  <li key={subsection.id}>
                    <a
                      aria-current={
                        subsection.id === active.subsection
                          ? "location"
                          : undefined
                      }
                      className={linkStyles}
                      href={`#${subsection.id}`}
                    >
                      {subsection.title}
                    </a>
                  </li>
                ))}
              </ul>
            ) : undefined}
          </li>
        ))}
      </ul>
    </nav>
  );
};

type Active = { section: string | undefined; subsection: string | undefined };

/**
 * The last section and subsection whose headings are above the read line.
 * Above the first heading, the first section; at the end of the page, the
 * last heading on screen.
 */
const activeAt = (sections: readonly PageSection[]): Active => {
  // At the end of the page, headings too near it to reach the line count.
  const atEnd =
    innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
  const reached = (id: string): boolean => {
    const element = document.getElementById(id);
    return (
      element !== null &&
      (atEnd
        ? element.getBoundingClientRect().top < innerHeight
        : element.getBoundingClientRect().top <= READ_LINE_PX)
    );
  };
  let section = sections[0]?.id;
  let subsection: string | undefined;
  for (const candidate of sections) {
    if (!reached(candidate.id)) {
      break;
    }
    section = candidate.id;
    subsection = undefined;
    for (const sub of candidate.subsections ?? []) {
      if (!reached(sub.id)) {
        break;
      }
      subsection = sub.id;
    }
  }
  return { section, subsection };
};

const subListStyles = css({
  borderInlineStart: "1px solid {colors.border}",
  display: "flex",
  flexDirection: "column",
  gap: 2,
  listStyle: "none",
  marginBlockStart: 2,
  marginInlineStart: 1,
  paddingInlineStart: 3,
});

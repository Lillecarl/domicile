import { Fragment } from "react";

import { css } from "../../styled-system/css";
import { DeskBoot } from "../desk/DeskBoot";
import { DomicileMark } from "../domicile/DomicileMark";
import { DOCS } from "../domicile/docs";
import { Faq } from "../domicile/Faq";
import { Quickstart } from "../domicile/Quickstart";
import { CHAPTERS } from "../home/chapter-list";
import { COMPARISON } from "../home/OneChromium";
import { Accent } from "../page/Accent";
import { LinkColumns } from "../page/LinkColumns";
import { repoFile } from "../page/repo";
import { Section } from "../page/Section";
import { SiteFooter } from "../page/SiteFooter";
import { SiteHeader } from "../page/SiteHeader";
import { shared } from "../page/shared";

export const metadata = shared({
  description:
    "Domicile is a Wayland compositor and desktop platform made from Chromium. Web pages are composited once, Electron apps share one engine, and the whole desktop is a web app you can rewrite.",
  path: "/",
  title: "Domicile: Chromium, turned into a compositor",
});

/** domicile-desktop.com: Domicile, and building on it. */
const DomicilePage = () => (
  <Accent product="domicile">
    {/* First, so its splash arrives before the page it covers. */}
    <DeskBoot
      chapters={CHAPTERS.map(({ slug, title }) => ({ slug, title }))}
      underFirst={COMPARISON.map(({ slug, title }) => ({ slug, title }))}
    />
    <SiteHeader
      action={{ href: "#quickstart", label: "Quickstart" }}
      brand={<DomicileMark />}
      links={[
        { href: "#try", label: "Benchmarks" },
        { href: "/docs/how-it-works", label: "How it works" },
        { href: "#docs", label: "Docs" },
        { href: "/manganese", label: "Manganese" },
      ]}
      secondAction={{ href: "/docs/release-notes", label: "Release notes" }}
      sticky
    />
    <main>
      {CHAPTERS.map(({ render, slug }) => (
        <Fragment key={slug}>{render("page")}</Fragment>
      ))}
      <Quickstart />
      <Faq />
      <Section id="docs" title="Docs">
        <LinkColumns columns={DOCS} />
      </Section>
    </main>
    <SiteFooter
      links={[
        { href: "#faq", label: "Built with AI" },
        { href: "/manganese", label: "Manganese" },
        { href: repoFile("LICENSE"), label: "MIT license" },
      ]}
    >
      <blockquote className={quoteStyles}>
        "Your scientists were so preoccupied with whether they could, they
        didn't stop to think if they should."
      </blockquote>
    </SiteFooter>
  </Accent>
);

export default DomicilePage;

const quoteStyles = css({ fontStyle: "italic", maxInlineSize: "xl" });

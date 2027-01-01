import { css } from "../../styled-system/css";
import { Media } from "../media/Media";
import { LinkButton } from "../page/LinkButton";
import { OneChromium } from "./OneChromium";

type Props = {
  /** `window` when it fills a window of the desk on the homepage. */
  where: "page" | "window";
};

/**
 * The opening: why anyone would want Domicile, then what it is. The first
 * chapter, and the page's `h1`. On the desk the comparison is in the windows
 * under this one.
 */
export const Compositor = ({ where }: Props) => (
  <section
    aria-labelledby="compositor-title"
    className={openingStyles}
    id="compositor"
  >
    <div className={hookStyles} data-where={where}>
      <h1 className={titleStyles} id="compositor-title">
        Stop the Chromepocalypse.
      </h1>
      <div className={pitchStyles}>
        <p className={ledeStyles}>
          <strong>
            Domicile is a Wayland compositor and desktop platform made from
            Chromium.
          </strong>{" "}
          One engine draws your desktop and your websites, and runs your
          Electron apps too. One is the least Chromiums you&apos;ll ever run.
        </p>
        <div className={actionsStyles}>
          <LinkButton href="/docs/install" size="lg">
            Try it tonight
          </LinkButton>
          <LinkButton href="/docs/how-it-works" size="lg" variant="outline">
            How it works
          </LinkButton>
        </div>
      </div>
    </div>
    {where === "page" ? <OneChromium /> : undefined}
    <ul className={pointsStyles}>
      <li>
        <strong>Native apps</strong> are elements: <code>{"<app app-id>"}</code>{" "}
        sits in the page beside the bar.
      </li>
      <li>
        <strong>Websites</strong> are elements too:{" "}
        <code>{"<webview src>"}</code>, no browser window around them.
      </li>
      <li>
        <strong>The shell</strong> is a web app. Restyle the whole desktop with
        CSS; rewrite it in React.
      </li>
    </ul>
    <Media
      alt="SuperTuxKart, a web page and Big Buck Bunny side by side in one shell"
      name="hero"
    />
    {where === "window" ? (
      <p className={asideStyles}>
        You&apos;re looking at it. That bar, these windows, the tabs:
        that&apos;s Manganese, Domicile&apos;s own shell, running for real in
        your browser. The only fake part is the computer.
      </p>
    ) : undefined}
  </section>
);

const openingStyles = css({
  display: "grid",
  gap: 8,
  marginInline: "auto",
  maxInlineSize: "7xl",
  paddingBlockEnd: { base: 14, md: 20 },
  paddingInline: { base: 6, md: 10 },
  scrollMarginBlockStart: 6,
});

const hookStyles = css({
  // A desk window opens on the hook alone.
  "&[data-where=window]": { minBlockSize: "100dvh", paddingBlock: 6 },
  alignContent: "center",
  alignItems: "center",
  columnGap: 14,
  display: "grid",
  gridTemplateColumns: { lg: "minmax(0, 5fr) minmax(0, 4fr)" },
  paddingBlockStart: { base: 8, md: 16 },
  rowGap: 5,
});

const titleStyles = css({
  fontFamily: "display",
  // The long word fits its line at every width, down to a 320px phone's.
  fontSize: {
    base: "clamp({fontSizes.3xl}, 9.5vw, {fontSizes.4xl})",
    lg: "5xl",
    md: "6xl",
    sm: "5xl",
    xl: "7xl",
  },
  fontWeight: "bold",
  letterSpacing: "tight",
  lineHeight: "none",
  textWrap: "balance",
});

const pitchStyles = css({ display: "grid", gap: 5 });

const ledeStyles = css({
  "& strong": { color: "foreground" },
  color: "muted",
  fontSize: { base: "lg", md: "xl" },
  maxInlineSize: "3xl",
  textWrap: "pretty",
});

const actionsStyles = css({ display: "flex", flexWrap: "wrap", gap: 3 });

const pointsStyles = css({
  "& code": { color: "accent", fontFamily: "code", fontSize: "0.9em" },
  display: "grid",
  fontSize: "lg",
  gap: 3,
  listStyle: "none",
  padding: 0,
});

const asideStyles = css({ color: "muted", fontStyle: "italic" });

import { css } from "../../styled-system/css";

/**
 * The pages in the windows under the opening's: what other desktops run, and
 * what Domicile does. Not chapters, so the tour doesn't stop at them.
 */
export const COMPARISON = [
  {
    render: () => (
      <div className={windowStyles}>
        <Elsewhere />
      </div>
    ),
    slug: "chromepocalypse",
    title: "The Chromepocalypse",
  },
  {
    render: () => (
      <div className={windowStyles}>
        <OnDomicile />
      </div>
    ),
    slug: "one-chromium",
    title: "Domicile",
  },
] as const;

/** Both sides of the comparison, for the plain page. */
export const OneChromium = () => (
  <div className={pairStyles}>
    <Elsewhere />
    <OnDomicile />
  </div>
);

const APPS = ["Browser", "Slack", "VS Code"];

const Elsewhere = () => (
  <figure className={sideStyles}>
    <figcaption className={captionStyles}>
      <span className={countStyles} data-side="elsewhere">
        3
      </span>
      Chromiums on any other desktop
    </figcaption>
    <ul className={stackStyles}>
      {APPS.map((app) => (
        <li className={appStyles} key={app}>
          <span className={blockStyles}>{app}</span>
          <span className={blockStyles} data-side="elsewhere">
            Chromium
          </span>
        </li>
      ))}
    </ul>
    <p className={blockStyles}>Your compositor</p>
  </figure>
);

const OnDomicile = () => (
  <figure className={sideStyles}>
    <figcaption className={captionStyles}>
      <span className={countStyles} data-side="domicile">
        1
      </span>
      Chromium on Domicile
    </figcaption>
    <ul className={stackStyles}>
      {APPS.map((app) => (
        <li className={blockStyles} key={app}>
          {app}
        </li>
      ))}
    </ul>
    <p className={engineStyles}>
      <strong>Domicile</strong>
      Chromium, and also your compositor
    </p>
  </figure>
);

const windowStyles = css({
  display: "grid",
  minBlockSize: "100dvh",
  paddingBlock: 5,
  paddingInline: 6,
});

const pairStyles = css({
  "& > figure": {
    backgroundColor: "card",
    borderRadius: "xl",
    padding: { base: 4, md: 6 },
  },
  display: "grid",
  gap: 4,
  gridTemplateColumns: { md: "1fr 1fr" },
});

const sideStyles = css({
  alignContent: "start",
  display: "grid",
  gap: 2,
  margin: 0,
});

const captionStyles = css({
  alignItems: "center",
  display: "flex",
  fontSize: { base: "lg", md: "xl" },
  fontWeight: "semibold",
  gap: 4,
  lineHeight: "tight",
  marginBlockEnd: 2,
});

const countStyles = css({
  "&[data-side=domicile]": { color: "accent" },
  "&[data-side=elsewhere]": { color: "danger" },
  fontFamily: "display",
  fontSize: { base: "6xl", md: "7xl" },
  fontWeight: "bold",
  lineHeight: "none",
});

const stackStyles = css({
  display: "grid",
  gap: 2,
  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
  listStyle: "none",
  padding: 0,
});

const appStyles = css({ display: "grid", gap: 2 });

const blockStyles = css({
  "&[data-side=elsewhere]": {
    backgroundColor: "danger",
    color: "background",
    fontWeight: "bold",
  },
  backgroundColor: "fill",
  borderRadius: "md",
  fontWeight: "semibold",
  paddingBlock: 3,
  paddingInline: 1,
  textAlign: "center",
});

const engineStyles = css({
  "& strong": { fontSize: "2xl", lineHeight: "tight" },
  alignContent: "center",
  backgroundColor: "accent",
  borderRadius: "md",
  color: "background",
  display: "grid",
  fontWeight: "semibold",
  // As tall as the two rows it stands in for.
  minBlockSize: 26,
  paddingInline: 2,
  textAlign: "center",
});

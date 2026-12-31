import { css } from "../../styled-system/css";
import { browserClaim, memoryClaim } from "../benchmarks/claims";
import { MeasureBars } from "../benchmarks/MeasureBars";
import type { ChapterProps } from "./Chapter";
import { Callout, Chapter } from "./Chapter";

/** Why one engine beats a browser inside a compositor: each page drawn once. */
export const Lighter = ({ night, heading }: ChapterProps) => {
  const fast = browserClaim(night.measures.browserLaunch);
  const light = memoryClaim(night.measures.busyMemory);
  return (
    <Chapter
      heading={heading}
      id="lighter"
      lede="Everywhere else, a web page is drawn twice, and every Electron app brings its own Chromium. On Domicile the compositor is the browser engine, so a page is drawn once and your apps share the engine the desktop already runs."
      title="Lighter than what you think is light."
    >
      <div className={pairStyles}>
        <Pipeline
          label="Sway, Hyprland, GNOME, Plasma"
          steps={[
            "Page",
            "Browser composites it",
            "Compositor composites the browser",
            "Screen",
          ]}
        />
        <Pipeline
          label="Domicile"
          own
          steps={["Page", "Domicile composites it", "Screen"]}
        />
      </div>
      {fast === undefined ? undefined : (
        <Callout preliminary={night.preliminary}>{fast}</Callout>
      )}
      <MeasureBars
        measure={night.measures.browserLaunch}
        preliminary={night.preliminary}
      />
      {light === undefined ? undefined : (
        <Callout preliminary={night.preliminary}>{light}</Callout>
      )}
      <MeasureBars
        measure={night.measures.busyMemory}
        preliminary={night.preliminary}
      />
    </Chapter>
  );
};

const Pipeline = ({
  label,
  steps,
  own = false,
}: {
  label: string;
  steps: readonly string[];
  own?: boolean;
}) => (
  <figure className={pipelineStyles} data-own={own}>
    <figcaption className={pipelineLabelStyles}>{label}</figcaption>
    <ol className={stepsStyles}>
      {steps.map((step) => (
        <li key={step}>{step}</li>
      ))}
    </ol>
  </figure>
);

const pairStyles = css({
  display: "grid",
  gap: 4,
  gridTemplateColumns: { md: "1fr 1fr" },
});

const pipelineStyles = css({
  "&[data-own=true]": { borderColor: "accent" },
  alignContent: "start",
  backgroundColor: "card",
  borderRadius: "xl",
  borderWidth: "1px",
  display: "grid",
  gap: 3,
  margin: 0,
  padding: 5,
});
const pipelineLabelStyles = css({ color: "muted", fontSize: "sm" });
const stepsStyles = css({
  "& li": {
    backgroundColor: "background",
    borderRadius: "md",
    fontSize: "sm",
    paddingBlock: 2,
    paddingInline: 3,
  },
  "& li + li::before": { color: "muted", content: '"↓ "' },
  display: "grid",
  gap: 2,
  listStyle: "none",
  padding: 0,
});

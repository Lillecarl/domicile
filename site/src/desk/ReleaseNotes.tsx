import type { BarMenu } from "@domicile-desktop/showcase-kit/bar-menus";

import { css } from "../../styled-system/css";

const LABEL = "Release notes";
const DOMICILE = "/docs/release-notes";
const MANGANESE = "/docs/manganese/release-notes";

/** Domicile's release notes, which link to Manganese's, in Manganese's bar. */
export const ReleaseNotesLink = () => (
  <a className={linkStyles} href={DOMICILE}>
    {LABEL}
  </a>
);

/** Both release notes, as a showcase desktop shows them in its bar. */
export const releaseNotesMenu = (go: (path: string) => void): BarMenu => ({
  groups: [
    [
      { label: "Domicile", run: () => go(DOMICILE) },
      { label: "Manganese", run: () => go(MANGANESE) },
    ],
  ],
  name: LABEL,
});

// Outlined, so it's seen among the plain links.
const linkStyles = css({
  _hover: {
    backgroundColor: "color-mix(in oklab, {colors.accent} 20%, transparent)",
  },
  borderColor: "accent",
  borderRadius: "full",
  borderWidth: "1px",
  color: "accent",
  fontWeight: "semibold",
  paddingBlock: 0.5,
  paddingInline: 3,
  transition: "background-color {durations.fast} {easings.out}",
  whiteSpace: "nowrap",
});

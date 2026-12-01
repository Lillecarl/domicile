import type { BrowserProfile } from "@domicile-desktop/sdk/desktop/browser";
import type { CSSProperties } from "react";

import { css } from "../styled-system/css";
import { inkOn } from "./profile-ink";

/**
 * A browser profile's name on a capsule in its color, as the address bar's
 * profile button draws it, for a panel that says which profile it shows.
 */
export const ProfileChip = ({ profile }: { profile: BrowserProfile }) => (
  <span className={chipStyles} style={profileColors(profile)}>
    {profile.name}
  </span>
);

/**
 * Inline style handing `profile`'s color to styles as `--profile-color`, and
 * the text color on it as `--profile-ink`. Inline because the color is the
 * config's, at runtime.
 */
export const profileColors = (
  profile: BrowserProfile,
): CSSProperties & Record<`--${string}`, string> => ({
  "--profile-color": profile.color,
  "--profile-ink": inkOn(profile.color),
});

const chipStyles = css({
  backgroundColor: "var(--profile-color)",
  borderRadius: "full",
  color: "var(--profile-ink)",
  flex: "none",
  fontSize: "xs",
  fontWeight: "semibold",
  lineHeight: "tight",
  paddingBlock: 0.5,
  paddingInline: 2,
  textShadow: "none",
});

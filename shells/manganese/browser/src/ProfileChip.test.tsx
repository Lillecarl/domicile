import { describe, expect, it } from "bun:test";
import type { BrowserProfile } from "@domicile-desktop/sdk/desktop/browser";
import { render, screen } from "@testing-library/react";

import { ProfileChip } from "./ProfileChip";

const work: BrowserProfile = {
  color: "#2bd96b",
  configSites: [],
  enabledExtensions: [],
  extensions: [],
  id: "work",
  isDefault: false,
  isDefaultPrivate: false,
  isPrivate: false,
  lockedExtensions: [],
  name: "Work",
  pinnedSites: [],
};

describe(ProfileChip, () => {
  it("names the profile in its color, with ink that reads on it", () => {
    render(<ProfileChip profile={work} />);

    const chip = screen.getByText("Work");
    expect(chip.style.getPropertyValue("--profile-color")).toBe("#2bd96b");
    expect(chip.style.getPropertyValue("--profile-ink")).toBe("black");
  });
});

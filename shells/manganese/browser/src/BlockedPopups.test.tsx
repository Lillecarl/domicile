import { describe, expect, it, setDefaultTimeout } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { BlockedPopups } from "./BlockedPopups";
import type { BlockedPopup } from "./useSitePrivacy";

// Each test drives the popover through user-event, which is slow under CI's
// load, as in `SitePermissions.test.tsx`.
setDefaultTimeout(15_000);

const NO_CLICK: BlockedPopup = {
  id: 1,
  reason: "noClick",
  url: "https://nytimes.com/share",
};
const AD: BlockedPopup = {
  id: 2,
  reason: "adPopup",
  url: "https://ads.example/win",
};
const TAB_UNDER: BlockedPopup = {
  id: 3,
  reason: "tabUnder",
  url: "https://ads.example/landing",
};

/** The chip for `popups`, recording what it asks of the page. */
const renderChip = (popups: BlockedPopup[]) => {
  const calls: string[] = [];
  render(
    <BlockedPopups
      onAllowSite={() => {
        calls.push("allow site");
      }}
      onOpen={(id) => {
        calls.push(`open ${id}`);
      }}
      popups={popups}
      site="nytimes.com"
    />,
  );
  return calls;
};

describe("BlockedPopups", () => {
  it("says how many were blocked", () => {
    renderChip([NO_CLICK, AD]);

    expect(
      screen.getByRole("button", { name: "2 popups blocked" }),
    ).toBeDefined();
  });

  it("opens one, or allows the site, when each opened without a click", async () => {
    const calls = renderChip([NO_CLICK]);
    await userEvent.click(
      screen.getByRole("button", { name: "Popup blocked" }),
    );

    expect(screen.getByText("Opened without a click")).toBeDefined();
    expect(screen.getByText("nytimes.com/share")).toBeDefined();
    await userEvent.click(screen.getByRole("button", { name: "Open" }));

    expect(calls).toStrictEqual(["open 1"]);
    await userEvent.click(
      screen.getByRole("button", { name: "Popup blocked" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Always allow on this site" }),
    );

    expect(calls).toStrictEqual(["open 1", "allow site"]);
  });

  it("says why for the lists' and a tab-under, with no allowing the site", async () => {
    const calls = renderChip([AD, TAB_UNDER]);
    await userEvent.click(
      screen.getByRole("button", { name: "2 popups blocked" }),
    );

    expect(screen.getByText("Ad popup, blocked by your lists")).toBeDefined();
    expect(
      screen.getByText(
        "This page tried to leave for another site after opening a tab",
      ),
    ).toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Always allow on this site" }),
    ).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Go there" }));

    expect(calls).toStrictEqual(["open 3"]);
  });
});

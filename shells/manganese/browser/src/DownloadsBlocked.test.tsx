import { describe, expect, it, setDefaultTimeout } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { DownloadsBlocked } from "./DownloadsBlocked";

// Drives the popover through user-event, which is slow under CI's load, as in
// `SitePermissions.test.tsx`.
setDefaultTimeout(15_000);

describe("DownloadsBlocked", () => {
  it("says why, and allows the site", async () => {
    const calls: string[] = [];
    render(
      <DownloadsBlocked
        onAllowSite={() => {
          calls.push("allow site");
        }}
        url="https://photos.example/album"
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Downloads blocked" }),
    );
    expect(
      await screen.findByRole("dialog", { name: /photos\.example/ }),
    ).toHaveTextContent("tried to download several files at once");
    await userEvent.click(
      screen.getByRole("button", { name: "Always allow on this site" }),
    );

    expect(calls).toEqual(["allow site"]);
  });
});

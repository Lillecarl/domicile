import { describe, expect, it } from "bun:test";
import { appDesktop } from "@domicile-desktop/sdk/desktop/app-desktop";
import {
  SERVED_ACCENT,
  SERVED_BACKGROUND,
  styledAppHost,
} from "@domicile-desktop/test-support/recorded-requests";
import { act, within } from "@testing-library/react";

import icon from "../icons/scanner.svg";
import { fakeLocks } from "./fake-locks";
import { main } from "./index";

/** Runs the app in a new root. */
const running = () => {
  const { calls, host } = styledAppHost();
  // The test page has no Web Locks.
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: fakeLocks(),
  });
  const root = document.createElement("div");
  document.body.append(root);
  return { calls, mounted: main(root, appDesktop(host)), root };
};

describe(main, () => {
  it("mounts the app into its root, names the window, gives it the app's icon and starts the scanner service", async () => {
    const { calls, root } = await act(async () => {
      const { mounted, ...app } = running();
      await mounted;
      return app;
    });
    expect(document.title).toBe("Scanner");
    expect(
      document.head.querySelector('link[rel="icon"]')?.getAttribute("href"),
    ).toBe(icon);
    expect(within(root).getByText("Looking for scanners…")).toBeInTheDocument();
    expect(calls).toContainEqual(
      expect.objectContaining({
        argv: ["domicile-scanner"],
        call: "spawn",
        // So Tesseract's threads don't wait on each other on a busy computer.
        env: { OMP_THREAD_LIMIT: "1" },
        stdin: true,
      }),
    );
    root.remove();
  });

  it("draws nothing until it has the desktop's accent, contrast, motion and theme", async () => {
    const root = await act(async () => {
      const app = running();
      expect(app.root.childElementCount).toBe(0);
      await app.mounted;
      return app.root;
    });
    expect(within(root).getByText("Looking for scanners…")).toBeInTheDocument();
    const page = document.documentElement;
    expect(page.getAttribute("style")).toContain(SERVED_ACCENT);
    expect(page.getAttribute("data-contrast")).toBe("high");
    expect(page.hasAttribute("data-reduced-motion")).toBe(true);
    const overrides = document.head.querySelector<HTMLStyleElement>(
      "style[data-theme-overrides]",
    )?.sheet;
    expect(
      Array.from(overrides?.cssRules ?? [], (rule) => rule.cssText).join(" "),
    ).toContain(SERVED_BACKGROUND);
    root.remove();
  });
});

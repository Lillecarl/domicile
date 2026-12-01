import { describe, expect, it } from "bun:test";
import { loadEmittedStylesheet } from "@domicile-desktop/test-support/emitted-stylesheet";
import { render, screen } from "@testing-library/react";

import { PanelFooter } from "./PanelFooter";

loadEmittedStylesheet(
  document,
  new URL("../../styled-system/styles.css", import.meta.url),
);

describe(PanelFooter, () => {
  describe("rendering", () => {
    it("ends the panel with its summary and action", () => {
      render(
        <PanelFooter action={<button type="button">Clear all</button>}>
          2 notifications
        </PanelFooter>,
      );
      const footer = screen.getByRole("contentinfo");
      expect(footer).toHaveTextContent("2 notifications");
      expect(footer).toContainElement(
        screen.getByRole("button", { name: "Clear all" }),
      );
    });

    it("sits centered over a popover's padding: wider in a card, tighter over the wallpaper", () => {
      render(
        <>
          <PanelFooter>On a card</PanelFooter>
          <div data-tone="overPhoto">
            <PanelFooter>Over the wallpaper</PanelFooter>
          </div>
        </>,
      );
      const [card, overPhoto] = screen
        .getAllByRole("contentinfo")
        .map((footer) => globalThis.getComputedStyle(footer).paddingBlockStart);
      // The popover's `paddingBlock` in each tone.
      expect(card).toBe("0.75rem");
      expect(overPhoto).toBe("0.375rem");
    });
  });
});

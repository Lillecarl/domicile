import { describe, expect, it } from "bun:test";
import { act, render, screen } from "@testing-library/react";

import { IconFrame } from "./IconFrame";
import { IconPart } from "./IconPart";

describe(IconFrame, () => {
  it("is an image named by its label", () => {
    render(
      <IconFrame label="Wi-Fi" size={15}>
        <path d="M0 0Z" />
      </IconFrame>,
    );
    expect(screen.getByRole("img", { name: "Wi-Fi" })).toHaveAttribute(
      "width",
      "15",
    );
  });

  it("draws its parts' hover motions once its control is pointed at", async () => {
    const { container } = render(
      <button type="button">
        <IconFrame size={15}>
          <IconPart d="M0 0Z" hoverStyles="nudge" name="dot" />
        </IconFrame>
      </button>,
    );
    expect(container.querySelector(".nudge")).toBeNull();
    await act(() => {
      screen.getByRole("button").dispatchEvent(new Event("pointerenter"));
    });
    expect(container.querySelector(".nudge path")).not.toBeNull();
  });

  // Its parts are drawn anew as the pointer arrives and at each cue. A click
  // whose press lands on a part since gone never happens.
  it("leaves presses to the control it is in", () => {
    const { container } = render(
      <IconFrame size={15}>
        <path d="M0 0Z" />
      </IconFrame>,
    );
    expect(container.querySelector("svg")).toHaveAttribute(
      "pointer-events",
      "none",
    );
  });

  it("is hidden from assistive tech without a label", () => {
    const { container } = render(
      <IconFrame size={15}>
        <path d="M0 0Z" />
      </IconFrame>,
    );
    expect(container.querySelector("svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  describe("slash", () => {
    it("is drawn while slashed", () => {
      render(
        <IconFrame
          label="Wi-Fi off"
          size={15}
          slash={{ shown: true, weight: "bold" }}
        >
          <path d="M0 0Z" />
        </IconFrame>,
      );
      expect(screen.getByRole("img")).toHaveAttribute("data-slashed");
    });

    it("is put away while not", () => {
      render(
        <IconFrame
          label="Wi-Fi"
          size={15}
          slash={{ shown: false, weight: "bold" }}
        >
          <path d="M0 0Z" />
        </IconFrame>,
      );
      expect(screen.getByRole("img")).not.toHaveAttribute("data-slashed");
    });
  });
});

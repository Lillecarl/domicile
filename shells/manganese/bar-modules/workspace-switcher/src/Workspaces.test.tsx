import { describe, expect, it } from "bun:test";
import { WORKSPACE_CHIP } from "@domicile-desktop/manganese-window-management/travel";
import {
  onElement,
  patchElements,
} from "@domicile-desktop/test-support/patch-elements";
import { restOn } from "@domicile-desktop/test-support/rest-on";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { css } from "../styled-system/css";
import type { MeasureChip } from "./Workspaces";
import { Workspaces } from "./Workspaces";

/**
 * Places each chip 30px after the last, 24px wide, and
 * records the chip it was last asked about.
 */
const fakeLayout = () => {
  const asked: { chip?: HTMLElement } = {};
  const measureChip: MeasureChip = (chip, onPlace) => {
    asked.chip = chip;
    const index = [...(chip.parentElement?.children ?? [])].indexOf(chip);
    onPlace({ start: index * 30, width: index === 3 ? 30 : 24 });
    return () => undefined;
  };
  return { asked, measureChip };
};

/** Six windows on workspace 1, one private, and one on workspace 3. */
const TITLES = {
  "1": [
    { id: "browser:1", isPrivate: false, title: "std - Rust" },
    { id: "browser:2", isPrivate: true, title: "Bank" },
    { id: "app:kitty", isPrivate: false, title: "~/src" },
    { id: "app:editor", isPrivate: false, title: "main.rs" },
    { id: "app:mail", isPrivate: false, title: "Inbox" },
    { id: "app:music", isPrivate: false, title: "Playlist" },
  ],
  "3": [{ id: "app:files", isPrivate: false, title: "Home" }],
};

/** No workspace an agent works on. */
const NO_AGENTS: readonly string[] = [];
const NONE_SHARED: readonly string[] = [];
const NONE_URGENT: readonly string[] = [];

/**
 * The switcher with four workspaces and `current` on screen. Includes the
 * tenth to test that a two-digit label still fits.
 */
const switcher = ({
  agents = NO_AGENTS,
  current = "2",
  focused = true,
  overviewOpen = false,
  shared = NONE_SHARED,
  urgent = NONE_URGENT,
} = {}) => {
  const { asked, measureChip } = fakeLayout();
  const props = {
    agents,
    focused,
    measureChip,
    onSelect: () => undefined,
    overviewOpen,
    shared,
    titles: TITLES,
    urgent,
    workspaces: ["1", "2", "3", "10"],
  };
  const { rerender } = render(<Workspaces current={current} {...props} />);
  return {
    asked,
    highlight: () => screen.getByTestId("highlight"),
    list: (workspaces: readonly string[]) => {
      rerender(
        <Workspaces current={current} {...props} workspaces={workspaces} />,
      );
    },
    switchTo: (name: string) => {
      rerender(<Workspaces current={name} {...props} />);
    },
    workspace: (name: string) => screen.getByRole("button", { name }),
  };
};

/** A hidden bold copy of the chip's number, which sets its width. */
const boldCopy = css({
  _after: {
    content: "attr(data-label)",
    fontWeight: "semibold",
    visibility: "hidden",
  },
});

describe("Workspaces", () => {
  // A window sent to a workspace flies into its chip.
  it("marks each chip with its workspace", () => {
    const { workspace } = switcher();

    expect(workspace("3").getAttribute(WORKSPACE_CHIP)).toBe("3");
  });

  describe("the highlight", () => {
    it("sits under the one on screen", () => {
      const { asked, highlight, workspace } = switcher();

      expect(asked.chip).toBe(workspace("2"));
      expect(highlight().style.getPropertyValue("--highlight-start")).toBe(
        "30px",
      );
      expect(highlight().style.getPropertyValue("--highlight-width")).toBe(
        "24px",
      );
    });

    // The last window of 1 moved to 4: the row is as wide as before, so
    // nothing resizes.
    it("follows its chip as one before it goes and one after it comes", () => {
      const { highlight, list } = switcher({ current: "2" });

      list(["2", "3", "4", "10"]);

      expect(highlight().style.getPropertyValue("--highlight-start")).toBe(
        "0px",
      );
    });

    it("moves to the next one on screen", () => {
      const { asked, highlight, switchTo, workspace } = switcher();

      switchTo("10");

      expect(asked.chip).toBe(workspace("10"));
      expect(highlight().style.getPropertyValue("--highlight-start")).toBe(
        "90px",
      );
      expect(highlight().style.getPropertyValue("--highlight-width")).toBe(
        "30px",
      );
    });

    it("is an onPhoto chip that shows only the numbers under it, in onPhotoInverse", () => {
      // A copy of the row, clipped to the chip, so a number turns dark as
      // the chip slides under it.
      const { highlight } = switcher();

      expect(highlight().getAttribute("aria-hidden")).toBe("true");
      expect(highlight().textContent).toBe("12310");
      expect(highlight().className).toContain(
        css({ backgroundColor: "onPhoto" }),
      );
      expect(highlight().className).toContain(css({ color: "onPhotoInverse" }));
      expect(highlight().className).toContain(
        css({
          // From the start edge only, so it slides smoothly while a
          // workspace comes or goes at the row's end.
          clipPath:
            "xywh(calc(var(--highlight-start) + {spacing.10}) 0 var(--highlight-width) 100% round {radii.lg})",
        }),
      );
    });

    it("slides on the bouncy spring", () => {
      // The copy reaches past both ends of the row, so a bounce past the
      // first or last chip is not cut flat.
      const { highlight } = switcher();

      expect(highlight().className).toContain(css({ insetInline: -10 }));
      expect(highlight().className).toContain(css({ paddingInline: 10 }));

      expect(highlight().className).toContain(
        css({
          transition: `
            clip-path {durations.springs.bouncy} {easings.springs.bouncy},
            opacity {durations.fast} {easings.out}
          `,
        }),
      );
    });

    // A layout read while React commits restyles and lays out the whole
    // desk at once, at the start of the workspace slide this switch begins.
    it("reads no layout while switching", () => {
      const props = {
        agents: [],
        focused: true,
        onSelect: () => undefined,
        overviewOpen: false,
        shared: [],
        titles: {},
        urgent: [],
        workspaces: ["1", "2"],
      };
      const { rerender } = render(<Workspaces current="1" {...props} />);
      const reads: string[] = [];
      const unpatch = patchElements("offsetLeft", (offsetLeft) => {
        const get = offsetLeft?.get;
        if (get === undefined) {
          throw new Error("test: HTMLElement has no offsetLeft getter");
        }
        return {
          get: onElement((element) => {
            reads.push(element.tagName);
            return get.call(element);
          }),
        };
      });
      try {
        rerender(<Workspaces current="2" {...props} />);
      } finally {
        unpatch();
      }

      expect(reads).toEqual([]);
    });

    it("fades out on a screen the keyboard is not on", () => {
      const { highlight } = switcher({ focused: false });

      expect(highlight().getAttribute("data-shown")).toBe("false");
      expect(highlight().className).toContain(
        css({ "&[data-shown=false]": { opacity: 0 } }),
      );
    });
  });

  it("outlines the one on screen on a screen the keyboard is not on", () => {
    // One workspace has keyboard focus and it is on one screen: sway's
    // `focused_workspace` versus `active_workspace`.
    const { workspace } = switcher({ focused: false });

    expect(workspace("2").className).toContain(
      css({ boxShadow: "inset 0 0 0 0.09375rem {colors.onPhoto}" }),
    );
  });

  it("leaves the rest of them clear and only slightly dimmed", () => {
    const { workspace } = switcher();

    expect(workspace("1").className).toContain(
      css({ backgroundColor: "transparent" }),
    );
    expect(workspace("1").className).toContain(
      css({ color: "color-mix(in oklab, {colors.onPhoto} 85%, transparent)" }),
    );
  });

  it("keeps the chip white under the pointer", () => {
    // `_hoverEnabled` skips `aria-current`, so hovering the chip doesn't
    // draw the hover square over the highlight's edges.
    const { workspace } = switcher();

    expect(workspace("1").className).toContain(
      css({ _hoverEnabled: { backgroundColor: "fillOverPhoto" } }),
    );
    expect(workspace("1").className).not.toContain(
      css({ _hover: { backgroundColor: "fillOverPhoto" } }),
    );
  });

  it("centers the number rather than its baseline", () => {
    // Digits have no ascenders or descenders, so centering the line box leaves
    // them a few pixels high. Trimming the box to cap height and baseline
    // centers the glyph, and the trim only works on a block container.
    const { workspace } = switcher();

    for (const name of ["1", "2", "3", "10"]) {
      const [label] = workspace(name).children;
      expect(label?.className).toContain(
        css({ textBox: "trim-both cap alphabetic" }),
      );
    }
  });

  it("keeps every one as wide as its bold number", () => {
    // The highlight's copy is bold, so both rows reserve the bold width and
    // the copy lines up with the row whichever is on screen.
    const { highlight, workspace } = switcher();

    const copies = [...highlight().children];
    for (const [index, name] of ["1", "2", "3", "10"].entries()) {
      for (const chip of [workspace(name), copies[index]]) {
        expect(chip?.textContent).toBe(name);
        expect(chip?.getAttribute("data-label")).toBe(name);
        expect(chip?.className.split(" ")).toEqual(
          expect.arrayContaining(boldCopy.split(" ")),
        );
      }
    }
  });

  it("draws every one of them as a rounded square that two digits widen", () => {
    const { highlight, workspace } = switcher();

    for (const chip of [workspace("10"), ...highlight().children]) {
      expect(chip.className).toContain(css({ borderRadius: "lg" }));
      expect(chip.className).toContain(css({ blockSize: 6 }));
      expect(chip.className).toContain(css({ minInlineSize: 6 }));
    }
  });

  it("dots each workspace an agent is working on, and says so", () => {
    const { workspace } = switcher({ agents: ["3"] });

    expect(
      workspace("3, an agent is working here").querySelector("[data-agent]"),
    ).not.toBeNull();
    expect(workspace("1").querySelector("[data-agent]")).toBeNull();
  });

  it("dots each workspace with a shared window, and says so", () => {
    const { workspace } = switcher({ shared: ["3"] });

    expect(
      workspace("3, a window is shared here").querySelector("[data-shared]"),
    ).not.toBeNull();
    expect(workspace("1").querySelector("[data-shared]")).toBeNull();
  });

  it("dots a workspace twice with an agent on it and a window shared", () => {
    const { workspace } = switcher({ agents: ["3"], shared: ["3"] });

    const chip = workspace(
      "3, an agent is working here, a window is shared here",
    );
    expect(chip.querySelector("[data-agent]")).not.toBeNull();
    expect(chip.querySelector("[data-shared]")).not.toBeNull();
  });

  it("dots each workspace with a window that wants attention, and says so", () => {
    const { workspace } = switcher({ urgent: ["3"] });

    expect(
      workspace("3, a window wants your attention here").querySelector(
        "[data-urgent]",
      ),
    ).not.toBeNull();
    expect(workspace("1").querySelector("[data-urgent]")).toBeNull();
  });

  it("dots the workspace under the highlight too", () => {
    const { highlight } = switcher({ agents: ["2"] });

    expect(
      highlight().querySelector('[data-label="2"] [data-agent]'),
    ).not.toBeNull();
  });

  describe("a chip's card", () => {
    it("names the workspace and lists its windows' titles", async () => {
      const { workspace } = switcher();

      await restOn(workspace("3"));

      const card = await screen.findByRole("tooltip");
      expect(card).toHaveTextContent("Workspace 3");
      expect(card).toHaveTextContent("Home");
    });

    it("sums up the titles past its last line, and marks private ones", async () => {
      const { workspace } = switcher();

      await restOn(workspace("1"));

      const card = await screen.findByRole("tooltip");
      expect(card).toHaveTextContent("main.rs");
      expect(card).toHaveTextContent("2 more");
      expect(card).not.toHaveTextContent("Inbox");
      expect(within(card).getByText("Bank")).toHaveAttribute(
        "data-domicile-private",
      );
    });

    it("says a workspace with no windows has none", async () => {
      const { workspace } = switcher();

      await restOn(workspace("2"));

      expect(await screen.findByRole("tooltip")).toHaveTextContent(
        "No windows",
      );
    });

    it("opens the next chip's card at once while one is open", async () => {
      const { workspace } = switcher();
      await restOn(workspace("3"));

      await userEvent.hover(workspace("1"));
      await act(() => Promise.resolve());

      expect(screen.getByRole("tooltip")).toHaveTextContent("Workspace 1");
    });

    it("stays closed while the overview is open", async () => {
      const { workspace } = switcher({ overviewOpen: true });

      await restOn(workspace("3"));

      expect(screen.queryByRole("tooltip")).toBeNull();
    });
  });
});

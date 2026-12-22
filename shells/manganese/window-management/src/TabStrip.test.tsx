import { describe, expect, it } from "bun:test";
import { FakeDomicile } from "@domicile-desktop/sdk-react/fake-domicile";
import { loadEmittedStylesheet } from "@domicile-desktop/test-support/emitted-stylesheet";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { css } from "../styled-system/css";
import { recordedSettles } from "./recorded-settles.fixture";
import { SettleHandoffs } from "./SettleHandoffs";
import { SlidingScreen } from "./sliding-screen";
import { NewTabButton } from "./TabRailButtons";
import { TabStrip } from "./TabStrip";
import { useTabRail } from "./tab-rail-context";
import { TitleControlsContext, titleControlsOf } from "./title-controls";
import { Layout, LayoutNode } from "./tree/node";

loadEmittedStylesheet(
  document,
  new URL("../styled-system/styles.css", import.meta.url),
);

/** A tabbed strip of two 240px tabs, along the top of its group. */
const BOX = { height: 30, width: 1000, x: 100, y: 50 };
const END = { height: 30, width: 520, x: 580, y: 50 };
/** The group's whole box, which the strip turns about with it. */
const FRAME = { height: 600, width: 1000, x: 100, y: 50 };

/** The float holding the group, for a floating strip. */
const FLOAT = {
  bare: false,
  depth: 1,
  height: 600,
  root: LayoutNode.Container(Layout.Tabbed, [
    LayoutNode.Window("a"),
    LayoutNode.Window("b"),
  ]),
  scratchpad: false,
  width: 1000,
  x: 100,
  y: 50,
};

const nothing = () => undefined;

const stripProps = {
  box: BOX,
  depth: 2,
  dragging: false,
  end: END,
  endDivided: false,
  float: undefined,
  frame: FRAME,
  fullscreen: false,
  group: {
    moves: { id: "a", up: 1 },
    node: { id: "a", up: 1 },
    wells: 0,
    windows: ["a", "b"],
  },
  motion: "resting",
  nested: false,
  onAim: nothing,
  onDrop: nothing,
  onDropOn: nothing,
  onFloat: nothing,
  onFullscreen: nothing,
  onGrab: nothing,
  onHover: nothing,
  onMove: nothing,
  onNewTab: nothing,
  onPull: nothing,
  onRun: nothing,
  targets: { floats: [], screens: [], tabs: [], windows: [] },
} as const;

const stripOf = (container: HTMLElement): HTMLElement => {
  const element = container.querySelector<HTMLElement>("[data-strip]");
  if (element === null) {
    throw new Error("test: the strip rendered no element");
  } else {
    return element;
  }
};

const partOf = (container: HTMLElement, selector: string): HTMLElement => {
  const element = container.querySelector<HTMLElement>(selector);
  if (element === null) {
    throw new Error(`test: the strip drew no ${selector}`);
  } else {
    return element;
  }
};

const parentOf = (element: HTMLElement): HTMLElement => {
  const parent = element.parentElement;
  if (parent === null) {
    throw new Error("test: the element has no parent");
  } else {
    return parent;
  }
};

/** Draws it on a desktop, which its drags take Escape from. */
const renderOnDesk = (element: ReactElement) =>
  render(element, { wrapper: FakeDomicile });

describe("TabStrip", () => {
  // A float hanging off its screen would slide into view beside its
  // workspace.
  it("clips itself to its workspace while a switch slides it", () => {
    const { container } = renderOnDesk(
      <SlidingScreen value={{ height: 1000, width: 1280, x: 0, y: 0 }}>
        <TabStrip {...stripProps} motion="leaving-to-start" />
      </SlidingScreen>,
    );

    expect(stripOf(container).style.clip).toBe(
      "rect(-50px, 1180px, 950px, -100px)",
    );
  });

  // One box for the whole strip, so no seam shows between its tabs.
  it("draws the whole strip as one box at its group's depth", () => {
    const { container } = renderOnDesk(<TabStrip {...stripProps} />);

    expect(container.querySelectorAll("[data-strip]")).toHaveLength(1);
    expect(stripOf(container)).toHaveStyle({
      blockSize: "30px",
      inlineSize: "1000px",
      insetBlockStart: "50px",
      insetInlineStart: "100px",
      zIndex: "2",
    });
  });

  // The window's top row is tucked under the strip's bottom row, which draws
  // its edge. The open tab covers it to join its window.
  it("draws the window's top edge along its bottom", () => {
    const { container } = renderOnDesk(<TabStrip {...stripProps} />);

    expect(stripOf(container).className).toContain(
      css({ borderBlockEndWidth: "1px" }),
    );
  });

  it("draws its edge stronger inside another group's well", () => {
    const strong = css({ "--strip-edge": "{colors.tabEdgeNested}" });

    expect(
      stripOf(renderOnDesk(<TabStrip {...stripProps} nested />).container)
        .className,
    ).toContain(strong);
    expect(
      stripOf(renderOnDesk(<TabStrip {...stripProps} />).container).className,
    ).not.toContain(strong);
  });

  // Focus follows the pointer onto the group's rail as onto its windows.
  it("reports where the pointer crossed into any part of it", () => {
    const crossed: (readonly [number, number])[] = [];
    const { container } = renderOnDesk(
      <TabStrip
        {...stripProps}
        onHover={(at) => {
          crossed.push(at);
        }}
      />,
    );

    fireEvent.pointerOver(partOf(container, "[data-group-handle]"), {
      clientX: 900,
      clientY: 60,
    });

    expect(crossed).toStrictEqual([[900, 60]]);
  });

  describe("moving with its group", () => {
    it("plays its group's motion about the group's middle", () => {
      const { container } = renderOnDesk(
        <TabStrip {...stripProps} motion="closing" />,
      );

      expect(
        globalThis.getComputedStyle(stripOf(container)).animation,
      ).toContain("windowClosing");
      // The group's middle is (600, 350), 300 below the strip's top.
      expect(stripOf(container)).toHaveStyle({
        transformOrigin: "500px 300px",
      });
    });

    // A tab switch only fades the windows, and a new tab opens out on the
    // strip; the strip stays.
    it.each(["opening-tab", "revealing"] as const)(
      "stays put while its open window is %s",
      (motion) => {
        const { played, settler } = recordedSettles();
        const { container, rerender } = renderOnDesk(
          <TabStrip {...stripProps} motion={motion} settler={settler} />,
        );
        rerender(
          <TabStrip
            {...stripProps}
            box={{ ...BOX, x: 50 }}
            end={{ ...END, x: 530 }}
            frame={{ ...FRAME, x: 50 }}
            motion={motion}
            settler={settler}
          />,
        );

        expect(globalThis.getComputedStyle(stripOf(container)).animation).toBe(
          "",
        );
        expect(played).toStrictEqual([{ scaleX: 1, scaleY: 1, x: 50, y: 0 }]);
      },
    );

    it("eases into a new box on the windows' timing", () => {
      const { played, settler } = recordedSettles();
      const { rerender } = renderOnDesk(
        <TabStrip {...stripProps} settler={settler} />,
      );

      rerender(
        <TabStrip
          {...stripProps}
          box={{ ...BOX, x: 50 }}
          end={{ ...END, x: 530 }}
          frame={{ ...FRAME, x: 50 }}
          settler={settler}
        />,
      );

      expect(played).toStrictEqual([{ scaleX: 1, scaleY: 1, x: 50, y: 0 }]);
    });

    // A tab switch inside a nested group hands both strips to new elements,
    // since the outer tab is named after the nested group's open window.
    it("takes over from its own group's strip, not the one around it", () => {
      const { played, settler } = recordedSettles();
      const inner = { ...BOX, width: 500, y: 90 };
      const strips = (open: string) => (
        <SettleHandoffs>
          <TabStrip
            {...stripProps}
            box={inner}
            group={{
              moves: { id: open, up: 1 },
              node: { id: open, up: 1 },
              wells: 1,
              windows: ["b", "c"],
            }}
            key={`inner-${open}`}
            nested
            settler={settler}
          />
          <TabStrip
            {...stripProps}
            group={{
              moves: { id: open, up: 2 },
              node: { id: open, up: 2 },
              wells: 0,
              windows: ["a", "b", "c"],
            }}
            key={`outer-${open}`}
            settler={settler}
          />
        </SettleHandoffs>
      );
      const { rerender } = renderOnDesk(strips("b"));

      rerender(strips("c"));

      expect(played).toStrictEqual([
        { scaleX: 1, scaleY: 1, x: 0, y: 0 },
        { scaleX: 1, scaleY: 1, x: 0, y: 0 },
      ]);
    });

    // A window moved out of a nested tab group draws the outer strip next,
    // which must not fly out of the well.
    it("takes over at its new depth when its window changes group", () => {
      const { played, settler } = recordedSettles();
      const inner = { ...BOX, width: 500, y: 90 };
      const { rerender } = renderOnDesk(
        <SettleHandoffs>
          <TabStrip
            {...stripProps}
            box={inner}
            group={{
              moves: { id: "c", up: 1 },
              node: { id: "c", up: 1 },
              wells: 1,
              windows: ["b", "c"],
            }}
            key="c"
            nested
            settler={settler}
          />
          <TabStrip
            {...stripProps}
            group={{
              moves: { id: "c", up: 2 },
              node: { id: "c", up: 2 },
              wells: 0,
              windows: ["a", "b", "c"],
            }}
            key="tab"
            settler={settler}
          />
        </SettleHandoffs>,
      );

      rerender(
        <SettleHandoffs>
          <TabStrip
            {...stripProps}
            group={{
              moves: { id: "c", up: 1 },
              node: { id: "c", up: 1 },
              wells: 0,
              windows: ["a", "b", "c"],
            }}
            key="c"
            settler={settler}
          />
        </SettleHandoffs>,
      );

      expect(played).toStrictEqual([{ scaleX: 1, scaleY: 1, x: 0, y: 0 }]);
    });

    // The joining window opens and draws the group's strip next. Easing from
    // its old strip's box would leave the group without a strip meanwhile.
    it.each([
      ["after", ["a", "b", "c"]],
      ["before", ["c", "a", "b"]],
    ])(
      "takes over from the strip of a group its window joins %s its tabs",
      (_, windows) => {
        const { played, settler } = recordedSettles();
        const { rerender } = renderOnDesk(
          <SettleHandoffs>
            <TabStrip
              {...stripProps}
              group={{
                moves: { id: "a", up: 1 },
                node: { id: "a", up: 1 },
                wells: 0,
                windows: ["a", "b"],
              }}
              key="a"
              settler={settler}
            />
            <TabStrip
              {...stripProps}
              box={{ ...BOX, y: 700 }}
              frame={{ ...FRAME, y: 700 }}
              group={{
                moves: { id: "c", up: 1 },
                node: { id: "c", up: 1 },
                wells: 0,
                windows: ["c"],
              }}
              key="c"
              settler={settler}
            />
          </SettleHandoffs>,
        );

        rerender(
          <SettleHandoffs>
            <TabStrip
              {...stripProps}
              group={{
                moves: { id: "c", up: 1 },
                node: { id: "c", up: 1 },
                wells: 0,
                windows,
              }}
              key="c"
              settler={settler}
            />
          </SettleHandoffs>,
        );

        expect(played).toStrictEqual([{ scaleX: 1, scaleY: 1, x: 0, y: 0 }]);
      },
    );

    // A dragged float's strip would trail the pointer.
    it("follows its group exactly while the group is dragged", () => {
      const { played, settler } = recordedSettles();
      const { rerender } = renderOnDesk(
        <TabStrip {...stripProps} dragging settler={settler} />,
      );

      rerender(
        <TabStrip
          {...stripProps}
          box={{ ...BOX, x: 50 }}
          dragging
          end={{ ...END, x: 530 }}
          frame={{ ...FRAME, x: 50 }}
          settler={settler}
        />,
      );

      expect(played).toStrictEqual([undefined]);
    });

    it("takes no pointer or keyboard while its group leaves", () => {
      const { container } = renderOnDesk(
        <TabStrip {...stripProps} motion="closing" />,
      );

      expect(stripOf(container)).toHaveAttribute("inert");
    });
  });

  describe("its end", () => {
    it("offers a new tab just past the last tab", async () => {
      const added = new Promise<void>((resolve) => {
        const { container } = renderOnDesk(
          <TabStrip {...stripProps} onNewTab={resolve} />,
        );
        expect(partOf(container, "[data-after-tabs]")).toHaveStyle({
          insetInlineStart: "480px",
        });
      });
      fireEvent.click(screen.getByRole("button", { name: "New tab" }));
      await added;
    });

    it("marks off the new-tab button from a hidden last tab", () => {
      expect(
        partOf(
          renderOnDesk(<TabStrip {...stripProps} endDivided />).container,
          "[data-after-tabs]",
        ),
      ).toHaveAttribute("data-divided");
      expect(
        partOf(
          renderOnDesk(<TabStrip {...stripProps} />).container,
          "[data-after-tabs]",
        ),
      ).not.toHaveAttribute("data-divided");
    });

    it("centers the new-tab button level with the group buttons", () => {
      const { container, getByRole } = renderOnDesk(
        <TabStrip {...stripProps} />,
      );
      const newTab = globalThis.getComputedStyle(
        partOf(container, "[data-after-tabs]"),
      );
      const buttons = globalThis.getComputedStyle(
        parentOf(getByRole("button", { name: "Float group" })),
      );

      expect(newTab.alignItems).toBe("center");
      expect([newTab.insetBlockStart, newTab.insetBlockEnd]).toStrictEqual([
        buttons.insetBlockStart,
        buttons.insetBlockEnd,
      ]);
    });

    // As a tab in its slot; see `tabSlotStyles` in `TitleBar`.
    it("spaces the after-tabs controls from the last tab as tabs are spaced", () => {
      const { className } = partOf(
        renderOnDesk(<TabStrip {...stripProps} />).container,
        "[data-after-tabs]",
      );

      expect(className).toContain(css({ paddingInlineStart: "tabGap" }));
      expect(className).toContain(
        css({
          "&[data-divided]::before": {
            insetInlineStart: "calc({spacing.tabGap} / 2)",
          },
        }),
      );
      expect(className).toContain(
        css({
          "&[data-divided]::before": {
            insetBlockEnd: "calc({spacing.1} + {spacing.tabInset})",
          },
        }),
      );
      expect(className).toContain(
        css({ insetBlockEnd: "calc(1px + {spacing.tabInset})" }),
      );
    });

    it("holds the handle that drags the whole group", () => {
      const { container } = renderOnDesk(<TabStrip {...stripProps} />);

      expect(partOf(container, "[data-group-handle]")).toHaveStyle({
        inlineSize: "520px",
        insetInlineStart: "480px",
      });
    });

    it("floats the whole group", async () => {
      await new Promise<void>((resolve) => {
        const { getByRole } = renderOnDesk(
          <TabStrip {...stripProps} onFloat={resolve} />,
        );
        fireEvent.click(getByRole("button", { name: "Float group" }));
      });
    });

    it("fills the screen with the whole group", async () => {
      await new Promise<void>((resolve) => {
        const { getByRole } = renderOnDesk(
          <TabStrip {...stripProps} onFullscreen={resolve} />,
        );
        fireEvent.click(getByRole("button", { name: "Maximize group" }));
      });
    });

    it("offers to tile a floating group and give a fullscreen one back", () => {
      const { queryByRole } = renderOnDesk(
        <TabStrip {...stripProps} float={FLOAT} fullscreen />,
      );

      expect(queryByRole("button", { name: "Tile group" })).not.toBeNull();
      expect(queryByRole("button", { name: "Restore group" })).not.toBeNull();
    });

    // Level with the tabs, which `tabInset` lifts off the strip's bottom line.
    it("sits its end controls level with the tabs whatever the tab inset", () => {
      const { getByRole } = renderOnDesk(<TabStrip {...stripProps} />);

      expect(
        getByRole("button", { name: "Float group" }).parentElement?.className,
      ).toContain(css({ insetBlockEnd: "calc(1px + {spacing.tabInset})" }));
    });

    it("shows the config's controls in place of manganese's", () => {
      const { queryByRole } = renderOnDesk(
        <TitleControlsContext
          value={titleControlsOf(undefined, {
            afterTabs: [<Pin key="pin" />],
            end: [],
          })}
        >
          <TabStrip {...stripProps} />
        </TitleControlsContext>,
      );

      expect(queryByRole("button", { name: "Pin" })).not.toBeNull();
      expect(queryByRole("button", { name: "New tab" })).toBeNull();
      expect(queryByRole("button", { name: "Float group" })).toBeNull();
    });

    it("hands its controls the group they act on", async () => {
      await new Promise<void>((resolve) => {
        const { getByRole } = renderOnDesk(
          <TitleControlsContext
            value={titleControlsOf(undefined, { end: [<Pin key="pin" />] })}
          >
            <TabStrip {...stripProps} onFullscreen={resolve} />
          </TitleControlsContext>,
        );
        fireEvent.click(getByRole("button", { name: "Pin" }));
      });
    });

    it("runs the command its new-tab button names, rather than open the launcher", async () => {
      const args = await new Promise<readonly string[]>((resolve) => {
        const { getByRole } = renderOnDesk(
          <TitleControlsContext
            value={titleControlsOf(undefined, {
              afterTabs: [
                <NewTabButton
                  key="term"
                  label="New terminal"
                  run={["exec", "foot"]}
                />,
              ],
            })}
          >
            <TabStrip {...stripProps} onRun={resolve} />
          </TitleControlsContext>,
        );
        fireEvent.click(getByRole("button", { name: "New terminal" }));
      });

      expect(args).toEqual(["exec", "foot"]);
    });

    // A stack's bars span the strip.
    it("is not there in a stack", () => {
      const { container, queryByRole } = renderOnDesk(
        <TabStrip {...stripProps} end={undefined} />,
      );

      expect(container.querySelector("[data-group-handle]")).toBeNull();
      expect(queryByRole("button", { name: "New tab" })).toBeNull();
      expect(queryByRole("button", { name: "Float group" })).toBeNull();
    });
  });
});

/** A control of the config's own, which fills the screen with the group. */
const Pin = () => {
  const { toggleFullscreen } = useTabRail();
  return (
    <button onClick={toggleFullscreen} type="button">
      Pin
    </button>
  );
};

import { afterEach, describe, expect, it } from "bun:test";
import { APP_KEY_DELIVERED_EVENT } from "@domicile-desktop/sdk/app-element";
import { WEBVIEW_KEY_DELIVERED_EVENT } from "@domicile-desktop/sdk/webview-element";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { Popover } from "@domicile-desktop/sdk-component-library/Popover";
import {
  drawAt,
  drawPopups,
  popupLeft,
  undrawPopups,
} from "@domicile-desktop/test-support/popup-layout";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useContext } from "react";
import { seenStyles } from "./overview/seen-styles";
import type { Seen } from "./overview/sight";
import type { Point } from "./settle";
import { SlidingScreen } from "./sliding-screen";
import type { Travel } from "./travel";
import { WindowFrame } from "./WindowFrame";
import type { WindowMotion } from "./window-motion";
import { clippedAlong } from "./window-styles";

/** A part at the desktop's corner that clips itself as a switch slides it. */
const SlidingPart = () => (
  <button
    style={clippedAlong(useContext(SlidingScreen), {
      height: 100,
      width: 100,
      x: 0,
      y: 0,
    })}
    type="button"
  >
    sliding part
  </button>
);

const noHover = () => {
  // Nothing in the case moves the pointer into the window.
};

const noReach = () => {
  // Nothing in the case presses the window.
};

/** A hidden workspace's window while the overview is shut. */
const RESTING: Seen = {
  arriving: undefined,
  fading: false,
  resting: true,
  shut: true,
  view: { scale: 1, x: 3000, y: 0 },
};

/** Selects a resting window's box by the classes only it has. */
const restingClass = (): string => {
  const others = new Set(seenStyles({ resting: false }).split(" "));
  return seenStyles({ resting: true })
    .split(" ")
    .filter((name) => !others.has(name))
    .map((name) => CSS.escape(name))
    .join(".");
};

/** The same window as the overview opens and shows it. */
const SHOWN: Seen = {
  arriving: { scale: 1, x: 3000, y: 0 },
  fading: false,
  shut: true,
  view: { scale: 0.1, x: 400, y: 50 },
};

describe("WindowFrame", () => {
  afterEach(undrawPopups);

  it("keeps popups opened in the window inside its frame", async () => {
    render(
      <WindowFrame
        depth={0}
        fillsScreen={false}
        frame={{ height: 800, width: 400, x: 0, y: 0 }}
        motion="resting"
        onHover={noHover}
        onReach={noReach}
        revealedFrom={undefined}
        rewound={0}
        screen={undefined}
        seen={undefined}
        travel={undefined}
      >
        <Popover trigger={<Button>Site settings</Button>}>Body</Popover>
      </WindowFrame>,
    );
    const trigger = screen.getByRole("button", { name: "Site settings" });
    drawAt(trigger, { height: 28, width: 28, x: 360, y: 40 });
    drawPopups("dialog", { height: 100, width: 300 });

    await userEvent.click(trigger);

    await waitFor(() => {
      expect(popupLeft("dialog") + 300).toBeLessThanOrEqual(400);
    });
  });

  it("reports where the pointer crossed into any part of the window", () => {
    // `usePointerWarp` needs the position to tell a pointer move from a
    // window appearing under the pointer.
    const crossed: (readonly [number, number])[] = [];
    render(
      <WindowFrame
        depth={0}
        fillsScreen={false}
        frame={undefined}
        motion="resting"
        onHover={(at) => {
          crossed.push(at);
        }}
        onReach={noReach}
        revealedFrom={undefined}
        rewound={0}
        screen={undefined}
        seen={undefined}
        travel={undefined}
      >
        <button type="button">part</button>
      </WindowFrame>,
    );

    fireEvent.pointerOver(screen.getByRole("button"), {
      clientX: 640,
      clientY: 400,
    });

    expect(crossed).toStrictEqual([[640, 400]]);
  });

  it("reports a press on any part of the window", () => {
    // Even in the active window: focus follows the cursor, but only a press
    // raises a window.
    const reached: string[] = [];
    render(
      <WindowFrame
        depth={0}
        fillsScreen={false}
        frame={undefined}
        motion="resting"
        onHover={noHover}
        onReach={() => {
          reached.push("reach");
        }}
        revealedFrom={undefined}
        rewound={0}
        screen={undefined}
        seen={undefined}
        travel={undefined}
      >
        <button type="button">part</button>
      </WindowFrame>,
    );

    fireEvent.pointerDown(screen.getByRole("button"));

    expect(reached).toStrictEqual(["reach"]);
  });

  describe("on a screen", () => {
    const SCREEN = { height: 800, width: 1280, x: 0, y: 100 };
    const styleOf = (
      motion: WindowMotion = "resting",
      seen: Seen | undefined = undefined,
      fillsScreen = false,
      revealedFrom: Point | undefined = undefined,
      travel: Travel | undefined = undefined,
    ) => {
      render(
        <WindowFrame
          depth={2}
          fillsScreen={fillsScreen}
          frame={{ height: 400, width: 600, x: 40, y: 300 }}
          motion={motion}
          onHover={noHover}
          onReach={noReach}
          revealedFrom={revealedFrom}
          rewound={0}
          screen={SCREEN}
          seen={seen}
          travel={travel}
        >
          <button type="button">part</button>
        </WindowFrame>,
      );
      const moved = screen.getByRole("button").parentElement;
      return { moved: moved?.style, wrapper: moved?.parentElement?.style };
    };

    // A tab's contents carry an edge while they grow or shrink (see
    // `movingStyles`), whose shadow would spill onto the next display.
    it("takes the edge off a moving tab that fills its screen", () => {
      expect(
        styleOf("resting", undefined, true).wrapper?.getPropertyValue(
          "--tab-edge",
        ),
      ).toBe("none");
    });

    // A tab switch slides the revealed tab's contents a short way in from
    // its tab's side of the tab it hid.
    it("slides a revealed tab in from its tab's side", () => {
      const { wrapper } = styleOf("revealing", undefined, false, {
        x: -1,
        y: 0,
      });

      expect([
        wrapper?.getPropertyValue("--tab-slide-x"),
        wrapper?.getPropertyValue("--tab-slide-y"),
      ]).toStrictEqual(["-1", "0"]);
    });

    // The slide stays inside the tab group rather than spilling past its edge.
    it("clips a revealed tab to its frame", () => {
      expect(
        styleOf("revealing", undefined, false, { x: -1, y: 0 }).wrapper?.clip,
      ).toBe("rect(300px, 640px, 700px, 40px)");
    });

    // A dialog grows out of the window it is for; a window sent away flies
    // into its workspace's chip.
    it("gives its parts the window's travel", () => {
      const { wrapper } = styleOf("opening", undefined, false, undefined, {
        scale: 0.5,
        x: -40,
        y: 30,
      });

      expect([
        wrapper?.getPropertyValue("--travel-x"),
        wrapper?.getPropertyValue("--travel-y"),
        wrapper?.getPropertyValue("--travel-scale"),
      ]).toStrictEqual(["-40px", "30px", "0.5"]);
    });

    it("slides its parts the width of the screen", () => {
      // A workspace switch slides by the width of the window's screen.
      expect(styleOf().wrapper?.getPropertyValue("--workspace-width")).toBe(
        "1280px",
      );
    });

    it("lifts its parts far enough to clear the top of the screen while the scratchpad slides it", () => {
      // The scratchpad slides a window up off the screen and back down.
      expect(styleOf("dropping").wrapper?.getPropertyValue("--lift")).toBe(
        "600px",
      );
    });

    it("shows its parts through their overview tile, at their depth", () => {
      const { moved, wrapper } = styleOf("resting", {
        arriving: undefined,
        fading: false,
        shut: false,
        view: { scale: 0.5, x: 10, y: 20 },
      });

      expect(moved?.getPropertyValue("--overview-to")).toBe(
        "matrix(0.5, 0, 0, 0.5, 10, 20)",
      );
      expect(wrapper?.zIndex).toBe("2");
    });

    it("clips its parts to their screen both outside and inside what moves them, so they stay on their own monitor and in their tile", () => {
      const { moved, wrapper } = styleOf("resting", {
        arriving: { scale: 1, x: 1280, y: 0 },
        fading: false,
        shut: false,
        view: { scale: 0.5, x: 10, y: 20 },
      });

      expect(wrapper?.clip).toBe("rect(100px, 1280px, 900px, 0px)");
      expect(moved?.clip).toBe("rect(100px, 1280px, 900px, 0px)");
    });
  });

  describe("its parts' own clip", () => {
    const clipOf = (motion: WindowMotion) => {
      render(
        <WindowFrame
          depth={0}
          fillsScreen={false}
          frame={{ height: 400, width: 600, x: 40, y: 300 }}
          motion={motion}
          onHover={noHover}
          onReach={noReach}
          revealedFrom={undefined}
          rewound={0}
          screen={{ height: 800, width: 1280, x: 0, y: 100 }}
          seen={undefined}
          travel={undefined}
        >
          <SlidingPart />
        </WindowFrame>,
      );
      return screen.getByRole("button", { name: "sliding part" }).style.clip;
    };

    // A float hanging off the screen would slide into view beside its
    // workspace.
    it("clips each part to its workspace while a switch slides it", () => {
      expect(clipOf("leaving-to-start")).toBe(
        "rect(100px, 1280px, 900px, 0px)",
      );
    });

    it("leaves each part unclipped at rest", () => {
      expect(clipOf("resting")).toBe("");
    });
  });

  it("reports a key reaching either kind of window as a reach", () => {
    // Typing in a window ends a selection around it, as a click does.
    let reaches = 0;
    render(
      <WindowFrame
        depth={0}
        fillsScreen={false}
        frame={undefined}
        motion="resting"
        onHover={noHover}
        onReach={() => {
          reaches += 1;
        }}
        revealedFrom={undefined}
        rewound={0}
        screen={undefined}
        seen={undefined}
        travel={undefined}
      >
        <button type="button">part</button>
      </WindowFrame>,
    );

    for (const type of [APP_KEY_DELIVERED_EVENT, WEBVIEW_KEY_DELIVERED_EVENT]) {
      screen
        .getByRole("button")
        .dispatchEvent(new Event(type, { bubbles: true }));
    }

    expect(reaches).toBe(2);
  });

  it("keeps a resting window's pages hidden, as on any hidden workspace", () => {
    // Laid out for the overview to open on, not drawn; a page with no layout
    // box is hidden and idle.
    const { container } = render(
      <WindowFrame
        depth={0}
        fillsScreen={false}
        frame={{ height: 800, width: 400, x: 0, y: 0 }}
        motion="resting"
        onHover={noHover}
        onReach={noReach}
        revealedFrom={undefined}
        rewound={0}
        screen={{ height: 1080, width: 1920, x: 0, y: 0 }}
        seen={RESTING}
        travel={undefined}
      >
        <webview />
        <app app-id="kitty" />
      </WindowFrame>,
    );
    // The rules themselves are `seenStyles`'s `resting`: see its tests.
    expect(
      container
        .querySelector(`.${restingClass()}`)
        ?.getAttribute("aria-hidden"),
    ).toBe("true");
    expect(
      container
        .querySelector(`.${restingClass()}`)
        ?.contains(container.querySelector("webview")),
    ).toBe(true);
    expect(
      container
        .querySelector(`.${restingClass()}`)
        ?.contains(container.querySelector("app")),
    ).toBe(true);
  });

  it("shows a resting window's pages once the overview sees it", () => {
    const { container } = render(
      <WindowFrame
        depth={0}
        fillsScreen={false}
        frame={{ height: 800, width: 400, x: 0, y: 0 }}
        motion="resting"
        onHover={noHover}
        onReach={noReach}
        revealedFrom={undefined}
        rewound={0}
        screen={{ height: 1080, width: 1920, x: 0, y: 0 }}
        seen={SHOWN}
        travel={undefined}
      >
        <webview />
      </WindowFrame>,
    );

    expect(container.querySelector(`.${restingClass()}`)).toBeNull();
  });
});

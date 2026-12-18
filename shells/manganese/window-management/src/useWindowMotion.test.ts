import { describe, expect, it } from "bun:test";
import {
  SPRINGS,
  turnedBack,
} from "@domicile-desktop/sdk-component-library/springs";
import { act, renderHook } from "@testing-library/react";

import { token } from "../styled-system/tokens";
import type { Placement } from "./placement";
import { leaving, TILED } from "./placement";
import type { Shown } from "./shown";
import { Layout } from "./tree/node";
import { useWindowMotion } from "./useWindowMotion";
import { ShellWindow } from "./window";
import type { WindowMotion } from "./window-motion";

const TERMINAL = ShellWindow.App("term", "kitty");
const EDITOR = ShellWindow.App("nvim", "nvim");

const placementOf = (id: string): Placement => ({
  bar: { height: 30, width: 1200, x: 0, y: 32 },
  bare: false,
  behind: undefined,
  depth: 0,
  frame: { height: 800, width: 1200, x: 0, y: 32 },
  id,
  selected: false,
  soleTab: false,
  strip: undefined,
  surface: { height: 770, width: 1200, x: 0, y: 62 },
  tabbed: undefined,
});

/** A desk with one screen: its workspace, open windows and shown windows. */
const desktop = (
  current: string,
  windows: readonly ShellWindow[],
  showing: readonly ShellWindow[] = windows,
): Shown => ({
  activeId: showing[0]?.id,
  current,
  overview: false,
  placements: showing.map(({ id }) => placementOf(id)),
  scratchpad: [],
  shut: [],
  tabs: [],
  windows,
});

/** The screen most cases use. */
const SCREEN = "screen";

const showing = (shown: Shown) =>
  renderHook((next: Shown) => useWindowMotion({ [SCREEN]: next }), {
    initialProps: shown,
  });

/** A desk of several screens, each showing its own workspace. */
const showingDesk = (desk: Readonly<Record<string, Shown>>) =>
  renderHook((next: Readonly<Record<string, Shown>>) => useWindowMotion(next), {
    initialProps: desk,
  });

/** Like {@link showing}, with a clock the test sets. */
const clocked = (shown: Shown) => {
  const clock = { now: 0 };
  const hook = renderHook(
    (next: Shown) => useWindowMotion({ [SCREEN]: next }, () => clock.now),
    { initialProps: shown },
  );
  return { ...hook, clock };
};

const drawnOf = (
  result: { current: ReturnType<typeof useWindowMotion> },
  id: string,
) => result.current.drawn.find((drawn) => drawn.window.id === id);

const motionOf = (
  result: { current: ReturnType<typeof useWindowMotion> },
  id: string,
): WindowMotion | undefined =>
  result.current.drawn.find((drawn) => drawn.window.id === id)?.motion;

const crossingOf = (
  result: { current: ReturnType<typeof useWindowMotion> },
  id: string,
): boolean | undefined =>
  result.current.drawn.find((drawn) => drawn.window.id === id)?.crossing;

describe("useWindowMotion", () => {
  describe("a window that has opened", () => {
    it("grows in", () => {
      const { rerender, result } = showing(desktop("1", [TERMINAL]));

      act(() => {
        rerender(desktop("1", [TERMINAL, EDITOR]));
      });

      expect(motionOf(result, EDITOR.id)).toBe("opening");
    });

    it("is done when it says it has grown in", () => {
      const { rerender, result } = showing(desktop("1", [TERMINAL]));
      act(() => {
        rerender(desktop("1", [TERMINAL, EDITOR]));
      });

      act(() => {
        result.current.onPlayedOut(EDITOR.id, "opening", SCREEN, "contents");
      });

      expect(motionOf(result, EDITOR.id)).toBe("resting");
    });

    // A window coming back into view (from behind a tab or another workspace)
    // must not play the opening animation, or every switch would look like many
    // windows opening.
    it("is not what a window merely coming back into view does", () => {
      const { rerender, result } = showing(
        desktop("1", [TERMINAL, EDITOR], [TERMINAL]),
      );

      act(() => {
        rerender(desktop("1", [TERMINAL, EDITOR]));
      });

      expect(motionOf(result, EDITOR.id)).toBe("resting");
    });

    // A background app's window, such as Messages', is open all along but
    // shut until shown.
    it("plays when a shut window is shown", () => {
      const { rerender, result } = showing({
        ...desktop("1", [TERMINAL, EDITOR], [TERMINAL]),
        shut: [EDITOR.id],
      });

      act(() => {
        rerender(desktop("1", [TERMINAL, EDITOR]));
      });

      expect(motionOf(result, EDITOR.id)).toBe("opening");
    });
  });

  describe("a window that has closed", () => {
    it("goes on being drawn, shrinking away from the box it had", () => {
      const { rerender, result } = showing(desktop("1", [TERMINAL, EDITOR]));

      act(() => {
        rerender(desktop("1", [TERMINAL]));
      });

      expect(
        result.current.drawn.find((drawn) => drawn.window.id === EDITOR.id),
      ).toMatchObject({
        motion: "closing",
        // At its old box, above the windows moving into it.
        placement: { ...placementOf(EDITOR.id), depth: leaving(TILED) },
      });
    });

    it("is let go of when it says it has gone", () => {
      const { rerender, result } = showing(desktop("1", [TERMINAL, EDITOR]));
      act(() => {
        rerender(desktop("1", [TERMINAL]));
      });

      act(() => {
        result.current.onPlayedOut(EDITOR.id, "closing", SCREEN, "contents");
      });

      expect(motionOf(result, EDITOR.id)).toBeUndefined();
    });

    // A background app's window, such as Messages', stays open when shut.
    describe("by being shut", () => {
      const shutting = () => {
        const shown = showing(desktop("1", [TERMINAL, EDITOR]));
        act(() => {
          shown.rerender({
            ...desktop("1", [TERMINAL, EDITOR], [TERMINAL]),
            shut: [EDITOR.id],
          });
        });
        return shown;
      };

      it("shrinks away from the box it had", () => {
        const { result } = shutting();

        expect(drawnOf(result, EDITOR.id)).toMatchObject({
          motion: "closing",
          placement: { ...placementOf(EDITOR.id), depth: leaving(TILED) },
        });
      });

      it("is hidden when it says it has gone", () => {
        const { result } = shutting();

        act(() => {
          result.current.onPlayedOut(EDITOR.id, "closing", SCREEN, "contents");
        });

        expect(drawnOf(result, EDITOR.id)).toMatchObject({
          motion: "resting",
          placement: undefined,
        });
      });
    });
  });

  // Sent to the scratchpad or to a workspace no screen shows. It stays open,
  // so it stays in the window list.
  describe("a window sent off the screen", () => {
    const drawnOf = (
      result: { current: ReturnType<typeof useWindowMotion> },
      id: string,
    ) => result.current.drawn.find((drawn) => drawn.window.id === id);

    it("shrinks away from the box it had", () => {
      const { rerender, result } = showing(desktop("1", [TERMINAL, EDITOR]));

      act(() => {
        rerender(desktop("1", [TERMINAL, EDITOR], [TERMINAL]));
      });

      expect(drawnOf(result, EDITOR.id)).toMatchObject({
        motion: "sending",
        // At its old box, above the windows moving into it.
        placement: { ...placementOf(EDITOR.id), depth: leaving(TILED) },
      });
    });

    it("is hidden when it says it has gone", () => {
      const { rerender, result } = showing(desktop("1", [TERMINAL, EDITOR]));
      act(() => {
        rerender(desktop("1", [TERMINAL, EDITOR], [TERMINAL]));
      });

      act(() => {
        result.current.onPlayedOut(EDITOR.id, "sending", SCREEN, "contents");
      });

      expect(drawnOf(result, EDITOR.id)).toMatchObject({
        motion: "resting",
        placement: undefined,
      });
    });

    it("leaves from its new box when shown and sent again", () => {
      const moved = (placement: Placement): Placement => ({
        ...placement,
        frame: { ...placement.frame, x: 600 },
      });
      const { rerender, result } = showing(desktop("1", [TERMINAL, EDITOR]));
      act(() => {
        rerender(desktop("1", [TERMINAL, EDITOR], [TERMINAL]));
      });
      const shownAgain = desktop("1", [TERMINAL, EDITOR]);
      act(() => {
        rerender({
          ...shownAgain,
          placements: shownAgain.placements.map(moved),
        });
      });
      expect(motionOf(result, EDITOR.id)).toBe("resting");

      act(() => {
        rerender(desktop("1", [TERMINAL, EDITOR], [TERMINAL]));
      });

      expect(drawnOf(result, EDITOR.id)).toMatchObject({
        motion: "sending",
        placement: { ...moved(placementOf(EDITOR.id)), depth: leaving(TILED) },
      });
    });

    // A tab switch hid the group holding it. The window stays on the
    // workspace, so it is hidden as a tab is, not sent off.
    describe("hidden in a group behind a tab", () => {
      const MAIL = ShellWindow.App("mail", "mail");
      const windows = [TERMINAL, EDITOR, MAIL];
      const strip = {
        area: { height: 830, width: 1200, x: 0, y: 32 },
        at: 0,
        box: { height: 30, width: 1200, x: 0, y: 32 },
        divided: false,
        end: undefined,
        endDivided: false,
        group: {
          moves: { id: MAIL.id, up: 1 },
          node: { id: MAIL.id, up: 1 },
          wells: 0,
          windows: windows.map(({ id }) => id),
        },
        nested: false,
        open: true,
        tabs: 2,
      };
      const nestedShown = desktop("1", windows, [TERMINAL, EDITOR]);

      it("is not sent off when a window's tab is shown", () => {
        const { rerender, result } = showing(nestedShown);

        act(() => {
          rerender({
            ...desktop("1", windows, [MAIL]),
            placements: [{ ...placementOf(MAIL.id), strip }],
          });
        });

        expect(motionOf(result, TERMINAL.id)).toBe("resting");
        expect(motionOf(result, EDITOR.id)).toBe("resting");
      });

      it("is not sent off when another group's tab is shown", () => {
        const { rerender, result } = showing(nestedShown);

        act(() => {
          rerender({
            ...desktop("1", windows, []),
            tabs: [
              {
                active: true,
                depth: 0,
                group: Layout.SplitH,
                id: MAIL.id,
                node: { id: MAIL.id, up: 1 },
                rect: strip.box,
                selected: false,
                strip,
                tabbed: Layout.Tabbed,
                well: placementOf(MAIL.id).frame,
                windows: [MAIL.id],
              },
            ],
          });
        });

        expect(motionOf(result, TERMINAL.id)).toBe("resting");
      });
    });

    describe("from a group of tabs", () => {
      const MAIL = ShellWindow.App("mail", "mail");
      /** The group's tabs: TERMINAL open, EDITOR hidden behind it. */
      const group = [TERMINAL, EDITOR];
      const stripOf = (windows: readonly ShellWindow[]) => ({
        area: { height: 830, width: 600, x: 0, y: 32 },
        at: 0,
        box: { height: 30, width: 600, x: 0, y: 32 },
        divided: false,
        end: undefined,
        endDivided: false,
        group: {
          moves: { id: TERMINAL.id, up: 1 },
          node: { id: TERMINAL.id, up: 1 },
          wells: 0,
          windows: windows.map(({ id }) => id),
        },
        nested: false,
        open: true,
        tabs: windows.length,
      });
      const tabOf = (
        id: string,
        windows: readonly ShellWindow[],
        at: number,
      ): Placement => {
        const bar = { height: 30, width: 300, x: at * 300, y: 32 };
        return {
          ...placementOf(id),
          bar,
          frame: at === 0 ? { height: 830, width: 600, x: 0, y: 32 } : bar,
          strip: { ...stripOf(windows), at, open: at === 0 },
          surface:
            at === 0 ? { height: 800, width: 600, x: 0, y: 62 } : undefined,
          tabbed: Layout.Tabbed,
        };
      };
      const desk = (tabs: readonly ShellWindow[]): Shown => ({
        ...desktop("1", [...group, MAIL], [...tabs, MAIL]),
        placements: [
          ...tabs.map(({ id }, at) => tabOf(id, tabs, at)),
          {
            ...placementOf(MAIL.id),
            frame: { height: 830, width: 600, x: 600, y: 32 },
          },
        ],
      });

      it("leaves its strip, from its whole box, when the group stays", () => {
        const { rerender, result } = showing(desk(group));

        act(() => {
          rerender(desk([EDITOR]));
        });

        expect(drawnOf(result, TERMINAL.id)).toMatchObject({
          motion: "sending-tab",
          placement: {
            depth: leaving(TILED),
            frame: tabOf(TERMINAL.id, group, 0).frame,
          },
        });
      });

      // Its contents can report after its bar; see `outlastsBar`.
      it("is let go of when its contents finish, not its bar", () => {
        const { rerender, result } = showing(desk(group));
        act(() => {
          rerender(desk([EDITOR]));
        });

        act(() => {
          result.current.onPlayedOut(TERMINAL.id, "sending-tab", SCREEN, "bar");
        });
        expect(motionOf(result, TERMINAL.id)).toBe("sending-tab");

        act(() => {
          result.current.onPlayedOut(
            TERMINAL.id,
            "sending-tab",
            SCREEN,
            "contents",
          );
        });
        expect(motionOf(result, TERMINAL.id)).toBe("resting");
      });

      // Every part scales about the group's middle, so it leaves as one.
      it("leaves with the whole group when the group is sent", () => {
        const { rerender, result } = showing(desk(group));

        act(() => {
          rerender(desk([]));
        });

        const area = stripOf(group).area;
        expect(drawnOf(result, TERMINAL.id)).toMatchObject({
          motion: "sending",
          placement: { frame: area },
        });
        expect(drawnOf(result, EDITOR.id)).toMatchObject({
          motion: "sending",
          placement: { frame: area },
        });
      });
    });
  });

  // The scratchpad is a drop-down: its windows slide up off the top of the
  // screen and back down.
  describe("the scratchpad", () => {
    const stowed: Shown = {
      ...desktop("1", [TERMINAL, EDITOR], [TERMINAL]),
      scratchpad: [EDITOR.id],
    };

    it("slides a window sent to it up off the screen", () => {
      const { rerender, result } = showing(desktop("1", [TERMINAL, EDITOR]));

      act(() => {
        rerender(stowed);
      });

      expect(
        result.current.drawn.find((drawn) => drawn.window.id === EDITOR.id),
      ).toMatchObject({
        motion: "stowing",
        placement: { ...placementOf(EDITOR.id), depth: leaving(TILED) },
      });
    });

    // It slides off whole, so it lifts by the whole window, not its tab.
    it("slides a tab sent to it up with its contents", () => {
      const tab = (placement: Placement): Placement => ({
        ...placement,
        tabbed: Layout.Tabbed,
      });
      const { rerender, result } = showing({
        ...desktop("1", [TERMINAL, EDITOR]),
        placements: [TERMINAL, EDITOR].map(({ id }) => tab(placementOf(id))),
      });

      act(() => {
        rerender({ ...stowed, placements: [tab(placementOf(TERMINAL.id))] });
      });

      expect(
        result.current.drawn.find((drawn) => drawn.window.id === EDITOR.id)
          ?.placement?.frame,
      ).toEqual(placementOf(EDITOR.id).frame);
    });

    it("hides the window once it has slid off", () => {
      const { rerender, result } = showing(desktop("1", [TERMINAL, EDITOR]));
      act(() => {
        rerender(stowed);
      });

      act(() => {
        result.current.onPlayedOut(EDITOR.id, "stowing", SCREEN, "contents");
      });

      expect(
        result.current.drawn.find((drawn) => drawn.window.id === EDITOR.id)
          ?.placement,
      ).toBeUndefined();
    });

    // Each slide goes the other's way on the same spring, so the new one
    // starts where the one it cuts short had got to.
    describe("a slide cut short by the other", () => {
      it("slides a window hidden partway down back up from where it is", () => {
        const { clock, rerender, result } = clocked(stowed);
        act(() => {
          rerender(desktop("1", [TERMINAL, EDITOR]));
        });
        clock.now = 200;

        act(() => {
          rerender(stowed);
        });

        expect(drawnOf(result, EDITOR.id)).toMatchObject({
          motion: "stowing",
          rewound: turnedBack(SPRINGS.smooth, 200),
        });
      });

      it("slides a window shown partway up back down from where it is", () => {
        const { clock, rerender, result } = clocked(
          desktop("1", [TERMINAL, EDITOR]),
        );
        act(() => {
          rerender(stowed);
        });
        clock.now = 100;

        act(() => {
          rerender(desktop("1", [TERMINAL, EDITOR]));
        });

        expect(drawnOf(result, EDITOR.id)).toMatchObject({
          motion: "dropping",
          rewound: turnedBack(SPRINGS.smooth, 100),
        });
      });

      it("starts a slide from the top when the other has finished", () => {
        const { clock, rerender, result } = clocked(stowed);
        act(() => {
          rerender(desktop("1", [TERMINAL, EDITOR]));
        });
        act(() => {
          result.current.onPlayedOut(EDITOR.id, "dropping", SCREEN, "contents");
        });
        clock.now = 200;

        act(() => {
          rerender(stowed);
        });

        expect(drawnOf(result, EDITOR.id)?.rewound).toBe(0);
      });
    });

    it("slides a window it shows down onto the screen", () => {
      const { rerender, result } = showing(stowed);

      act(() => {
        rerender(desktop("1", [TERMINAL, EDITOR]));
      });

      expect(motionOf(result, EDITOR.id)).toBe("dropping");
    });

    // Sent from a workspace no screen shows, so nothing on screen moves.
    it("slides down a window it took while nothing on screen changed", () => {
      const elsewhere = desktop("1", [TERMINAL, EDITOR], [TERMINAL]);
      const { rerender, result } = showing(elsewhere);
      act(() => {
        rerender({ ...elsewhere, scratchpad: [EDITOR.id] });
      });

      act(() => {
        rerender(desktop("1", [TERMINAL, EDITOR]));
      });

      expect(motionOf(result, EDITOR.id)).toBe("dropping");
    });

    // Hidden before it finished growing in, it never reports that it has.
    it("slides down a window sent to it while it was opening", () => {
      const { rerender, result } = showing(
        desktop("1", [TERMINAL], [TERMINAL]),
      );
      act(() => {
        rerender(desktop("1", [TERMINAL, EDITOR]));
      });
      act(() => {
        rerender(stowed);
      });

      act(() => {
        rerender(desktop("1", [TERMINAL, EDITOR]));
      });

      expect(motionOf(result, EDITOR.id)).toBe("dropping");
    });

    it("is done showing it when it says it has slid down", () => {
      const { rerender, result } = showing(stowed);
      act(() => {
        rerender(desktop("1", [TERMINAL, EDITOR]));
      });

      act(() => {
        result.current.onPlayedOut(EDITOR.id, "dropping", SCREEN, "contents");
      });

      expect(motionOf(result, EDITOR.id)).toBe("resting");
    });
  });

  // A new tab opens within its strip. Its contents fade in over the tab it
  // replaces instead of growing.
  describe("a tab that has opened", () => {
    const tabs = (windows: readonly ShellWindow[]): Shown => ({
      ...desktop("1", windows),
      placements: windows.map(({ id }) => ({
        ...placementOf(id),
        tabbed: Layout.Tabbed,
      })),
    });

    it("opens out rather than growing in", () => {
      const { rerender, result } = showing(tabs([TERMINAL]));

      act(() => {
        rerender(tabs([TERMINAL, EDITOR]));
      });

      expect(motionOf(result, EDITOR.id)).toBe("opening-tab");
    });

    it("is done when it says it has opened out", () => {
      const { rerender, result } = showing(tabs([TERMINAL]));
      act(() => {
        rerender(tabs([TERMINAL, EDITOR]));
      });

      act(() => {
        result.current.onPlayedOut(
          EDITOR.id,
          "opening-tab",
          SCREEN,
          "contents",
        );
      });

      expect(motionOf(result, EDITOR.id)).toBe("resting");
    });
  });

  // A closing tab closes within its strip. If it was shown, its contents fade
  // to the replacing tab instead of shrinking.
  describe("a tab that has closed", () => {
    const tabs = (windows: readonly ShellWindow[]): Shown => ({
      ...desktop("1", windows),
      placements: windows.map(({ id }) => ({
        ...placementOf(id),
        tabbed: Layout.Tabbed,
      })),
    });

    it("closes up rather than shrinking away", () => {
      const { rerender, result } = showing(tabs([TERMINAL, EDITOR]));

      act(() => {
        rerender(tabs([TERMINAL]));
      });

      expect(motionOf(result, EDITOR.id)).toBe("closing-tab");
    });

    it("is let go of when it says it has closed up", () => {
      const { rerender, result } = showing(tabs([TERMINAL, EDITOR]));
      act(() => {
        rerender(tabs([TERMINAL]));
      });

      act(() => {
        result.current.onPlayedOut(
          EDITOR.id,
          "closing-tab",
          SCREEN,
          "contents",
        );
      });

      expect(motionOf(result, EDITOR.id)).toBeUndefined();
    });

    // Its contents fade after its bar collapses; see `movingStyles`. Ending
    // with the bar would cut the fade short and show the desktop.
    it("waits for its contents to fade, not its bar", () => {
      const { rerender, result } = showing(tabs([TERMINAL, EDITOR]));
      act(() => {
        rerender(tabs([TERMINAL]));
      });

      act(() => {
        result.current.onPlayedOut(EDITOR.id, "closing-tab", SCREEN, "bar");
      });

      expect(motionOf(result, EDITOR.id)).toBe("closing-tab");
    });

    it("is let go of with its bar when it was hidden", () => {
      const hiddenTab = (windows: readonly ShellWindow[]): Shown => ({
        ...tabs(windows),
        placements: windows.map(({ id }) => ({
          ...placementOf(id),
          bare: false,
          behind: id === EDITOR.id ? placementOf(id).surface : undefined,
          surface: id === EDITOR.id ? undefined : placementOf(id).surface,
          tabbed: Layout.Tabbed,
        })),
      });
      const { rerender, result } = showing(hiddenTab([TERMINAL, EDITOR]));
      act(() => {
        rerender(hiddenTab([TERMINAL]));
      });

      act(() => {
        result.current.onPlayedOut(EDITOR.id, "closing-tab", SCREEN, "bar");
      });

      expect(motionOf(result, EDITOR.id)).toBeUndefined();
    });
  });

  describe("a float raised over another", () => {
    const floating = (on: string, under: string): Shown => ({
      ...desktop("1", [TERMINAL, EDITOR]),
      placements: [
        { ...placementOf(on), depth: 2 },
        { ...placementOf(under), depth: 1 },
      ],
    });

    it("shuffles over the one it covered, which shuffles under it", () => {
      const { rerender, result } = showing(floating(TERMINAL.id, EDITOR.id));

      act(() => {
        rerender(floating(EDITOR.id, TERMINAL.id));
      });

      expect(
        result.current.drawn.map(({ motion, restack, window }) => [
          window.id,
          motion,
          restack?.from,
          restack?.to,
        ]),
      ).toStrictEqual([
        [TERMINAL.id, "restacking", 2, 1],
        [EDITOR.id, "restacking", 1, 2],
      ]);
    });

    // A nested group's tab lies on its float's strip, so it moves with it.
    it("shuffles the tabs of nested groups in it", () => {
      const nested = (on: string, under: string): Shown => {
        const shown = floating(on, under);
        const { bar } = placementOf(TERMINAL.id);
        return {
          ...shown,
          tabs: [
            {
              active: true,
              depth: TERMINAL.id === on ? 2 : 1,
              group: Layout.SplitH,
              id: TERMINAL.id,
              node: { id: TERMINAL.id, up: 1 },
              rect: bar,
              selected: false,
              strip: {
                area: bar,
                at: 0,
                box: bar,
                divided: false,
                end: undefined,
                endDivided: false,
                group: {
                  moves: { id: "", up: 2 },
                  node: { id: "", up: 2 },
                  wells: 0,
                  windows: [],
                },
                nested: false,
                open: true,
                tabs: 2,
              },
              tabbed: Layout.Tabbed,
              well: undefined,
              windows: [TERMINAL.id],
            },
          ],
        };
      };
      const { rerender, result } = showing(nested(TERMINAL.id, EDITOR.id));

      act(() => {
        rerender(nested(EDITOR.id, TERMINAL.id));
      });

      expect(
        result.current.tabs.map(({ motion, restack }) => [
          motion,
          restack?.from,
          restack?.to,
        ]),
      ).toStrictEqual([["restacking", 2, 1]]);
    });

    it("is done when it says it has shuffled", () => {
      const { rerender, result } = showing(floating(TERMINAL.id, EDITOR.id));
      act(() => {
        rerender(floating(EDITOR.id, TERMINAL.id));
      });

      act(() => {
        result.current.onPlayedOut(EDITOR.id, "restacking", SCREEN, "contents");
      });

      expect(motionOf(result, EDITOR.id)).toBe("resting");
      expect(motionOf(result, TERMINAL.id)).toBe("restacking");
    });

    // Browsers restart an animation only when its name changes. A window raised
    // again while shuffling, or in the frame it finished, must get the other
    // name, or it plays nothing and never reports finishing.
    it("starts over when raised back before it has finished", () => {
      const { rerender, result } = showing(floating(TERMINAL.id, EDITOR.id));
      act(() => {
        rerender(floating(EDITOR.id, TERMINAL.id));
      });

      act(() => {
        rerender(floating(TERMINAL.id, EDITOR.id));
      });

      expect(motionOf(result, TERMINAL.id)).toBe("restacking-again");
      expect(motionOf(result, EDITOR.id)).toBe("restacking-again");
    });

    it("starts over when raised back once it has finished", () => {
      const { rerender, result } = showing(floating(TERMINAL.id, EDITOR.id));
      act(() => {
        rerender(floating(EDITOR.id, TERMINAL.id));
      });
      act(() => {
        result.current.onPlayedOut(EDITOR.id, "restacking", SCREEN, "contents");
        result.current.onPlayedOut(
          TERMINAL.id,
          "restacking",
          SCREEN,
          "contents",
        );
      });

      act(() => {
        rerender(floating(TERMINAL.id, EDITOR.id));
      });
      expect(motionOf(result, TERMINAL.id)).toBe("restacking-again");

      act(() => {
        result.current.onPlayedOut(
          TERMINAL.id,
          "restacking-again",
          SCREEN,
          "contents",
        );
        result.current.onPlayedOut(
          EDITOR.id,
          "restacking-again",
          SCREEN,
          "contents",
        );
      });
      act(() => {
        rerender(floating(EDITOR.id, TERMINAL.id));
      });
      expect(motionOf(result, TERMINAL.id)).toBe("restacking");
    });
  });

  describe("a tab switch", () => {
    const tabbed = (on: ShellWindow, off: ShellWindow): Shown => ({
      ...desktop("1", [TERMINAL, EDITOR]),
      placements: [
        placementOf(on.id),
        {
          ...placementOf(off.id),
          bare: false,
          behind: placementOf(off.id).surface,
          surface: undefined,
        },
      ],
    });

    it("fades the window revealed in over the one it hides", () => {
      const { rerender, result } = showing(tabbed(TERMINAL, EDITOR));

      act(() => {
        rerender(tabbed(EDITOR, TERMINAL));
      });

      expect(motionOf(result, EDITOR.id)).toBe("revealing");
      expect(motionOf(result, TERMINAL.id)).toBe("concealing");
    });

    it("slides the revealed window in from its tab's side", () => {
      const along = (shown: Shown): Shown => ({
        ...shown,
        placements: shown.placements.map((placement) => ({
          ...placement,
          bar: {
            ...placement.bar,
            x: placement.id === EDITOR.id ? placement.bar.width : 0,
          },
        })),
      });
      const { rerender, result } = showing(along(tabbed(TERMINAL, EDITOR)));

      act(() => {
        rerender(along(tabbed(EDITOR, TERMINAL)));
      });

      expect(drawnOf(result, EDITOR.id)?.revealedFrom).toStrictEqual({
        x: 1,
        y: 0,
      });
      expect(drawnOf(result, TERMINAL.id)?.revealedFrom).toBeUndefined();
    });

    it("is done with each window when it says it has finished", () => {
      const { rerender, result } = showing(tabbed(TERMINAL, EDITOR));
      act(() => {
        rerender(tabbed(EDITOR, TERMINAL));
      });

      act(() => {
        result.current.onPlayedOut(EDITOR.id, "revealing", SCREEN, "contents");
        result.current.onPlayedOut(
          TERMINAL.id,
          "concealing",
          SCREEN,
          "contents",
        );
      });

      expect(motionOf(result, EDITOR.id)).toBe("resting");
      expect(motionOf(result, TERMINAL.id)).toBe("resting");
    });

    // A third tab revealed while the first still fades out under the second
    // would fade in over the first, which reads as it flashing back.
    it("stops drawing a hidden tab once another is hidden over it", () => {
      const MAPS = ShellWindow.App("maps", "maps");
      const group = (on: ShellWindow): Shown => ({
        ...desktop("1", [TERMINAL, EDITOR, MAPS]),
        placements: [TERMINAL, EDITOR, MAPS].map(({ id }) =>
          id === on.id
            ? placementOf(id)
            : {
                ...placementOf(id),
                behind: placementOf(id).surface,
                surface: undefined,
              },
        ),
      });
      const { rerender, result } = showing(group(MAPS));
      act(() => {
        rerender(group(EDITOR));
      });

      act(() => {
        rerender(group(TERMINAL));
      });

      expect(motionOf(result, TERMINAL.id)).toBe("revealing");
      expect(motionOf(result, EDITOR.id)).toBe("concealing");
      expect(motionOf(result, MAPS.id)).toBe("resting");
    });

    // Each gets the other name so the browser restarts it.
    it("turns back when switched back before it has finished", () => {
      const { rerender, result } = showing(tabbed(TERMINAL, EDITOR));
      act(() => {
        rerender(tabbed(EDITOR, TERMINAL));
      });

      act(() => {
        rerender(tabbed(TERMINAL, EDITOR));
      });

      expect(motionOf(result, TERMINAL.id)).toBe("revealing");
      expect(motionOf(result, EDITOR.id)).toBe("concealing");
    });
  });

  describe("a window moved to another group", () => {
    /** TERMINAL alone in its group, or moved into EDITOR's. */
    const grouped = (moved: boolean): Shown => {
      const groupOf = (id: string) => (moved ? [EDITOR.id, TERMINAL.id] : [id]);
      // The window moved in is shown over the group's.
      const hidden = (id: string) => moved && id === EDITOR.id;
      const inGroup = (id: string): Placement => ({
        ...placementOf(id),
        strip: {
          area: placementOf(id).frame,
          at: groupOf(id).indexOf(id),
          box: placementOf(id).bar,
          divided: false,
          end: undefined,
          endDivided: false,
          group: {
            moves: { id, up: groupOf(id).length === 1 ? 0 : 1 },
            node: { id, up: 1 },
            wells: 0,
            windows: groupOf(id),
          },
          nested: false,
          open: !hidden(id),
          tabs: groupOf(id).length,
        },
        surface: hidden(id) ? undefined : placementOf(id).surface,
        tabbed: Layout.Tabbed,
      });
      return {
        ...desktop("1", [TERMINAL, EDITOR]),
        placements: [inGroup(TERMINAL.id), inGroup(EDITOR.id)],
      };
    };

    it("crosses to it", () => {
      const { rerender, result } = showing(grouped(false));

      act(() => {
        rerender(grouped(true));
      });

      expect(crossingOf(result, TERMINAL.id)).toBe(true);
    });

    // A later change to the desk moves the window within its group.
    it("is done crossing once the desk changes again", () => {
      const { rerender, result } = showing(grouped(false));
      act(() => {
        rerender(grouped(true));
      });

      act(() => {
        rerender({ ...grouped(true), activeId: EDITOR.id });
      });

      expect(crossingOf(result, TERMINAL.id)).toBe(false);
    });
  });

  describe("a tab uncovered by a close", () => {
    const shownOver = (hidden: ShellWindow): Shown => ({
      ...desktop("1", [TERMINAL, EDITOR]),
      placements: [
        placementOf(TERMINAL.id),
        {
          ...placementOf(hidden.id),
          bare: false,
          behind: placementOf(hidden.id).surface,
          surface: undefined,
        },
      ],
    });

    // Its depth would otherwise ease up from the hidden tabs', letting one of
    // them show through the closing tab.
    it("holds its depth while the closed tab fades", () => {
      const { rerender, result } = showing(shownOver(EDITOR));

      act(() => {
        rerender(desktop("1", [EDITOR]));
      });

      expect(motionOf(result, EDITOR.id)).toBe("uncovering");
    });

    it("holds its depth while a tab sent away fades", () => {
      const { rerender, result } = showing(shownOver(EDITOR));

      act(() => {
        rerender(desktop("1", [TERMINAL, EDITOR], [EDITOR]));
      });

      expect(motionOf(result, TERMINAL.id)).toBe("sending");
      expect(motionOf(result, EDITOR.id)).toBe("uncovering");
    });

    it("is done when it says it has finished", () => {
      const { rerender, result } = showing(shownOver(EDITOR));
      act(() => {
        rerender(desktop("1", [EDITOR]));
      });

      act(() => {
        result.current.onPlayedOut(EDITOR.id, "uncovering", SCREEN, "contents");
      });

      expect(motionOf(result, EDITOR.id)).toBe("resting");
    });
  });

  // The overview shows every workspace in its own tile, so nothing slides,
  // shrinks or leaves: each window eases from one tile to the next.
  describe("in the overview", () => {
    const overviewing = (shown: Shown): Shown => ({ ...shown, overview: true });

    it("slides no workspace in or out", () => {
      const { rerender, result } = showing(
        overviewing(desktop("1", [TERMINAL, EDITOR], [TERMINAL])),
      );

      act(() => {
        rerender(desktop("2", [TERMINAL, EDITOR], [EDITOR]));
      });

      expect(motionOf(result, EDITOR.id)).toBe("resting");
      expect(drawnOf(result, TERMINAL.id)).toMatchObject({
        motion: "resting",
        placement: undefined,
      });
    });

    it("sends no window off its workspace", () => {
      const { rerender, result } = showing(
        overviewing(desktop("1", [TERMINAL, EDITOR])),
      );

      act(() => {
        rerender(overviewing(desktop("1", [TERMINAL, EDITOR], [TERMINAL])));
      });

      expect(drawnOf(result, EDITOR.id)).toMatchObject({
        motion: "resting",
        placement: undefined,
      });
    });
  });

  describe("a workspace switch", () => {
    it("slides the workspace arriving in from the side it was on", () => {
      const { rerender, result } = showing(
        desktop("1", [TERMINAL, EDITOR], [TERMINAL]),
      );

      act(() => {
        rerender(desktop("2", [TERMINAL, EDITOR], [EDITOR]));
      });

      expect(motionOf(result, EDITOR.id)).toBe("arriving-from-end");
    });

    it("and slides the one being left off the other way", () => {
      const { rerender, result } = showing(
        desktop("1", [TERMINAL, EDITOR], [TERMINAL]),
      );

      act(() => {
        rerender(desktop("2", [TERMINAL, EDITOR], [EDITOR]));
      });

      expect(
        result.current.drawn.find((drawn) => drawn.window.id === TERMINAL.id),
      ).toMatchObject({
        motion: "leaving-to-start",
        placement: placementOf(TERMINAL.id),
      });
    });

    it("goes the other way when the switch goes back", () => {
      const { rerender, result } = showing(
        desktop("2", [TERMINAL, EDITOR], [EDITOR]),
      );

      act(() => {
        rerender(desktop("1", [TERMINAL, EDITOR], [TERMINAL]));
      });

      expect(motionOf(result, TERMINAL.id)).toBe("arriving-from-start");
    });

    // The focused window's bar stays focused while its workspace leaves.
    it("keeps the workspace being left saying where the keyboard was", () => {
      const { rerender, result } = showing(
        desktop("1", [TERMINAL, EDITOR], [TERMINAL]),
      );

      act(() => {
        rerender(desktop("2", [TERMINAL, EDITOR], [EDITOR]));
      });

      expect(
        result.current.drawn.find((drawn) => drawn.window.id === TERMINAL.id)
          ?.focused,
      ).toBe(true);
    });

    it("is over when one of the windows says it has finished sliding", () => {
      const { rerender, result } = showing(
        desktop("1", [TERMINAL, EDITOR], [TERMINAL]),
      );
      act(() => {
        rerender(desktop("2", [TERMINAL, EDITOR], [EDITOR]));
      });

      act(() => {
        result.current.onPlayedOut(
          EDITOR.id,
          "arriving-from-end",
          SCREEN,
          "contents",
        );
      });

      expect(motionOf(result, EDITOR.id)).toBe("resting");
      expect(motionOf(result, TERMINAL.id)).toBe("resting");
    });

    // A switch back is a switch the other way, started as far in as puts
    // every window where it is on screen.
    describe("switched back before it has finished", () => {
      const BACK = turnedBack(SPRINGS.smooth, 200);
      const ON_ONE = desktop("1", [TERMINAL, EDITOR], [TERMINAL]);
      const ON_TWO = desktop("2", [TERMINAL, EDITOR], [EDITOR]);

      /** Switches to 2, and back to 1 200ms in. */
      const switchedBack = () => {
        const hook = clocked(ON_ONE);
        act(() => {
          hook.rerender(ON_TWO);
        });
        hook.clock.now = 200;
        act(() => {
          hook.rerender(ON_ONE);
        });
        return hook;
      };

      it("slides the workspace it was going to back out from where it is", () => {
        const { result } = switchedBack();

        expect(drawnOf(result, EDITOR.id)).toMatchObject({
          motion: "leaving-to-end",
          rewound: BACK,
        });
      });

      it("slides the workspace it was leaving back in from where it is", () => {
        const { result } = switchedBack();

        expect(drawnOf(result, TERMINAL.id)).toMatchObject({
          motion: "arriving-from-start",
          rewound: BACK,
          shownRewound: BACK,
        });
      });

      it("turns forward again from where it is when switched once more", () => {
        const { clock, rerender, result } = switchedBack();
        clock.now = 300;

        act(() => {
          rerender(ON_TWO);
        });

        const again = turnedBack(SPRINGS.smooth, BACK + 100);
        expect(drawnOf(result, EDITOR.id)).toMatchObject({
          motion: "arriving-from-end",
          rewound: expect.closeTo(again, 6),
        });
        expect(drawnOf(result, TERMINAL.id)).toMatchObject({
          motion: "leaving-to-start",
          rewound: expect.closeTo(again, 6),
        });
      });

      // The spring's tail barely moves: a switch back started there would
      // hold the windows still before they move.
      it("starts at once when switched back as it lands", () => {
        const length = Number.parseFloat(token("durations.springs.smooth"));
        const { clock, rerender, result } = clocked(ON_ONE);
        act(() => {
          rerender(ON_TWO);
        });
        clock.now = length * 0.8;

        act(() => {
          rerender(ON_ONE);
        });

        expect(drawnOf(result, TERMINAL.id)?.rewound).toBeLessThan(
          length * 0.05,
        );
      });

      it("slides the tabs back with their windows", () => {
        const tabbed = (shown: Shown): Shown => ({
          ...shown,
          tabs: [
            {
              active: true,
              depth: 0,
              group: Layout.SplitH,
              id: shown.activeId ?? "",
              node: { id: shown.activeId ?? "", up: 1 },
              rect: placementOf(TERMINAL.id).bar,
              selected: false,
              strip: {
                area: placementOf(TERMINAL.id).bar,
                at: 0,
                box: placementOf(TERMINAL.id).bar,
                divided: false,
                end: undefined,
                endDivided: false,
                group: {
                  moves: { id: "", up: 2 },
                  node: { id: "", up: 2 },
                  wells: 0,
                  windows: [],
                },
                nested: false,
                open: true,
                tabs: 1,
              },
              tabbed: Layout.Tabbed,
              well: undefined,
              windows: [shown.activeId ?? ""],
            },
          ],
        });
        const { clock, rerender, result } = clocked(tabbed(ON_ONE));
        act(() => {
          rerender(tabbed(ON_TWO));
        });
        clock.now = 200;

        act(() => {
          rerender(tabbed(ON_ONE));
        });

        expect(
          result.current.tabs.map(({ motion, rewound, tab }) => [
            tab.id,
            motion,
            rewound,
          ]),
        ).toStrictEqual([
          [TERMINAL.id, "arriving-from-start", BACK],
          [EDITOR.id, "leaving-to-end", BACK],
        ]);
      });

      it("is over when one of the windows says it has finished sliding", () => {
        const { result } = switchedBack();

        act(() => {
          result.current.onPlayedOut(
            EDITOR.id,
            "leaving-to-end",
            SCREEN,
            "contents",
          );
        });

        expect(motionOf(result, EDITOR.id)).toBe("resting");
        expect(motionOf(result, TERMINAL.id)).toBe("resting");
      });

      it("starts a switch after it from the beginning", () => {
        const { rerender, result } = switchedBack();
        act(() => {
          result.current.onPlayedOut(
            EDITOR.id,
            "leaving-to-end",
            SCREEN,
            "contents",
          );
        });

        act(() => {
          rerender(ON_TWO);
        });

        expect(drawnOf(result, EDITOR.id)).toMatchObject({
          motion: "arriving-from-end",
          rewound: 0,
        });
      });
    });
  });

  // The tab shown changes on the workspace sliding in, or on the one just
  // left: two key presses in quick succession.
  describe("a tab switch on a switching workspace", () => {
    const LOGS = ShellWindow.App("less", "logs");
    const ALL = [TERMINAL, EDITOR, LOGS];

    /** Workspace `current` showing tab `on` over the hidden tab `off`. */
    const tabbedOn = (
      current: string,
      on: ShellWindow,
      off: ShellWindow,
    ): Shown => ({
      ...desktop(current, ALL, []),
      activeId: on.id,
      placements: [
        placementOf(on.id),
        {
          ...placementOf(off.id),
          behind: placementOf(off.id).surface,
          surface: undefined,
        },
      ],
    });

    // Its bar has slid since the switch began; its contents were hidden, so
    // the browser starts their slide when they are drawn.
    it("slides a tab's contents in from where the switch has got to", () => {
      const { clock, rerender, result } = clocked(
        desktop("1", ALL, [TERMINAL]),
      );
      act(() => {
        rerender(tabbedOn("2", EDITOR, LOGS));
      });
      clock.now = 100;

      act(() => {
        rerender(tabbedOn("2", LOGS, EDITOR));
      });

      expect(drawnOf(result, LOGS.id)).toMatchObject({
        motion: "arriving-from-end",
        rewound: 0,
        shownRewound: 100,
      });
    });

    it("slides a window placed partway in from where the switch has got to", () => {
      const { clock, rerender, result } = clocked(
        desktop("1", ALL, [TERMINAL]),
      );
      act(() => {
        rerender(desktop("2", ALL, [EDITOR]));
      });
      clock.now = 100;

      act(() => {
        rerender(desktop("2", ALL, [EDITOR, LOGS]));
      });

      expect(drawnOf(result, LOGS.id)).toMatchObject({
        motion: "arriving-from-end",
        rewound: 100,
        shownRewound: 100,
      });
    });

    // The tab switched to has slid in with the rest.
    it("does not crossfade the tabs once the switch is over", () => {
      const { rerender, result } = showing(desktop("1", ALL, [TERMINAL]));
      act(() => {
        rerender(tabbedOn("2", EDITOR, LOGS));
      });
      act(() => {
        rerender(tabbedOn("2", LOGS, EDITOR));
      });

      act(() => {
        result.current.onPlayedOut(
          TERMINAL.id,
          "leaving-to-start",
          SCREEN,
          "contents",
        );
      });

      expect(motionOf(result, LOGS.id)).toBe("resting");
      expect(motionOf(result, EDITOR.id)).toBe("resting");
    });

    // A crossfade cut off by the switch never reports its end.
    it("leaves no crossfade to play on coming back", () => {
      const { rerender, result } = showing(tabbedOn("1", TERMINAL, EDITOR));
      act(() => {
        rerender(tabbedOn("1", EDITOR, TERMINAL));
      });
      act(() => {
        rerender(desktop("2", ALL, [LOGS]));
      });
      act(() => {
        result.current.onPlayedOut(
          LOGS.id,
          "arriving-from-end",
          SCREEN,
          "contents",
        );
      });
      act(() => {
        rerender(tabbedOn("1", EDITOR, TERMINAL));
      });

      act(() => {
        result.current.onPlayedOut(
          EDITOR.id,
          "arriving-from-start",
          SCREEN,
          "contents",
        );
      });

      expect(motionOf(result, EDITOR.id)).toBe("resting");
      expect(motionOf(result, TERMINAL.id)).toBe("resting");
    });
  });

  // Each window is drawn once, on the screen showing it, and a workspace switch
  // affects only its screen.
  describe("on a desk of two screens", () => {
    const WINDOWS = [TERMINAL, EDITOR];
    const desk = (left: string) => ({
      left: desktop(left, WINDOWS, left === "1" ? [TERMINAL] : []),
      right: desktop("2", WINDOWS, [EDITOR]),
    });

    it("draws each window once, on the screen showing it", () => {
      const { result } = showingDesk(desk("1"));

      expect(
        result.current.drawn.map(({ screen, window }) => [window.id, screen]),
      ).toStrictEqual([
        [TERMINAL.id, "left"],
        [EDITOR.id, "right"],
      ]);
    });

    it("slides only the screen whose workspace switched", () => {
      const { rerender, result } = showingDesk(desk("1"));

      act(() => {
        rerender(desk("3"));
      });

      expect(motionOf(result, TERMINAL.id)).toBe("leaving-to-start");
      expect(motionOf(result, EDITOR.id)).toBe("resting");
    });

    it("ends a switch on the screen whose window says it has finished", () => {
      const { rerender, result } = showingDesk(desk("1"));
      act(() => {
        rerender(desk("3"));
      });

      act(() => {
        result.current.onPlayedOut(
          TERMINAL.id,
          "leaving-to-start",
          "right",
          "contents",
        );
      });
      expect(motionOf(result, TERMINAL.id)).toBe("leaving-to-start");

      act(() => {
        result.current.onPlayedOut(
          TERMINAL.id,
          "leaving-to-start",
          "left",
          "contents",
        );
      });
      expect(motionOf(result, TERMINAL.id)).toBe("resting");
    });

    it("does not send a window off the screen when another screen shows it", () => {
      const { rerender, result } = showingDesk(desk("1"));

      act(() => {
        rerender({
          left: desktop("1", WINDOWS, []),
          right: desktop("2", WINDOWS, [EDITOR, TERMINAL]),
        });
      });

      expect(result.current.drawn).toMatchObject([
        { motion: "resting", screen: "right", window: TERMINAL },
        { motion: "resting", screen: "right", window: EDITOR },
      ]);
    });
  });
});

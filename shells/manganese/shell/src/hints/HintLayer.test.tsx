import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { HintTarget } from "@domicile-desktop/sdk/desktop/browser";
import {
  WEBVIEW_LOADING_CHANGE_EVENT,
  WEBVIEW_PAGE_CHANGE_EVENT,
} from "@domicile-desktop/sdk/webview-element";
import { spyOnConsoleError } from "@domicile-desktop/test-support/console-error";
import { drawAt } from "@domicile-desktop/test-support/popup-layout";
import { act, fireEvent, render } from "@testing-library/react";

import { draw, findDrawn } from "./drawn.fixture";
import { HintLayer } from "./HintLayer";

const LAYOUT: ReadonlyMap<string, string> = new Map([
  ["KeyA", "a"],
  ["KeyS", "s"],
  ["KeyD", "d"],
]);

const targetAt = (
  ref: string,
  x: number,
  { link = true }: { link?: boolean } = {},
): HintTarget => ({ box: new DOMRect(x, 50, 80, 20), link, ref });

/** What the layer did, in order. */
let done: string[] = [];

beforeEach(() => {
  done = [];
  findDrawn();
});

afterEach(() => {
  document.querySelector("webview")?.remove();
});

/** The layer over browser window 7, whose page is at 100, 200. */
const show = async ({
  newWindow = false,
  targets = [targetAt("4", 10), targetAt("9", 110, { link: false })],
  active = "browser:7",
  layout = () => Promise.resolve(LAYOUT),
}: {
  newWindow?: boolean;
  targets?: readonly HintTarget[] | Error;
  active?: string;
  layout?: () => Promise<ReadonlyMap<string, string>>;
} = {}) => {
  const view = document.createElement("webview");
  view.setAttribute("window", "7");
  view.tabIndex = 0;
  document.body.append(view);
  view.focus();
  drawAt(view, { height: 600, width: 800, x: 100, y: 200 });
  await act(async () => {
    render(
      <HintLayer
        active={active}
        layout={layout}
        listTargets={() =>
          targets instanceof Error
            ? Promise.reject(targets)
            : Promise.resolve(targets)
        }
        newWindow={newWindow}
        onClose={() => {
          done.push("close");
        }}
        onPickWindow={(id) => {
          done.push(`window ${id}`);
        }}
        pressTarget={(id, ref, options) => {
          done.push(
            `press ${id} ${ref}${options?.newWindow === true ? " new" : ""}`,
          );
          return Promise.resolve(true);
        }}
      />,
    );
    await Promise.resolve();
  });
};

const hints = () => [...document.querySelectorAll<HTMLElement>("[data-hint]")];

const labels = () => hints().map((hint) => hint.textContent);

const type = (key: string) => {
  fireEvent.keyDown(document.body, { key });
  fireEvent.keyUp(document.body, { key });
};

describe("HintLayer", () => {
  it("labels the page's links and controls where they are", async () => {
    await show();

    expect(labels()).toEqual(["a", "s"]);
    expect(
      hints().map(({ style }) => [
        style.insetInlineStart,
        style.insetBlockStart,
      ]),
    ).toEqual([
      ["110px", "250px"],
      ["210px", "250px"],
    ]);
  });

  it("presses the one whose label is typed, then closes", async () => {
    await show();
    fireEvent.keyDown(document.body, { key: "s" });

    // Only once the key is up: a press gives the page the keyboard, which
    // would hear that, and the layer would not.
    expect(done).toEqual([]);
    expect(labels()).toEqual([]);

    fireEvent.keyUp(document.body, { key: "s" });

    expect(done).toEqual(["press 7 9", "close"]);
  });

  it("keeps the keys from the page and the shell's own controls", async () => {
    await show();

    expect(fireEvent.keyDown(document.body, { key: "x" })).toBe(false);
  });

  it("takes the keyboard off the page", async () => {
    await show();

    expect(document.activeElement).toBe(document.body);
  });

  it("shows only the labels the letters typed so far start", async () => {
    await show({
      targets: [0, 1, 2, 3].map((at) => targetAt(String(at), at * 100)),
    });

    expect(labels()).toEqual(["s", "d", "aa", "as"]);

    type("A");
    expect(labels()).toEqual(["aa", "as"]);

    // No label goes on with it.
    type("d");
    expect(labels()).toEqual(["aa", "as"]);

    type("Backspace");
    expect(labels()).toEqual(["s", "d", "aa", "as"]);

    type("a");
    type("s");
    expect(done).toEqual(["press 7 3", "close"]);
  });

  it("types a letter once however long it is held", async () => {
    await show({
      targets: [0, 1, 2, 3].map((at) => targetAt(String(at), at * 100)),
    });
    const letter = labels()
      .find((label) => label.length === 2 && label[0] === label[1])
      ?.charAt(0);

    fireEvent.keyDown(document.body, { key: letter });
    fireEvent.keyDown(document.body, { key: letter, repeat: true });

    expect(letter).toBe("a");
    expect(done).toEqual([]);
  });

  it("closes on Escape, pressing nothing", async () => {
    await show();
    type("Escape");

    expect(done).toEqual(["close"]);
  });

  it("closes when the pointer presses or scrolls", async () => {
    await show();
    fireEvent.pointerDown(document.body);
    fireEvent.wheel(document.body);

    expect(done).toEqual(["close", "close"]);
  });

  /** Window 7's page tells of `change`, `loading` or not. */
  const change = (event: string, loading: boolean) => {
    const view = document.querySelector("webview");
    if (view === null) {
      throw new Error("no window is drawn");
    } else {
      Object.assign(view, { loading });
      fireEvent(view, new Event(event, { bubbles: true }));
    }
  };

  // Its labels are for what it showed before.
  it.each([
    [WEBVIEW_LOADING_CHANGE_EVENT, true],
    [WEBVIEW_PAGE_CHANGE_EVENT, false],
  ] as const)(
    "closes on the page's %s, pressing nothing",
    async (event, loading) => {
      await show();
      change(event, loading);
      type("a");

      expect(done).toEqual(["close"]);
    },
  );

  it("stays up as the page finishes loading", async () => {
    await show();
    change(WEBVIEW_LOADING_CHANGE_EVENT, false);

    expect(labels()).toEqual(["a", "s"]);
  });

  it("stays up as another window's page changes", async () => {
    draw(<button type="button">Launcher</button>, 0);
    await show({ active: "browser:8" });
    change(WEBVIEW_PAGE_CHANGE_EVENT, false);

    expect(labels()).toEqual(["a"]);
    expect(done).toEqual([]);
  });

  it("labels the shell's controls, and the other windows", async () => {
    draw(<button type="button">Launcher</button>, 0);
    draw(<div data-focus="resting" data-window="app:foot" />, 40);
    await show({ targets: [] });

    expect(labels()).toEqual(["a", "s"]);

    type("a");
    expect(done).toEqual(["window app:foot", "close"]);
  });

  it("labels a control on its bottom edge, clear of its icon", async () => {
    draw(<button type="button">Launcher</button>, 40);
    await show({ targets: [] });

    expect(
      hints().map(({ style }) => [
        style.insetInlineStart,
        style.insetBlockStart,
      ]),
    ).toEqual([["40px", "30px"]]);
  });

  it("presses a control", async () => {
    draw(<button type="button">Launcher</button>, 0).addEventListener(
      "click",
      () => {
        done.push("clicked");
      },
    );
    await show({ targets: [] });
    type("a");

    expect(done).toEqual(["clicked", "close"]);
  });

  // Or the page would take the keyboard back, which closes a panel just opened.
  it("gives what it picks the focus, as the pointer does", async () => {
    const button = draw(<button type="button">Tray icons</button>, 40);
    const focused: boolean[] = [];
    button.addEventListener("click", () => {
      focused.push(document.activeElement === button);
    });
    await show({ targets: [] });
    type("a");

    expect(focused).toEqual([true]);
  });

  it("labels only the page's links to open one in a new window", async () => {
    draw(<button type="button">Launcher</button>, 0);
    await show({ newWindow: true });

    expect(labels()).toEqual(["a"]);

    type("a");
    expect(done).toEqual(["press 7 4 new", "close"]);
  });

  it("labels the shell and the windows when an app has the keyboard", async () => {
    draw(<button type="button">Launcher</button>, 0);
    await show({ active: "app:foot" });

    expect(labels()).toEqual(["a"]);
  });

  it("closes at once with nothing to label", async () => {
    await show({ targets: [] });

    expect(done).toEqual(["close"]);
  });

  it("closes when the keyboard's layout can't be read", async () => {
    const errors = spyOnConsoleError();
    await show({ layout: () => Promise.reject(new Error("no keyboard")) });

    expect(done).toEqual(["close"]);
    expect(errors).toHaveBeenCalled();
  });

  it("labels the rest when the page can't be asked", async () => {
    draw(<button type="button">Launcher</button>, 0);
    await show({ targets: new Error("no such window") });

    expect(labels()).toEqual(["a"]);
  });
});

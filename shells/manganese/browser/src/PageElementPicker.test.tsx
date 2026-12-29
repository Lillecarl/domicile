import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { DomicilePointedElement } from "@domicile-desktop/sdk/domicile-host";
import {
  WEBVIEW_GUEST_KEYDOWN_EVENT,
  WEBVIEW_OUTLINES_EVENT,
  WEBVIEW_PICK_EVENT,
  WEBVIEW_PICK_HOVER_EVENT,
} from "@domicile-desktop/sdk/webview-element";
import { spyOnConsoleError } from "@domicile-desktop/test-support/console-error";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";

import { PageElementPicker } from "./PageElementPicker";

/** A pointed element, as the engine reports one. */
const element = (
  overrides: Partial<DomicilePointedElement> = {},
): DomicilePointedElement => ({
  ancestors: [],
  box: new DOMRect(100, 60, 72, 32),
  name: "Sign in",
  ref: "1",
  role: "button",
  selectors: ["#sign-in"],
  similar: "",
  tag: "button",
  ...overrides,
});

const HEADER = element({ name: "", ref: "2", role: "", tag: "header" });
const SIGN_IN = element({ ancestors: [HEADER] });
const SEARCH = element({ name: "Search", ref: "3", role: "searchbox" });

/** A fake `<webview>` that writes down what picking asks of it. */
const guest = () => {
  const calls: string[] = [];
  const known = new Map<string, DomicilePointedElement>();
  const view = Object.assign(document.createElement("webview"), {
    elementAt: () => Promise.resolve(known.get("at") ?? null),
    elementFor: (ref: string) => Promise.resolve(known.get(ref) ?? null),
    hideElement: (selector: string, name: string) => {
      calls.push(`hide ${selector} "${name}"`);
    },
    outline: (refs: readonly string[], selector: string) => {
      calls.push(`outline [${refs.join(" ")}] "${selector}"`);
    },
    outlines: (): DomicilePageOutlines => ({
      elements: [],
      matches: [],
      total: 0,
    }),
    pickHover: (): DomicilePointedElement | null => null,
    showElement: (selector: string) => {
      calls.push(`show ${selector}`);
    },
    startPicking: () => {
      calls.push("start");
    },
    stopPicking: () => {
      calls.push("stop");
    },
  });
  return {
    calls,
    hovers: (hovered: DomicilePointedElement | null) => {
      view.pickHover = () => hovered;
      act(() => {
        view.dispatchEvent(new Event(WEBVIEW_PICK_HOVER_EVENT));
      });
    },
    isAt: (it: DomicilePointedElement) => {
      known.set("at", it);
    },
    knows: (it: DomicilePointedElement) => {
      known.set(it.ref, it);
    },
    outlines: (
      elements: DomicilePageOutlines["elements"],
      matches: DomicilePageOutlines["matches"] = [],
      total = matches.length,
    ) => {
      view.outlines = () => ({ elements, matches, total });
      act(() => {
        view.dispatchEvent(new Event(WEBVIEW_OUTLINES_EVENT));
      });
    },
    picks: (picked: DomicilePointedElement) => {
      act(() => {
        view.dispatchEvent(
          Object.assign(new Event(WEBVIEW_PICK_EVENT), {
            element: () => picked,
          }),
        );
      });
    },
    view,
  };
};

type Props = ComponentProps<typeof PageElementPicker>;

const setUp = (props: Partial<Props> = {}) => {
  const page = guest();
  const stops: string[] = [];
  const drawn = (more: Partial<Props>) => (
    <PageElementPicker
      address="https://harborpost.example/news?token=abc"
      isPrivate={false}
      listedAs={() => "Xy7p"}
      onStop={() => {
        stops.push("stopped");
      }}
      picking
      picture={() => Promise.resolve("data:page")}
      site="harborpost.example"
      view={page.view}
      {...props}
      {...more}
    />
  );
  // `userEvent.setup` gives the page a clipboard, which must be there first.
  const user = userEvent.setup();
  const { container, rerender } = render(drawn({}));
  return {
    ...page,
    container,
    redrawn: (more: Partial<Props>) => {
      rerender(drawn(more));
    },
    stops,
    user,
  };
};

const card = () => screen.getByRole("region", { name: "Pick elements" });

const rows = () =>
  within(card())
    .queryAllByRole("listitem")
    .map((row) => row.querySelector("span + span")?.textContent);

const button = (name: string) => screen.getByRole("button", { name });

describe("PageElementPicker", () => {
  it("has the engine pick only while it is on", () => {
    const page = setUp({ picking: false });
    expect(page.calls).toEqual([]);
    page.redrawn({ picking: true });
    expect(page.calls).toEqual(["start", 'outline [] ""']);
    page.redrawn({ picking: false });
    expect(page.calls.slice(2)).toEqual(["stop", 'outline [] ""']);
  });

  it("names the element under the pointer over its outline", () => {
    const page = setUp();
    page.hovers(SIGN_IN);
    const tag = screen.getByText("Button · Sign in");
    expect(tag.parentElement?.style.insetInlineStart).toBe("100px");
    expect(tag.parentElement?.style.insetBlockStart).toBe("60px");
    page.hovers(null);
    expect(screen.queryByText("Button · Sign in")).toBeNull();
  });

  it("lists each element picked, and lets one picked again go", () => {
    const page = setUp();
    page.picks(SIGN_IN);
    page.picks(SEARCH);
    expect(rows()).toEqual(["Sign in Button", "Search Searchbox"]);
    expect(page.calls.at(-1)).toBe('outline [1 3] ""');
    page.picks(SIGN_IN);
    expect(rows()).toEqual(["Search Searchbox"]);
  });

  it("moves a pick's outline with its element, and drops it with it", () => {
    const page = setUp();
    page.picks(SIGN_IN);
    const outline = () => page.container.querySelector("[style*='72px']");
    const asked = page.calls.length;
    page.outlines([{ box: new DOMRect(100, 20, 72, 32), ref: "1" }]);
    expect(
      outline()?.getAttribute("style")?.includes("inset-block-start: 20px"),
    ).toBeTrue();
    page.outlines([]);
    expect(outline()).toBeNull();
    // Still picked, and following a move asks nothing more of the engine.
    expect(rows()).toEqual(["Sign in Button"]);
    expect(page.calls).toHaveLength(asked);
  });

  it("numbers no pick scrolled past the page's top or left", () => {
    const page = setUp();
    page.picks(SIGN_IN);
    page.picks(SEARCH);
    const numbers = () =>
      [...page.container.querySelectorAll("[style*='72px'] > span")].map(
        ({ textContent }) => textContent,
      );
    expect(numbers()).toEqual(["1", "2"]);
    page.outlines([
      { box: new DOMRect(100, -32, 72, 32), ref: "1" },
      { box: new DOMRect(100, -31, 72, 32), ref: "3" },
    ]);
    expect(numbers()).toEqual(["2"]);
    page.outlines([
      { box: new DOMRect(-71, 60, 72, 32), ref: "1" },
      { box: new DOMRect(-72, 60, 72, 32), ref: "3" },
    ]);
    expect(numbers()).toEqual(["1"]);
  });

  it("removes a pick from its row", async () => {
    const page = setUp();
    page.picks(SIGN_IN);
    await page.user.click(button("Remove Button · Sign in"));
    expect(rows()).toEqual([]);
  });

  it("widens a pick to what is around it, once", async () => {
    const page = setUp();
    page.knows(HEADER);
    page.picks(SIGN_IN);
    await page.user.click(button("Widen Button · Sign in"));
    expect(rows()).toEqual(["Header"]);
    expect(screen.queryByRole("button", { name: /Widen/u })).toBeNull();

    page.picks(SIGN_IN);
    await page.user.click(button("Widen Button · Sign in"));
    expect(rows()).toEqual(["Header"]);
  });

  it("says when what is around a pick is gone", async () => {
    const page = setUp();
    page.picks(SIGN_IN);
    await page.user.click(button("Widen Button · Sign in"));
    expect(screen.getByRole("status").textContent).toBe(
      "That part of the page is gone",
    );
    expect(rows()).toEqual(["Sign in Button"]);
  });

  it("drops the picks of a page left for another, but not the note", async () => {
    const page = setUp();
    page.picks(SIGN_IN);
    await page.user.type(screen.getByLabelText("Note"), "Bigger");
    page.redrawn({ address: "https://harborpost.example/news#top" });
    expect(rows()).toHaveLength(1);
    page.redrawn({ address: "https://harborpost.example/sports" });
    expect(rows()).toEqual([]);
    expect(screen.getByLabelText<HTMLTextAreaElement>("Note").value).toBe(
      "Bigger",
    );
  });

  it("copies the picks and the note as text", async () => {
    const page = setUp();
    page.picks(SIGN_IN);
    page.picks(SEARCH);
    await page.user.type(screen.getByLabelText("Note"), "Match these");
    await page.user.click(button("Copy"));
    expect(await navigator.clipboard.readText()).toStartWith(
      'From https://harborpost.example/news (window Xy7p)\n\nMatch these\n\n1. button "Sign in"\n   ref 1, selector "#sign-in"\n',
    );
    expect(screen.getByRole("status").textContent).toBe(
      "Copied 2 elements and your note",
    );
  });

  it("copies nothing until something is picked", () => {
    setUp();
    expect(button("Copy").hasAttribute("disabled")).toBeTrue();
    expect(button("Copy picture").hasAttribute("disabled")).toBeTrue();
  });

  it("ends on Escape, from the note or the page, and on its button", async () => {
    const page = setUp();
    await page.user.type(screen.getByLabelText("Note"), "{Escape}");
    act(() => {
      page.view.dispatchEvent(
        new KeyboardEvent(WEBVIEW_GUEST_KEYDOWN_EVENT, { key: "Escape" }),
      );
    });
    await page.user.click(button("Stop picking"));
    expect(page.stops).toEqual(["stopped", "stopped", "stopped"]);
  });

  it("says how to come back as it ends", () => {
    const page = setUp();
    page.redrawn({ picking: false });
    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe(
      "Right-click the page to pick again",
    );
  });

  it("hides a private page's elements from agents", () => {
    const page = setUp({ isPrivate: true });
    page.picks(SIGN_IN);
    expect(
      card().closest("[data-domicile-private]")?.contains(card()),
    ).toBeTrue();
  });
});

describe("PageElementPicker's Copy picture", () => {
  /** The pictures written to the clipboard. */
  let written: Blob[] = [];
  const { ClipboardItem: Original } = globalThis;

  beforeEach(() => {
    written = [];
    // happy-dom's takes no promise, which the browser's does.
    Object.assign(globalThis, {
      ClipboardItem: class {
        constructor(readonly items: Record<string, Promise<Blob>>) {}
      },
    });
  });

  afterEach(() => {
    Object.assign(globalThis, { ClipboardItem: Original });
  });

  const writes = () => {
    Object.defineProperty(navigator.clipboard, "write", {
      configurable: true,
      value: async ([item]: { items: Record<string, Promise<Blob>> }[]) => {
        const picture = await item?.items["image/png"];
        if (picture !== undefined) {
          written.push(picture);
        }
      },
    });
  };

  it("copies the page's picture with the picks numbered on it", async () => {
    const numbered: unknown[] = [];
    const picture = new Blob(["png"]);
    const page = setUp({
      numbers: (png, boxes) => {
        numbered.push([png, boxes]);
        return Promise.resolve(picture);
      },
    });
    writes();
    page.picks(SIGN_IN);
    await page.user.click(button("Copy picture"));
    expect(numbered).toEqual([
      ["data:page", [{ box: SIGN_IN.box, number: 1 }]],
    ]);
    expect(written).toEqual([picture]);
    expect(screen.getByRole("status").textContent).toBe(
      "Copied a picture of the page with your numbers on it",
    );
  });

  it("numbers only the picks in the picture, as the card numbers them", async () => {
    const numbered: unknown[] = [];
    const page = setUp({
      numbers: (_png, boxes) => {
        numbered.push(boxes);
        return Promise.resolve(new Blob(["png"]));
      },
    });
    writes();
    page.picks(SIGN_IN);
    page.picks(HEADER);
    page.picks(SEARCH);
    // The first is gone from the page, and the second scrolled out of it.
    page.outlines([
      { box: new DOMRect(0, -900, 500, 40), ref: "2" },
      { box: SEARCH.box, ref: "3" },
    ]);
    await page.user.click(button("Copy picture"));
    expect(numbered).toEqual([[{ box: SEARCH.box, number: 3 }]]);
  });

  it("says when the picture can't be taken", async () => {
    const logged = spyOnConsoleError().mockImplementation(() => undefined);
    const page = setUp({
      picture: () => Promise.reject(new Error("the page went")),
    });
    writes();
    page.picks(SIGN_IN);
    await page.user.click(button("Copy picture"));
    expect(screen.getByRole("status").textContent).toBe("Couldn't copy that");
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });
});

describe("PageElementPicker's Hide", () => {
  const SECTION = element({
    box: new DOMRect(0, 0, 400, 300),
    name: "",
    ref: "9",
    role: "",
    selectors: ["#cruises"],
    tag: "section",
  });
  const CRUISE = element({
    ancestors: [SECTION],
    name: "Harbor cruise",
    role: "link",
    selectors: ["#cruise"],
    similar: ".promo",
  });

  const hideCard = () => screen.getByRole("region", { name: "Hide" });

  const reach = (name: string) =>
    within(hideCard()).getByRole("radio", { name: new RegExp(name, "u") });

  /** Opens the choices for a picked {@link CRUISE}, with 3 like it. */
  const choosing = async () => {
    const page = setUp();
    page.knows(SECTION);
    page.picks(CRUISE);
    await page.user.click(button("Hide…"));
    page.outlines([], [], 3);
    return page;
  };

  it("counts what each reach hides, and outlines the one chosen", async () => {
    const page = await choosing();
    expect(page.calls.slice(-2)).toEqual([
      'outline [1] ".promo"',
      'outline [1] "#cruise"',
    ]);
    expect(reach("Only what you picked").textContent).toContain("1 here");
    expect(reach("Everything like it").textContent).toContain("3 here");
    await page.user.click(reach("Everything like it"));
    expect(page.calls.at(-1)).toBe('outline [1] ".promo"');
    await page.user.click(reach("The section around it"));
    expect(page.calls.at(-1)).toBe('outline [1] "#cruises"');
    page.outlines([], [new DOMRect(0, 0, 400, 300)]);
    expect(page.container.querySelector("[style*='400px']")).not.toBeNull();
  });

  it("hides it on the site and ends, with an Undo", async () => {
    const page = await choosing();
    await page.user.click(reach("Everything like it"));
    await page.user.click(button("Hide"));
    expect(page.calls).toContain(
      'hide .promo "Harbor cruise, and everything like it"',
    );
    expect(page.stops).toEqual(["stopped"]);
    page.redrawn({ picking: false });
    expect(screen.getByRole("status").textContent).toBe(
      "Hidden on harborpost.exampleUndo",
    );
    await page.user.click(button("Undo"));
    expect(page.calls.at(-1)).toBe("show .promo");
    expect(screen.getByRole("status").textContent).toBe(
      "Shown again on harborpost.example",
    );
  });

  it("offers no Undo on another site", async () => {
    const page = await choosing();
    await page.user.click(button("Hide"));
    page.redrawn({ picking: false, site: "ferries.example" });
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("stays, and says so, when the page refuses", async () => {
    const logged = spyOnConsoleError().mockImplementation(() => undefined);
    const page = await choosing();
    page.view.hideElement = () => {
      throw new DOMException("no site", "InvalidStateError");
    };
    await page.user.click(button("Hide"));
    expect(screen.getByRole("status").textContent).toBe("Couldn't hide that");
    expect(page.stops).toEqual([]);
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });

  it("goes back to the picks and the note on Escape or Back", async () => {
    const page = setUp();
    page.picks(CRUISE);
    await page.user.type(screen.getByLabelText("Note"), "Too loud");
    await page.user.click(button("Hide…"));
    act(() => {
      page.view.dispatchEvent(
        new KeyboardEvent(WEBVIEW_GUEST_KEYDOWN_EVENT, { key: "Escape" }),
      );
    });
    expect(rows()).toHaveLength(1);
    await page.user.click(button("Hide…"));
    await page.user.click(button("Back"));
    expect(screen.getByLabelText<HTMLTextAreaElement>("Note").value).toBe(
      "Too loud",
    );
    expect(page.stops).toEqual([]);
  });

  it("picks nothing more while choosing", async () => {
    const page = await choosing();
    page.picks(SEARCH);
    await page.user.click(button("Back"));
    expect(rows()).toEqual(["Harbor cruise Link"]);
  });

  it("starts from where the page was clicked", async () => {
    const page = setUp({ picking: false });
    page.isAt(CRUISE);
    page.redrawn({ hideAt: { x: 1, y: 2 }, picking: true });
    expect(await screen.findByRole("region", { name: "Hide" })).toBeDefined();
  });

  it("asks for a click when what was clicked can't be hidden", async () => {
    const page = setUp({ picking: false });
    page.isAt(element({ tag: "body" }));
    page.redrawn({ hideAt: { x: 1, y: 2 }, picking: true });
    expect(await screen.findByText("Click what to hide")).toBeDefined();
    expect(rows()).toEqual([]);
  });

  it("is offered only where a site can keep it", () => {
    const page = setUp({ site: undefined });
    page.picks(CRUISE);
    expect(screen.queryByRole("button", { name: "Hide…" })).toBeNull();
  });
});

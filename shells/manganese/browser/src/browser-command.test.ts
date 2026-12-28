import { describe, expect, it } from "bun:test";

import {
  BROWSER_KEYS,
  BrowserCommand,
  browserCommandFor,
} from "./browser-command";

const press = (
  key: string,
  held: Partial<{
    altKey: boolean;
    code: string;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
  }> = {},
) => ({
  altKey: false,
  code: "",
  ctrlKey: false,
  key,
  metaKey: false,
  shiftKey: false,
  ...held,
});

describe("browserCommandFor", () => {
  it("goes back and forward on Alt and the arrows", () => {
    expect(browserCommandFor(press("ArrowLeft", { altKey: true }))).toBe(
      BrowserCommand.Back,
    );
    expect(browserCommandFor(press("ArrowRight", { altKey: true }))).toBe(
      BrowserCommand.Forward,
    );
  });

  it("reloads on Ctrl+R, with Shift or without", () => {
    expect(browserCommandFor(press("r", { ctrlKey: true }))).toBe(
      BrowserCommand.Reload,
    );
    expect(
      browserCommandFor(press("R", { ctrlKey: true, shiftKey: true })),
    ).toBe(BrowserCommand.Reload);
  });

  it("reloads on Ctrl+F5", () => {
    expect(browserCommandFor(press("F5", { code: "F5", ctrlKey: true }))).toBe(
      BrowserCommand.Reload,
    );
    expect(
      browserCommandFor(
        press("F5", { code: "F5", ctrlKey: true, shiftKey: true }),
      ),
    ).toBeUndefined();
  });

  // Matches the character. On a US layout plus is Shift+equals, and Chrome
  // also accepts unshifted equals.
  it("zooms in on Ctrl and plus, or the key plus is on", () => {
    expect(
      browserCommandFor(press("+", { ctrlKey: true, shiftKey: true })),
    ).toBe(BrowserCommand.ZoomIn);
    expect(browserCommandFor(press("=", { ctrlKey: true }))).toBe(
      BrowserCommand.ZoomIn,
    );
  });

  it("zooms out on Ctrl and minus, shifted or not", () => {
    expect(browserCommandFor(press("-", { ctrlKey: true }))).toBe(
      BrowserCommand.ZoomOut,
    );
    expect(
      browserCommandFor(press("_", { ctrlKey: true, shiftKey: true })),
    ).toBe(BrowserCommand.ZoomOut);
  });

  // Chrome finds on both Ctrl+F and Ctrl+Shift+F.
  it("finds in the page on Ctrl+F", () => {
    expect(browserCommandFor(press("f", { ctrlKey: true }))).toBe(
      BrowserCommand.Find,
    );
    expect(
      browserCommandFor(press("F", { ctrlKey: true, shiftKey: true })),
    ).toBe(BrowserCommand.Find);
  });

  it("resets the zoom on Ctrl+0", () => {
    expect(browserCommandFor(press("0", { ctrlKey: true }))).toBe(
      BrowserCommand.ZoomReset,
    );
  });

  // A Russian layout types `д` on the L key, and a French one `à` on the 0
  // key without Shift. Chrome answers both by the key's place.
  it("answers a key that types no Latin letter or digit by its place", () => {
    expect(browserCommandFor(press("д", { code: "KeyL", ctrlKey: true }))).toBe(
      BrowserCommand.FocusAddress,
    );
    expect(browserCommandFor(press("В", { altKey: true, code: "KeyD" }))).toBe(
      BrowserCommand.FocusAddress,
    );
    expect(
      browserCommandFor(press("à", { code: "Digit0", ctrlKey: true })),
    ).toBe(BrowserCommand.ZoomReset);
  });

  // An extra modifier is a different chord, possibly a desktop binding.
  it("answers nothing with another modifier held", () => {
    expect(
      browserCommandFor(press("r", { ctrlKey: true, metaKey: true })),
    ).toBeUndefined();
    expect(
      browserCommandFor(press("r", { altKey: true, ctrlKey: true })),
    ).toBeUndefined();
    expect(
      browserCommandFor(press("ArrowLeft", { altKey: true, shiftKey: true })),
    ).toBeUndefined();
  });

  it("answers nothing for a key without its modifier", () => {
    expect(browserCommandFor(press("r"))).toBeUndefined();
    expect(browserCommandFor(press("ArrowLeft"))).toBeUndefined();
    expect(
      browserCommandFor(press("ArrowLeft", { ctrlKey: true })),
    ).toBeUndefined();
  });

  // Chrome's DevTools chord. Shift is what makes it DevTools: Ctrl+I alone is
  // a page's italic.
  it("inspects on Ctrl+Shift+I, and not on Ctrl+I", () => {
    expect(
      browserCommandFor(press("I", { ctrlKey: true, shiftKey: true })),
    ).toBe(BrowserCommand.Inspect);
    expect(browserCommandFor(press("i", { ctrlKey: true }))).toBeUndefined();
  });

  // Chrome's "print using the system dialog". Ctrl+P alone is Chrome's Print
  // Preview, which the engine does not have.
  it("prints on Ctrl+Shift+P, and not on Ctrl+P", () => {
    expect(
      browserCommandFor(press("P", { ctrlKey: true, shiftKey: true })),
    ).toBe(BrowserCommand.Print);
    expect(browserCommandFor(press("p", { ctrlKey: true }))).toBeUndefined();
  });

  // Chrome's chord for picking an element in DevTools. Ctrl+C alone is the
  // page's copy.
  it("picks on Ctrl+Shift+C, and not on Ctrl+C", () => {
    expect(
      browserCommandFor(press("C", { ctrlKey: true, shiftKey: true })),
    ).toBe(BrowserCommand.Pick);
    expect(browserCommandFor(press("c", { ctrlKey: true }))).toBeUndefined();
  });

  // Chrome's focus-location keys. Ctrl+Shift+L is an extension's, such as
  // Bitwarden's.
  it("focuses the address on Ctrl+L and Alt+D, and not on Ctrl+Shift+L", () => {
    expect(browserCommandFor(press("l", { ctrlKey: true }))).toBe(
      BrowserCommand.FocusAddress,
    );
    expect(browserCommandFor(press("d", { altKey: true }))).toBe(
      BrowserCommand.FocusAddress,
    );
    expect(
      browserCommandFor(press("L", { ctrlKey: true, shiftKey: true })),
    ).toBeUndefined();
  });

  // Caps Lock capitalizes a letter without Shift, and with Shift held it
  // arrives lowercase. The chord is the same either way.
  describe("with Caps Lock on", () => {
    it("focuses the address on Ctrl+L and Alt+D", () => {
      expect(browserCommandFor(press("L", { ctrlKey: true }))).toBe(
        BrowserCommand.FocusAddress,
      );
      expect(browserCommandFor(press("D", { altKey: true }))).toBe(
        BrowserCommand.FocusAddress,
      );
    });

    it("does not focus the address on Ctrl+Shift+L", () => {
      expect(
        browserCommandFor(press("l", { ctrlKey: true, shiftKey: true })),
      ).toBeUndefined();
    });

    it("inspects on Ctrl+Shift+I and prints on Ctrl+Shift+P", () => {
      expect(
        browserCommandFor(press("i", { ctrlKey: true, shiftKey: true })),
      ).toBe(BrowserCommand.Inspect);
      expect(
        browserCommandFor(press("p", { ctrlKey: true, shiftKey: true })),
      ).toBe(BrowserCommand.Print);
    });

    // Ctrl+A alone selects all.
    it("searches the open pages on Ctrl+Shift+A, not Ctrl+A", () => {
      expect(
        browserCommandFor(press("a", { ctrlKey: true, shiftKey: true })),
      ).toBe(BrowserCommand.SearchPages);
      expect(browserCommandFor(press("A", { ctrlKey: true }))).toBeUndefined();
    });

    it("does not inspect on Ctrl+I or print on Ctrl+P", () => {
      expect(browserCommandFor(press("I", { ctrlKey: true }))).toBeUndefined();
      expect(browserCommandFor(press("P", { ctrlKey: true }))).toBeUndefined();
    });
  });
});

/** `KeyboardEvent.key` for a key as Chrome's accelerators name it. */
const keyOf = (name: string, shiftKey: boolean): string => {
  if (name === "Left" || name === "Right") {
    return `Arrow${name}`;
  } else {
    return shiftKey ? name.toUpperCase() : name.toLowerCase();
  }
};

/** A key event for keys as Chrome's accelerators write them, such as `Ctrl+F`. */
const pressOf = (keys: string) => {
  const parts = keys.split("+");
  const shiftKey = parts.includes("Shift");
  return press(keyOf(parts.at(-1) ?? "", shiftKey), {
    altKey: parts.includes("Alt"),
    ctrlKey: parts.includes("Ctrl"),
    shiftKey,
  });
};

describe("BROWSER_KEYS", () => {
  it("are each a browser command's keys", () => {
    expect(
      BROWSER_KEYS.filter(
        (keys) => browserCommandFor(pressOf(keys)) === undefined,
      ),
    ).toStrictEqual([]);
  });

  it("keep Find, Reload, history and the address from extensions", () => {
    expect(BROWSER_KEYS).toEqual(
      expect.arrayContaining([
        "Ctrl+F",
        "Ctrl+R",
        "Alt+Left",
        "Alt+Right",
        "Ctrl+L",
        "Alt+D",
        "Ctrl+Shift+A",
      ]),
    );
  });
});

import { afterEach, describe, expect, it } from "bun:test";
import { FakeDesktop } from "@domicile-desktop/sdk/fake-desktop";
import { act, fireEvent, renderHook } from "@testing-library/react";

import { useModifiers } from "./useModifiers";

const HELD = { alt: false, ctrl: false, meta: true, shift: false };

/** A fake host whose modifiers a test sets. */
const client = () => {
  const fake = new FakeDesktop();
  return {
    domicile: fake.domicile,
    /** Set the held modifiers. */
    says: (held: typeof HELD) => {
      act(() => {
        fake.set({ keyboard: { modifiers: held } });
      });
    },
  };
};

/** Focus a `<webview>`, as a browser window does (see `BrowserWindow`). */
const focusBrowserWindow = (): void => {
  const view = document.createElement("webview");
  view.tabIndex = 0;
  document.body.append(view);
  view.focus();
};

afterEach(() => {
  document.body.replaceChildren();
});

describe("useModifiers", () => {
  it("follows this page's own keys", () => {
    const { domicile } = client();
    const { result } = renderHook(() => useModifiers(domicile));
    act(() => {
      fireEvent.keyDown(document, { key: "Meta", metaKey: true });
    });
    expect(result.current.modifiers).toEqual({ meta: true, shift: false });
  });

  it("takes the host's word while a browser window's page has the keyboard", () => {
    // This page gets no key events from the guest, so the engine reports its
    // modifiers.
    const { domicile, says } = client();
    const { result } = renderHook(() => useModifiers(domicile));
    focusBrowserWindow();
    says(HELD);
    expect(result.current.modifiers).toEqual({ meta: true, shift: false });
  });

  it("lets go of everything when the desktop's window loses the keyboard", () => {
    // This page gets no keyup while the host has the keyboard.
    const { domicile } = client();
    const { result } = renderHook(() => useModifiers(domicile));
    act(() => {
      fireEvent.keyDown(document, { key: "Meta", metaKey: true });
      window.dispatchEvent(new FocusEvent("blur"));
    });
    expect(result.current.modifiers).toEqual({ meta: false, shift: false });
  });

  it("reads what is held off the pointer as well as the keys", () => {
    // Pointer events carry modifier state, so they correct a missed release.
    const { domicile } = client();
    const { result } = renderHook(() => useModifiers(domicile));
    act(() => {
      fireEvent.keyDown(document, { key: "Meta", metaKey: true });
      fireEvent.pointerMove(document, { metaKey: false, shiftKey: false });
    });
    expect(result.current.modifiers).toEqual({ meta: false, shift: false });
  });

  describe("an Alt key pressed with Shift down, which xkb names Meta", () => {
    const shifted = {
      code: "AltLeft",
      key: "Meta",
      metaKey: true,
      shiftKey: true,
    };

    it("is Alt", () => {
      const { domicile } = client();
      const { result } = renderHook(() => useModifiers(domicile));
      act(() => {
        fireEvent.keyDown(document, { key: "Shift", shiftKey: true });
        fireEvent.keyDown(document, shifted);
      });
      expect(result.current.modifiers).toEqual({ meta: false, shift: true });
      act(() => {
        fireEvent.keyUp(document, shifted);
        fireEvent.keyUp(document, { key: "Shift", shiftKey: true });
      });
      expect(result.current.anyHeld).toBe(false);
    });

    it("leaves a held Meta held", () => {
      const { domicile } = client();
      const { result } = renderHook(() => useModifiers(domicile));
      act(() => {
        fireEvent.keyDown(document, { key: "Meta", metaKey: true });
        fireEvent.keyDown(document, shifted);
      });
      expect(result.current.modifiers).toEqual({ meta: true, shift: true });
    });

    it("is Meta where a layout option swapped the two", () => {
      const { domicile } = client();
      const { result } = renderHook(() => useModifiers(domicile));
      act(() => {
        fireEvent.keyDown(document, { ...shifted, shiftKey: false });
      });
      expect(result.current.modifiers).toEqual({ meta: true, shift: false });
    });
  });

  it("does not take it while this page has the keyboard", () => {
    // The compositor's state misses keys pressed while no client had the
    // keyboard (see the hook).
    const { domicile, says } = client();
    const { result } = renderHook(() => useModifiers(domicile));
    act(() => {
      fireEvent.keyDown(document, { key: "Meta", metaKey: true });
    });
    says({ ...HELD, meta: false });
    expect(result.current.modifiers).toEqual({ meta: true, shift: false });
  });

  it("says while any modifier is down, a spent Shift too", () => {
    const { domicile } = client();
    const { result } = renderHook(() => useModifiers(domicile));
    expect(result.current.anyHeld).toBe(false);
    for (const [key, flag] of [
      ["Alt", "altKey"],
      ["Control", "ctrlKey"],
      ["Meta", "metaKey"],
      ["Shift", "shiftKey"],
    ] as const) {
      act(() => {
        fireEvent.keyDown(document, { [flag]: true, key });
      });
      act(() => {
        result.current.spendShift();
      });
      expect(result.current.anyHeld).toBe(true);
      // Chromium on Wayland reports a release with the flag still set.
      act(() => {
        fireEvent.keyUp(document, { [flag]: true, key });
      });
      expect(result.current.anyHeld).toBe(false);
    }
  });

  it("says while a browser window's page hears one down", () => {
    const { domicile, says } = client();
    const { result } = renderHook(() => useModifiers(domicile));
    focusBrowserWindow();
    says({ ...HELD, ctrl: true, meta: false });
    expect(result.current.anyHeld).toBe(true);
    says({ ...HELD, meta: false });
    expect(result.current.anyHeld).toBe(false);
  });
});

import { describe, expect, it } from "bun:test";
import { act, renderHook } from "@testing-library/react";

import { afterByHand } from "./after-by-hand.fixture";
import { useSettled } from "./useSettled";

describe("useSettled", () => {
  it("starts on the value it was given", () => {
    const rest = afterByHand();

    const { result } = renderHook(() => useSettled("a", "a", rest.after));

    expect(result.current).toBe("a");
  });

  it("holds the last settled value until a new key has rested", () => {
    // Avoids loading a preview per keystroke.
    const rest = afterByHand();
    const { rerender, result } = renderHook(
      ({ value }) => useSettled(value, value, rest.after),
      { initialProps: { value: "a" } },
    );
    rerender({ value: "ab" });
    rerender({ value: "abc" });

    expect(result.current).toBe("a");
    act(() => {
      rest.end();
    });
    expect(result.current).toBe("abc");
  });

  it("does not wait again for a new value of the key it is waiting on", () => {
    // A choice is a new object each render, so settling tracks the key.
    const rest = afterByHand();
    const { rerender, result } = renderHook(
      ({ key, value }) => useSettled(value, key, rest.after),
      { initialProps: { key: "a", value: { at: 0 } } },
    );
    for (const at of [1, 2, 3, 4]) {
      rerender({ key: "b", value: { at } });
    }

    // One wait for "a" and one for "b".
    expect(rest.started()).toBe(2);
    act(() => {
      rest.end();
    });
    expect(result.current).toStrictEqual({ at: 4 });
  });

  it("is the value as its key has it now, once that key has settled", () => {
    // Updates to the settled row (e.g. a newly found icon) show through.
    const rest = afterByHand();
    const { rerender, result } = renderHook(
      ({ key, value }) => useSettled(value, key, rest.after),
      { initialProps: { key: "a", value: { at: 0 } } },
    );
    rerender({ key: "b", value: { at: 1 } });
    act(() => {
      rest.end();
    });
    rerender({ key: "b", value: { at: 2 } });

    expect(result.current).toStrictEqual({ at: 2 });
  });
});

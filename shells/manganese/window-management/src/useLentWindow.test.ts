import { describe, expect, it } from "bun:test";
import type { Seat } from "@domicile-desktop/sdk/desktop/seats";
import { FakeDomicileHost } from "@domicile-desktop/sdk/fake-host";
import { act, renderHook } from "@testing-library/react";

import { useLentWindow } from "./useLentWindow";

const seat = (id: string): Seat => ({
  asking: { why: "To fill in the form.", window: "kitty" },
  focused: undefined,
  holds: [],
  id,
  name: "Claude Code",
  pointer: undefined,
  taken: [],
});

const lending = (activeId: string | undefined, seats: readonly Seat[]) => {
  const fake = new FakeDomicileHost();
  const hook = renderHook(
    ({ activeId, seats }) => useLentWindow(fake.domicile, activeId, seats),
    { initialProps: { activeId, seats } },
  );
  return { fake, hook };
};

describe("useLentWindow", () => {
  it("hands the active window over, moving the user's keyboard off it first", () => {
    const { fake, hook } = lending("app:kitty", [seat("agent-3")]);

    act(() => {
      hook.result.current.answer("agent-3", "kitty", true);
    });

    expect(hook.result.current.lent("app:kitty")).toBe(true);
    expect(hook.result.current.lent("app:foot")).toBe(false);
    expect(fake.calls).toStrictEqual([
      ["focusChrome"],
      ["answerAgent", "agent-3", "kitty", true],
    ]);
  });

  it("lends nothing when the user says not now", () => {
    const { fake, hook } = lending("app:kitty", [seat("agent-3")]);

    act(() => {
      hook.result.current.answer("agent-3", "kitty", false);
    });

    expect(hook.result.current.lent("app:kitty")).toBe(false);
    expect(fake.calls).toStrictEqual([
      ["answerAgent", "agent-3", "kitty", false],
    ]);
  });

  it("gives the window back to the user when they reach into it", () => {
    const { hook } = lending("app:kitty", [seat("agent-3")]);
    act(() => {
      hook.result.current.answer("agent-3", "kitty", true);
    });

    act(() => {
      hook.result.current.reached("app:kitty");
    });

    expect(hook.result.current.lent("app:kitty")).toBe(false);
  });

  it("gives the window back once the user's focus moves, or the agent goes", () => {
    const { hook } = lending("app:kitty", [seat("agent-3")]);
    act(() => {
      hook.result.current.answer("agent-3", "kitty", true);
    });

    hook.rerender({ activeId: "app:foot", seats: [seat("agent-3")] });
    hook.rerender({ activeId: "app:kitty", seats: [seat("agent-3")] });
    expect(hook.result.current.lent("app:kitty")).toBe(false);

    act(() => {
      hook.result.current.answer("agent-3", "kitty", true);
    });
    hook.rerender({ activeId: "app:kitty", seats: [] });
    expect(hook.result.current.lent("app:kitty")).toBe(false);
  });
});

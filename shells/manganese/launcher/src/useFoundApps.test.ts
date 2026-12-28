import { describe, expect, it } from "bun:test";
import { act, renderHook } from "@testing-library/react";

import type { Bookmark, DesktopEntry, FoundApps } from "./found-apps";
import { useFoundApps } from "./useFoundApps";

const EDITOR: DesktopEntry = {
  command: ["gedit"],
  comment: "",
  icon: undefined,
  id: "gedit.desktop",
  name: "Text Editor",
  preview: undefined,
};

const MAIL: Bookmark = {
  icon: undefined,
  name: "Mail",
  url: "https://mail.example.com",
};

/** A search for applications, answered in whatever order a test says. */
const host = () => {
  const asked: { query: string; settle: (found: FoundApps) => void }[] = [];
  const searchApps = (query: string) =>
    new Promise<FoundApps>((settle) => {
      asked.push({ query, settle });
    });
  return {
    answers: async (
      at: number,
      apps: readonly DesktopEntry[],
      bookmarks: readonly Bookmark[] = [],
    ): Promise<void> => {
      const asking = asked[at];
      if (asking === undefined) {
        throw new Error(`nothing was asked at ${at.toString()}`);
      } else {
        await act(async () => {
          asking.settle({ apps, bookmarks });
          await Promise.resolve();
        });
      }
    },
    asked: () => asked.map(({ query }) => query),
    searchApps,
  };
};

/** What the desk had found for the empty box before the launcher opened. */
const OPENING = { apps: [EDITOR], bookmarks: [MAIL] };

describe("useFoundApps", () => {
  it("offers what was found for the empty box without asking again", () => {
    const machine = host();
    const { result } = renderHook(() =>
      useFoundApps(machine.searchApps, "", OPENING),
    );

    expect(machine.asked()).toStrictEqual([]);
    expect(result.current).toStrictEqual(OPENING);
  });

  it("asks for what the box says, and keeps what matches it until it is answered", async () => {
    const machine = host();
    const { result } = renderHook(() =>
      useFoundApps(machine.searchApps, "te", OPENING),
    );

    expect(machine.asked()).toStrictEqual(["te"]);
    expect(result.current).toStrictEqual({ apps: [EDITOR], bookmarks: [] });

    await machine.answers(0, [EDITOR]);

    expect(result.current).toStrictEqual({ apps: [EDITOR], bookmarks: [] });
  });

  it("goes back to what was found for the empty box once it is emptied", async () => {
    const machine = host();
    const { rerender, result } = renderHook(
      ({ query }) => useFoundApps(machine.searchApps, query, OPENING),
      { initialProps: { query: "x" } },
    );
    await machine.answers(0, []);

    rerender({ query: "" });

    expect(result.current).toStrictEqual(OPENING);
  });

  it("keeps the answer to the box when a keystroke ago's arrives after it", async () => {
    const machine = host();
    const { rerender, result } = renderHook(
      ({ query }) => useFoundApps(machine.searchApps, query, OPENING),
      { initialProps: { query: "t" } },
    );
    rerender({ query: "te" });

    await machine.answers(1, []);
    await machine.answers(0, [EDITOR], [MAIL]);

    expect(result.current).toStrictEqual({ apps: [], bookmarks: [] });
  });
});

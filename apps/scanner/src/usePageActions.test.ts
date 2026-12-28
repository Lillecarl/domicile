import { describe, expect, it, mock } from "bun:test";
import { act, renderHook, waitFor } from "@testing-library/react";

import { pagesOf } from "./documents";
import { SCANNED } from "./fake-arrange";
import { fakeService } from "./fake-scanner";
import { useArrange } from "./useArrange";
import { usePageActions } from "./usePageActions";

describe(usePageActions, () => {
  it("keeps a turn made while the page is cut", async () => {
    const developing = Promise.withResolvers<void>();
    const maker = fakeService();
    const { develop } = maker;
    const { result } = renderHook(() => {
      const arrange = useArrange([
        { id: "document", pages: [{ ...SCANNED, id: "page" }] },
      ]);
      const actions = usePageActions({
        arrange,
        chooser: { open: () => Promise.resolve(undefined) },
        deep: false,
        fail: mock(),
        maker: {
          ...maker,
          develop: async (...asked) => {
            await developing.promise;
            return develop(...asked);
          },
        },
        on: new Set(["page"]),
      });
      return { actions, pages: pagesOf(arrange.documents) };
    });
    act(() => {
      result.current.actions.halve();
    });
    act(() => {
      result.current.actions.turn(1);
    });
    developing.resolve();
    await waitFor(() => {
      expect(result.current.pages).toHaveLength(2);
    });
    expect(result.current.pages.map(({ turned }) => turned)).toEqual([1, 1]);
  });

  it("adds the files it can read, and names those it can't", async () => {
    const maker = fakeService();
    const { add } = maker;
    const unread = new Error("not a picture");
    const failed = Promise.withResolvers<[unknown, string]>();
    const { result } = renderHook(() => {
      const arrange = useArrange();
      const actions = usePageActions({
        arrange,
        chooser: {
          open: () => Promise.resolve(["/a.png", "/notes.png", "/b.pdf"]),
        },
        deep: false,
        fail: (...told) => {
          failed.resolve(told);
        },
        maker: {
          ...maker,
          add: (path) =>
            path === "/notes.png" ? Promise.reject(unread) : add(path),
        },
        on: new Set(),
      });
      return { actions, pages: pagesOf(arrange.documents) };
    });
    act(() => {
      result.current.actions.addFiles();
    });
    expect(await failed.promise).toEqual([unread, "Can't add notes.png"]);
    await waitFor(() => {
      expect(result.current.pages).toHaveLength(2);
    });
  });
});

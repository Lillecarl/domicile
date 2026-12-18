import { describe, expect, it } from "bun:test";
import { WEBVIEW_LOADING_CHANGE_EVENT } from "@domicile-desktop/sdk/webview-element";
import type { NextMatchCount } from "./watch-unread";
import {
  UNREAD_CONVERSATIONS,
  watchUnread,
  watchUnreadWith,
} from "./watch-unread";

/** A page whose asks wait until the test answers them, in turn. */
const page = () => {
  const asks: {
    count: number;
    answer: (count: number) => void;
    refuse: (error: unknown) => void;
  }[] = [];
  const next: NextMatchCount = (selector, count) => {
    expect(selector).toBe(UNREAD_CONVERSATIONS);
    return new Promise<number>((answer, refuse) => {
      asks.push({ answer, count, refuse });
    });
  };
  return { asks, next };
};

/** Lets settled promises run their callbacks. */
const settle = async () => {
  for (let turn = 0; turn < 5; turn += 1) {
    await Promise.resolve();
  }
};

/** Runs the retries by hand. */
const byHand = () => {
  const state: { run: (() => void) | undefined; misses: number[] } = {
    misses: [],
    run: undefined,
  };
  return {
    misses: () => state.misses,
    pending: () => state.run !== undefined,
    retry: (run: () => void, misses: number) => {
      state.misses.push(misses);
      state.run = run;
      return () => {
        state.run = undefined;
      };
    },
    run: () => {
      const run = state.run;
      state.run = undefined;
      run?.();
    },
  };
};

describe(watchUnreadWith, () => {
  it("asks for the count now, then for each change from it", async () => {
    const { asks, next } = page();
    const counts: number[] = [];
    watchUnreadWith(next, (count) => {
      counts.push(count);
    });

    expect(asks.map(({ count }) => count)).toEqual([-1]);
    asks[0]?.answer(2);
    await settle();
    asks[1]?.answer(0);
    await settle();

    expect(asks.map(({ count }) => count)).toEqual([-1, 2, 0]);
    expect(counts).toEqual([2, 0]);
  });

  it("reports a page that gives no count, and asks again after a while", async () => {
    const { asks, next } = page();
    const hand = byHand();
    const heard: unknown[] = [];
    const refusal = new DOMException("navigated", "InvalidStateError");
    watchUnreadWith(
      next,
      (count) => {
        heard.push(count);
      },
      hand.retry,
      (error) => {
        heard.push(error);
      },
    );

    asks[0]?.refuse(refusal);
    await settle();
    expect(asks).toHaveLength(1);
    hand.run();
    asks[1]?.answer(1);
    await settle();

    expect(asks.map(({ count }) => count)).toEqual([-1, -1, 1]);
    expect(heard).toEqual([refusal, 1]);
  });

  it("counts misses in a row, from one again after a count", async () => {
    const { asks, next } = page();
    const hand = byHand();
    watchUnreadWith(
      next,
      () => undefined,
      hand.retry,
      () => undefined,
    );

    asks[0]?.refuse(new Error("opening"));
    await settle();
    hand.run();
    asks[1]?.refuse(new Error("opening"));
    await settle();
    hand.run();
    asks[2]?.answer(2);
    await settle();
    asks[3]?.refuse(new Error("navigated"));
    await settle();

    expect(hand.misses()).toEqual([1, 2, 1]);
  });

  it("keeps following when a listener throws", async () => {
    const { asks, next } = page();
    const bug = new Error("a listener's bug");
    const reported: unknown[] = [];
    watchUnreadWith(
      next,
      () => {
        throw bug;
      },
      byHand().retry,
      (error) => {
        reported.push(error);
      },
    );

    asks[0]?.answer(2);
    await settle();

    expect(asks.map(({ count }) => count)).toEqual([-1, 2]);
    expect(reported).toEqual([bug]);
  });

  it("does not ask again at once when the page answers the count it was given", async () => {
    const { asks, next } = page();
    const hand = byHand();
    const missed: unknown[] = [];
    watchUnreadWith(
      next,
      () => undefined,
      hand.retry,
      (error) => {
        missed.push(error);
      },
    );

    asks[0]?.answer(-1);
    await settle();

    expect(asks).toHaveLength(1);
    expect(missed).toHaveLength(1);
    expect(hand.pending()).toBe(true);
  });

  it("reports a view that throws rather than rejects", async () => {
    const hand = byHand();
    const missed: unknown[] = [];
    watchUnreadWith(
      () => {
        throw new DOMException("no page", "InvalidStateError");
      },
      () => undefined,
      hand.retry,
      (error) => {
        missed.push(error);
      },
    );
    await settle();

    expect(missed).toHaveLength(1);
    expect(hand.pending()).toBe(true);
  });

  it("stops following, and asking again, when stopped", async () => {
    const { asks, next } = page();
    const hand = byHand();
    const counts: number[] = [];
    const stop = watchUnreadWith(
      next,
      (count) => {
        counts.push(count);
      },
      hand.retry,
      () => undefined,
    );

    asks[0]?.refuse(new Error("navigated"));
    await settle();
    stop();
    hand.run();
    await settle();

    expect(asks).toHaveLength(1);
    expect(hand.pending()).toBe(false);
    expect(counts).toEqual([]);
  });
});

describe("watchUnread", () => {
  /** A view whose page answers as `page` does. */
  const viewOf = (next: NextMatchCount, url: string) =>
    Object.assign(document.createElement("webview"), {
      loading: false,
      nextMatchCount: next,
      url,
    });

  it("follows the count once the page has loaded", async () => {
    const { asks, next } = page();
    const counts: number[] = [];
    const view = viewOf(next, "");
    watchUnread(view, (count) => {
      counts.push(count);
    });
    expect(asks).toHaveLength(0);

    view.dispatchEvent(new Event(WEBVIEW_LOADING_CHANGE_EVENT));
    asks[0]?.answer(3);
    await settle();

    expect(counts).toEqual([3]);
    expect(asks.map(({ count }) => count)).toEqual([-1, 3]);
  });

  it("follows a page that loaded before it started", () => {
    const { asks, next } = page();
    watchUnread(viewOf(next, "https://messages.google.com/web/"), () => {
      /* not counted here */
    });

    expect(asks).toHaveLength(1);
  });

  it("does not ask while the page is loading", () => {
    const { asks, next } = page();
    const view = Object.assign(viewOf(next, ""), { loading: true });
    watchUnread(view, () => undefined);

    view.dispatchEvent(new Event(WEBVIEW_LOADING_CHANGE_EVENT));

    expect(asks).toHaveLength(0);
  });

  it("starts over on each load, leaving the last page's answer unheard", async () => {
    const { asks, next } = page();
    const counts: number[] = [];
    const view = viewOf(next, "");
    watchUnread(view, (count) => {
      counts.push(count);
    });

    view.dispatchEvent(new Event(WEBVIEW_LOADING_CHANGE_EVENT));
    view.dispatchEvent(new Event(WEBVIEW_LOADING_CHANGE_EVENT));
    asks[0]?.answer(5);
    asks[1]?.answer(1);
    await settle();

    expect(counts).toEqual([1]);
  });

  it("stops following when stopped", async () => {
    const { asks, next } = page();
    const counts: number[] = [];
    const view = viewOf(next, "");
    const stop = watchUnread(view, (count) => {
      counts.push(count);
    });

    view.dispatchEvent(new Event(WEBVIEW_LOADING_CHANGE_EVENT));
    stop();
    asks[0]?.answer(2);
    view.dispatchEvent(new Event(WEBVIEW_LOADING_CHANGE_EVENT));
    await settle();

    expect(counts).toEqual([]);
    expect(asks).toHaveLength(1);
  });
});

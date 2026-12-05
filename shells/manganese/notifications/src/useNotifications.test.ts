import { beforeEach, describe, expect, it, jest } from "bun:test";
import { FakeDomicileHost } from "@domicile-desktop/sdk/fake-host";
import type { Notification } from "@domicile-desktop/sdk/notification";
import type { ToastManager } from "@domicile-desktop/sdk-component-library/Toaster";
import { act, renderHook } from "@testing-library/react";

import { notification } from "./notification.fixture";
import { PauseLength } from "./pause";
import { useNotifications } from "./useNotifications";

/** A fake host whose notifications a test sets. Records the hook's requests. */
const client = () => {
  const fake = new FakeDomicileHost();
  return {
    asked: fake.calls,
    domicile: fake.domicile,
    says: (items: readonly Notification[]) => {
      act(() => {
        fake.set({
          notifications: items.map((item) => ({
            ...item,
            browserWindow: item.browserWindow ?? "",
            icon: item.icon ?? "",
            timeoutMs: item.timeoutMs ?? -1,
          })),
        });
      });
    },
  };
};

/** A toast manager stub that records what it is asked to show and dismiss. */
const toasts = () => {
  const added: unknown[] = [];
  const closed: string[] = [];
  const manager = {
    add: (options: unknown) => {
      added.push(options);
      return "";
    },
    close: (id: string) => {
      closed.push(id);
    },
  } as unknown as ToastManager;
  return { added, closed, manager };
};

/** The time the tests' clock reads, in ms since the epoch. */
const NOW = 1_000_000;

const mounted = (
  uncounted: readonly string[] = [],
  replaced: readonly string[] = [],
) => {
  const host = client();
  const shown = toasts();
  const { result, unmount } = renderHook(() =>
    useNotifications(
      host.domicile,
      shown.manager,
      uncounted,
      replaced,
      () => NOW,
    ),
  );
  return { host, result, shown, unmount };
};

describe("useNotifications", () => {
  beforeEach(() => {
    globalThis.localStorage.clear();
  });

  describe("the list", () => {
    it("is empty until the compositor has said", () => {
      expect(mounted().result.current.items).toEqual([]);
    });

    it("is what the compositor said last, newest first", () => {
      const { host, result } = mounted();
      const older = notification({ id: 1, time: 1 });
      const newer = notification({ id: 2, time: 2 });

      host.says([older, newer]);

      expect(result.current.items).toEqual([newer, older]);
    });
  });

  describe("toasts", () => {
    it("toasts nothing the desk already had when the page connected", () => {
      const { host, shown } = mounted();

      host.says([notification({ id: 1 })]);

      expect(shown.added).toEqual([]);
    });

    it("toasts what arrives after, for as long as it asked", () => {
      const { host, shown } = mounted();
      host.says([]);
      const arrived = notification({
        body: "Ada: lunch?",
        id: 7,
        summary: "New message",
        timeoutMs: 10_000,
      });

      host.says([arrived]);

      expect(shown.added).toEqual([
        {
          data: arrived,
          description: "Ada: lunch?",
          id: "7",
          timeout: 10_000,
          title: "New message",
          type: undefined,
        },
      ]);
    });

    it("marks a critical one as danger", () => {
      const { host, shown } = mounted();
      host.says([]);

      host.says([notification({ id: 8, urgency: "critical" })]);

      expect(shown.added).toEqual([
        expect.objectContaining({ timeout: 0, type: "danger" }),
      ]);
    });

    it("holds them back while paused, but keeps the notification", () => {
      const { host, result, shown } = mounted();
      host.says([]);
      act(() => {
        result.current.pauseFor(PauseLength.UntilResumed);
      });
      const arrived = notification({ id: 7, time: 1 });

      host.says([arrived]);

      expect(shown.added).toEqual([]);
      expect(result.current.items).toEqual([arrived]);
      expect(result.current.unread).toBe(1);
    });

    it("still toasts a critical one while paused", () => {
      const { host, result, shown } = mounted();
      host.says([]);
      act(() => {
        result.current.pauseFor(PauseLength.UntilResumed);
      });

      host.says([notification({ id: 8, urgency: "critical" })]);

      expect(shown.added).toEqual([expect.objectContaining({ id: "8" })]);
    });

    it("takes a toast down when its notification goes", () => {
      // Its application closed it, or it was cleared on another monitor's page.
      const { host, shown } = mounted();
      host.says([notification({ id: 7 })]);

      host.says([]);

      expect(shown.closed).toEqual(["7"]);
    });
  });

  describe("a page in a replaced window's", () => {
    it("is cleared as it arrives, without a toast", () => {
      const { host, result, shown } = mounted([], ["7"]);
      host.says([]);

      host.says([
        notification({ appName: "mail.google.com", browserWindow: "7", id: 7 }),
        notification({ appName: "mail.google.com", browserWindow: "8", id: 8 }),
        notification({ appName: "Work", id: 9 }),
      ]);

      expect(host.asked).toEqual([["dismissNotifications", [7]]]);
      expect(shown.added.map((toast) => (toast as { id: string }).id)).toEqual([
        "8",
        "9",
      ]);
      expect(result.current.items.map(({ id }) => id)).toEqual([9, 8]);
    });
  });

  describe("unread", () => {
    it("counts what arrived since the drawer was last opened", () => {
      const { host, result } = mounted();
      host.says([notification({ id: 1, time: 1 })]);
      host.says([
        notification({ id: 1, time: 1 }),
        notification({ id: 2, time: 2 }),
        notification({ id: 3, time: 3 }),
      ]);

      expect(result.current.unread).toBe(2);

      act(() => {
        result.current.read();
      });

      expect(result.current.unread).toBe(0);
    });

    it("leaves out the senders it is told not to count", () => {
      const { host, result } = mounted(["Work"]);
      host.says([]);
      host.says([
        notification({ appName: "Work", id: 1, time: 1 }),
        notification({ appName: "Firefox", id: 2, time: 2 }),
      ]);

      expect(result.current.unread).toBe(1);
      expect(result.current.items).toHaveLength(2);
    });
  });

  describe("pausing", () => {
    it("is off until paused, and stays paused through a reload", () => {
      const first = mounted();
      expect(first.result.current.pause).toBeUndefined();

      act(() => {
        first.result.current.pauseFor(PauseLength.Hour);
      });
      first.unmount();

      expect(mounted().result.current.pause).toEqual({
        until: NOW + 3_600_000,
      });
    });

    it("resumes when asked", () => {
      const { result } = mounted();
      act(() => {
        result.current.pauseFor(PauseLength.UntilResumed);
      });

      act(() => {
        result.current.resume();
      });

      expect(result.current.pause).toBeUndefined();
    });

    it("resumes by itself when a timed pause ends, and toasts again", () => {
      jest.useFakeTimers();
      const { host, result, shown } = mounted();
      host.says([]);
      act(() => {
        result.current.pauseFor(PauseLength.Hour);
      });

      act(() => {
        jest.advanceTimersByTime(3_600_000);
      });
      host.says([notification({ id: 9 })]);

      expect(result.current.pause).toBeUndefined();
      expect(shown.added).toEqual([expect.objectContaining({ id: "9" })]);
      jest.useRealTimers();
    });

    it("is not paused by a stored pause that has already ended", () => {
      globalThis.localStorage.setItem(
        "notifications-paused:v1",
        JSON.stringify({ until: NOW - 1 }),
      );

      expect(mounted().result.current.pause).toBeUndefined();
    });
  });

  describe("asking the compositor", () => {
    it("clears, presses and replies through the host", () => {
      const { host, result } = mounted();

      result.current.dismiss([7, 8]);
      result.current.invoke(7, "reply");
      result.current.reply(7, "On my way");

      expect(host.asked).toEqual([
        ["dismissNotifications", [7, 8]],
        ["invokeNotificationAction", 7, "reply"],
        ["replyToNotification", 7, "On my way"],
      ]);
    });
  });
});

import { describe, expect, it } from "bun:test";
import { Inbox } from "@domicile-desktop/manganese-notifications/inbox";
import { FakeDomicileHost } from "@domicile-desktop/sdk/fake-host";
import { sharedWatch } from "@domicile-desktop/sdk-react/shared-watch";
import { EnvelopeSimpleIcon } from "@phosphor-icons/react/dist/ssr/EnvelopeSimple";
import { act, renderHook } from "@testing-library/react";

import { useReadOnLook } from "./read-on-look";

const CHAT = "https://chat.example.com/";
const MAIL = "https://mail.example.com/";

/** A notification `id` from `appName`, sent by browser window `window`. */
const sent = (id: number, appName: string, window = "") => ({
  actions: [],
  appName,
  body: "",
  browserWindow: window,
  clickable: true,
  icon: "",
  id,
  summary: "New message",
  time: id,
  timeoutMs: -1,
  urgency: "normal",
});

/** A watched inbox notifying as `notifiesAs`, whose window is app `appId`'s. */
const watched = (appId: string, notifiesAs: string) =>
  Inbox.Watched({
    app: { appId, url: MAIL },
    icon: EnvelopeSimpleIcon,
    name: notifiesAs,
    notifiesAs,
    open: () => undefined,
    read: () => sharedWatch(() => () => undefined),
  });

/** The ids the shell dismissed, call by call. */
const dismissed = (fake: FakeDomicileHost) =>
  fake.calls
    .filter(([method]) => method === "dismissNotifications")
    .map(([, ids]) => ids);

describe(useReadOnLook, () => {
  it("reads what a browser window's page notified once it is looked at", () => {
    const fake = new FakeDomicileHost();
    act(() => {
      fake.openBrowser(CHAT);
      fake.openBrowser(CHAT);
      fake.set({
        notifications: [sent(1, "chat", "1"), sent(2, "chat", "2")],
      });
    });
    const { rerender } = renderHook(
      ({ looking }) => useReadOnLook(fake.domicile, [], looking),
      { initialProps: { looking: undefined as string | undefined } },
    );

    expect(dismissed(fake)).toEqual([]);

    rerender({ looking: "2" });

    expect(dismissed(fake)).toEqual([[2]]);
  });

  it("reads an inbox's notifications when its window is looked at", () => {
    const fake = new FakeDomicileHost();
    act(() => {
      fake.openApp(MAIL, "work-mail", "new");
      fake.set({
        notifications: [sent(1, "Work"), sent(2, "Home"), sent(3, "chat")],
      });
    });

    renderHook(() =>
      useReadOnLook(
        fake.domicile,
        [watched("work-mail", "Work"), watched("home-mail", "Home")],
        "1",
      ),
    );

    expect(dismissed(fake)).toEqual([[1]]);
  });

  it("leaves what arrives while the window is looked at", () => {
    const fake = new FakeDomicileHost();
    act(() => {
      fake.openBrowser(CHAT);
      fake.set({ notifications: [] });
    });
    renderHook(() => useReadOnLook(fake.domicile, [], "1"));

    act(() => {
      fake.set({ notifications: [sent(1, "chat", "1")] });
    });

    expect(dismissed(fake)).toEqual([]);
  });
});

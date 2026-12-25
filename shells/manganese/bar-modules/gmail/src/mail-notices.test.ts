import { afterEach, describe, expect, it } from "bun:test";
import { Err, None, Ok, Some } from "@cprussin/option-result";
import { FakeDesktop } from "@domicile-desktop/sdk/fake-desktop";
import type {
  DbusBody,
  DbusCall,
  DbusSignal,
  Listened,
  Listening,
  SystemError,
} from "@domicile-desktop/sdk/system";
import { Bus, SystemErrorKind } from "@domicile-desktop/sdk/system";
import { favicons } from "@domicile-desktop/system-apps/favicons";
import { inboxAddress } from "./addresses";
import type { Mail } from "./gmail-api";
import { heldBus } from "./held-bus.fixture";
import { EMAIL } from "./held-google.fixture";
import { mailNotices } from "./mail-notices";

const ACCOUNT = { email: EMAIL, nickname: "Work" };

/** Gmail's icon, as a site's icon is looked up. */
const GMAIL_ICON = "data:image/x-icon;base64,AAABAA==";

/** Icons of sites that give none. */
const NO_ICON = favicons(() => Promise.resolve(Ok(None())));

const mail = (n: number): Mail => ({
  from: `Sender ${n.toString()}`,
  id: `m${n.toString()}`,
  receivedAt: n,
  subject: `Subject ${n.toString()}`,
  threadId: `a${n.toString()}`,
});

const arrived = (mail: readonly Mail[]) => ({ arrived: mail, read: [] });

const read = (...ids: readonly string[]) => ({ arrived: [], read: ids });

const closes = (calls: readonly DbusCall[]) =>
  calls
    .filter(({ member }) => member === "CloseNotification")
    .map(({ body }) => body);

/** The server's answer to `Notify`: the notification's id. */
const notified = (id: number) =>
  Ok<DbusBody, SystemError>({ body: [id], signature: "u" });

/** The server's answer to `CloseNotification`. */
const CLOSED = Ok<DbusBody, SystemError>({ body: [], signature: "" });

const pressed = (id: number) => ({
  body: [id, "default"],
  interface: "org.freedesktop.Notifications",
  member: "ActionInvoked",
  path: "/org/freedesktop/Notifications",
  sender: ":1.2",
  signature: "us",
});

/**
 * A desk whose bus answers `replies`; `opened` settles on the first press,
 * with the account and the thread it opens, or `undefined` for the inbox.
 */
const desk = (...replies: Parameters<typeof heldBus>[0]) => {
  const bus = heldBus(replies);
  const fake = new FakeDesktop();
  const opened = Promise.withResolvers<[string, string | undefined]>();
  return {
    bus,
    desk: {
      browser: fake.domicile.browser,
      dbus: bus.dbus,
      session: fake.domicile.session,
    },
    fake,
    open: (_: unknown, email: string, thread: string | undefined) => {
      opened.resolve([email, thread]);
      return () => undefined;
    },
    opened: opened.promise,
  };
};

afterEach(() => {
  globalThis.localStorage.clear();
});

describe("mailNotices", () => {
  it("notifies of a message: the account, its sender and its subject", async () => {
    const { bus, desk: held } = desk(notified(7));

    await mailNotices(held, NO_ICON)(ACCOUNT, arrived([mail(1)]));

    expect(bus.calls).toStrictEqual([
      {
        body: [
          "Work",
          0,
          "mail-unread",
          "Sender 1",
          "Subject 1",
          ["default", "Open"],
          { "image-path": { signature: "s", value: "gmail" } },
          -1,
        ],
        bus: Bus.Session,
        destination: "org.freedesktop.Notifications",
        interface: "org.freedesktop.Notifications",
        member: "Notify",
        path: "/org/freedesktop/Notifications",
        signature: "susssasa{sv}i",
      },
    ]);
  });

  it("draws a message with Gmail's site icon, as the launcher does", async () => {
    const { bus, desk: held } = desk(notified(7));
    const looked: string[] = [];
    const icons = favicons((url) => {
      looked.push(url);
      return Promise.resolve(Ok(Some(GMAIL_ICON)));
    });

    await mailNotices(held, icons)(ACCOUNT, arrived([mail(1)]));

    expect(looked).toStrictEqual([inboxAddress(EMAIL)]);
    expect(bus.calls[0]?.body?.[6]).toStrictEqual({
      "image-path": { signature: "s", value: GMAIL_ICON },
    });
  });

  it("notifies of several messages oldest first, so the newest shows on top", async () => {
    const { bus, desk: held } = desk(notified(7), notified(8));

    await mailNotices(held, NO_ICON)(ACCOUNT, arrived([mail(2), mail(1)]));

    expect(bus.calls.map(({ body }) => body?.[3])).toStrictEqual([
      "Sender 1",
      "Sender 2",
    ]);
  });

  it("opens a pressed message in its account's Gmail window, and only for its own notifications", async () => {
    const { bus, desk: held, open, opened } = desk(notified(7));
    const notify = mailNotices(held, NO_ICON, open);

    await notify(ACCOUNT, arrived([mail(1)]));
    await bus.send(pressed(6));
    await bus.send(pressed(7));

    expect(await opened).toStrictEqual([EMAIL, "a1"]);
    await notify(ACCOUNT, read("m1"));
    expect(closes(bus.calls)).toStrictEqual([]);
  });

  it("stops an earlier press's wait for Gmail on a later press", async () => {
    const { bus, desk: held } = desk(notified(7), notified(8));
    const stopped = Promise.withResolvers<string | undefined>();
    const notify = mailNotices(held, NO_ICON, (_, __, thread) => () => {
      stopped.resolve(thread);
    });

    await notify(ACCOUNT, arrived([mail(2), mail(1)]));
    await bus.send(pressed(7));
    await bus.send(pressed(8));

    expect(await stopped.promise).toBe("a1");
  });

  it("closes a message's notification once it is read, and no other", async () => {
    const { bus, desk: held } = desk(notified(7), notified(8), CLOSED);
    const notify = mailNotices(held, NO_ICON);

    await notify(ACCOUNT, arrived([mail(2), mail(1)]));
    await notify(ACCOUNT, read("m1", "m9"));

    expect(closes(bus.calls)).toStrictEqual([[7]]);
  });

  it("closes a notification for many messages once all are read", async () => {
    const { bus, desk: held } = desk(notified(7), CLOSED);
    const notify = mailNotices(held, NO_ICON);

    await notify(ACCOUNT, arrived([mail(4), mail(3), mail(2), mail(1)]));
    await notify(ACCOUNT, read("m1", "m2", "m3"));
    expect(closes(bus.calls)).toStrictEqual([]);
    await notify(ACCOUNT, read("m4"));

    expect(closes(bus.calls)).toStrictEqual([[7]]);
  });

  it("notifies of many messages at once as one, which opens the inbox", async () => {
    const { bus, desk: held, open, opened } = desk(notified(7));

    await mailNotices(
      held,
      NO_ICON,
      open,
    )(ACCOUNT, arrived([mail(4), mail(3), mail(2), mail(1)]));
    await bus.send(pressed(7));

    expect(bus.calls.map(({ body }) => body?.slice(3, 5))).toStrictEqual([
      ["4 new emails", "Sender 4, Sender 3, Sender 2, and 1 more"],
    ]);
    expect(await opened).toStrictEqual([EMAIL, undefined]);
  });

  it("names each sender once", async () => {
    const { bus, desk: held } = desk(notified(7));

    await mailNotices(held, NO_ICON)(
      ACCOUNT,
      arrived([mail(1), mail(1), mail(2), mail(1)]),
    );

    expect(bus.calls[0]?.body?.[4]).toBe("Sender 1 and Sender 2");
  });

  it("forgets its notifications once the compositor restarts", async () => {
    const { bus, desk: held, open, opened } = desk(notified(7), notified(8));
    const notify = mailNotices(held, NO_ICON, open);

    await notify(ACCOUNT, arrived([mail(1)]));
    await bus.miss();
    await bus.send(pressed(7));
    await notify(ACCOUNT, arrived([mail(2)]));
    await bus.send(pressed(8));

    expect(await opened).toStrictEqual([EMAIL, "a2"]);
  });

  it("opens a message notified before the shell reloaded", async () => {
    const before = desk(notified(7));
    await mailNotices(before.desk, NO_ICON)(ACCOUNT, arrived([mail(1)]));

    const after = desk();
    mailNotices(after.desk, NO_ICON, after.open);
    await after.bus.send(pressed(7));

    expect(await after.opened).toStrictEqual([EMAIL, "a1"]);
  });

  it("opens a message notified before the shell reloaded at a locked desk", async () => {
    const before = desk(notified(7));
    await mailNotices(before.desk, NO_ICON)(ACCOUNT, arrived([mail(1)]));

    const after = desk();
    after.fake.set({ session: { locked: true } });
    const heard: string[] = [];
    mailNotices(
      {
        ...after.desk,
        dbus: {
          ...after.bus.dbus,
          match: (match) => {
            heard.push(after.desk.session.locked === true ? "locked" : "open");
            return after.bus.dbus.match(match);
          },
        },
      },
      NO_ICON,
      after.open,
    );
    expect(heard).toStrictEqual([]);

    after.fake.set({ session: { locked: false } });
    after.fake.set({ session: { locked: true } });
    after.fake.set({ session: { locked: false } });
    await after.bus.send(pressed(7));

    expect(await after.opened).toStrictEqual([EMAIL, "a1"]);
    expect(heard).toStrictEqual(["open"]);
  });

  it("closes a notification from before the shell reloaded once its message is read", async () => {
    const before = desk(notified(7));
    await mailNotices(before.desk, NO_ICON)(ACCOUNT, arrived([mail(1)]));

    const after = desk(CLOSED);
    await mailNotices(after.desk, NO_ICON)(ACCOUNT, read("m1"));

    expect(closes(after.bus.calls)).toStrictEqual([[7]]);
  });

  it("listens for presses again after a refusal, as while locked", async () => {
    const { bus, desk: held } = desk(notified(7));
    const refusals = [
      Err<Listening<Listened<DbusSignal>>, SystemError>({
        kind: SystemErrorKind.Locked,
        message: "the desktop is locked",
      }),
    ];
    const notify = mailNotices(
      {
        ...held,
        dbus: {
          ...bus.dbus,
          match: (match) => {
            const refusal = refusals.shift();
            return refusal === undefined
              ? bus.dbus.match(match)
              : Promise.resolve(refusal);
          },
        },
      },
      NO_ICON,
    );

    await expect(notify(ACCOUNT, arrived([mail(1)]))).rejects.toThrow("locked");
    await notify(ACCOUNT, arrived([mail(2)]));

    expect(bus.calls.map(({ body }) => body?.[3])).toStrictEqual(["Sender 2"]);
  });

  it("fails when the notification server refuses", async () => {
    const { desk: held } = desk(
      Err<DbusBody, SystemError>({
        kind: SystemErrorKind.Dbus,
        message: "org.freedesktop.DBus.Error.ServiceUnknown",
      }),
    );

    await expect(
      mailNotices(held, NO_ICON)(ACCOUNT, arrived([mail(1)])),
    ).rejects.toThrow("ServiceUnknown");
  });
});

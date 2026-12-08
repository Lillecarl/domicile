import type { Inbox } from "@domicile-desktop/manganese-notifications/inbox";
import { InboxKind } from "@domicile-desktop/manganese-notifications/inbox";
import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import { useEffect, useEffectEvent } from "react";

/**
 * Reads the notifications of browser window `looking` (the engine's id) once
 * it is the window the user looks at, as the compositor reads an
 * application's when its window takes the keyboard: what its page notified,
 * and, for an inbox's window, what the inbox notified. Sites seldom close
 * their own once read. What arrives while it is looked at stays.
 */
export const useReadOnLook = (
  domicile: Pick<Domicile, "browser" | "notifications">,
  inboxes: readonly Inbox[],
  looking: string | undefined,
): void => {
  // An effect event, so only a new look reads, not a new list or inbox.
  const read = useEffectEvent((window: string) => {
    const appId = domicile.browser.windows?.find(
      ({ id }) => id === window,
    )?.appId;
    const senders = inboxes
      .filter((inbox) => appId !== undefined && appIdOf(inbox) === appId)
      .map(({ notifiesAs }) => notifiesAs);
    const ids = (domicile.notifications.list ?? [])
      .filter(
        ({ appName, browserWindow }) =>
          browserWindow === window || senders.includes(appName),
      )
      .map(({ id }) => id);
    if (ids.length > 0) {
      domicile.notifications.dismiss(ids);
    }
  });
  useEffect(() => {
    if (looking !== undefined) {
      read(looking);
    }
  }, [looking]);
};

/**
 * The app id of the window `inbox` opens in, when the inbox notifies its
 * news itself. A window inbox's page notifies its own, read by its window.
 */
const appIdOf = (inbox: Inbox): string | undefined => {
  switch (inbox.kind) {
    case InboxKind.Watched: {
      return inbox.app?.appId;
    }
    case InboxKind.Window: {
      return undefined;
    }
  }
};

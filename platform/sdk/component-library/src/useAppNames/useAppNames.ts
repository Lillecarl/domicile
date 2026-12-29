import type { Session } from "@domicile-desktop/sdk/desktop/session";
import { logger } from "@domicile-desktop/sdk/logger";
import { appIdName } from "@domicile-desktop/system-apps/app-id-name";
import type { AppsDesktop } from "@domicile-desktop/system-apps/apps-desktop";
import type { DescribedApp } from "@domicile-desktop/system-apps/describe-apps";
import { describeApps } from "@domicile-desktop/system-apps/describe-apps";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

const log = logger("components");

/** An application as a dialog or indicator shows it. */
export type App = {
  name: string;
  /** A `data:` URL, or `undefined` for none. */
  icon: string | undefined;
};

/** What {@link useAppNames} reads: the applications, and when the desktop is locked. */
export type NamingDesktop = AppsDesktop & {
  readonly session: Pick<Session, "locked" | "on">;
};

/**
 * Names each application by its desktop entry, with its icon, reading the
 * entries for `ids` again when they change and when the desktop unlocks, since
 * it refuses reads while locked. An id with no entry, or not read yet, is named
 * by its readable form; the empty id is "An application".
 */
export const useAppNames = (
  domicile: NamingDesktop,
  ids: readonly string[],
): ((appId: string) => App) => {
  const [described, setDescribed] = useState<ReadonlyMap<string, DescribedApp>>(
    new Map(),
  );
  // The array is new on every push; its contents are what change.
  const key = [...new Set(ids.filter((id) => id !== ""))].toSorted().join("\n");
  const locked = useLocked(domicile.session);

  useEffect(() => {
    if (key === "" || locked) {
      return undefined;
    } else {
      let current = true;
      describeApps(domicile, key.split("\n"))
        .then((result) => {
          result.match({
            Err: (error) => {
              throw new Error(
                `could not read the applications: ${error.message}`,
              );
            },
            Ok: (found) => {
              if (current) {
                setDescribed(new Map(found.map((app) => [app.id, app])));
              }
            },
          });
        })
        .catch((error: unknown) => {
          log.error("Could not name the applications", error);
        });
      return () => {
        current = false;
      };
    }
  }, [domicile, key, locked]);

  return useCallback((appId) => app(described, appId), [described]);
};

/** Whether the desktop is locked. */
const useLocked = (session: NamingDesktop["session"]): boolean => {
  const subscribe = useCallback(
    (onChange: () => void) => session.on("lockchange", onChange),
    [session],
  );
  return useSyncExternalStore(subscribe, () => session.locked === true);
};

/** `appId` as `described` names it. */
const app = (
  described: ReadonlyMap<string, DescribedApp>,
  appId: string,
): App => {
  const entry = described.get(appId);
  if (entry === undefined) {
    return {
      icon: undefined,
      name: appId === "" ? "An application" : appIdName(appId),
    };
  } else {
    return { icon: entry.icon, name: entry.name };
  }
};

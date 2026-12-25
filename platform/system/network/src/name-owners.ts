// Hearing a service start: the bus's `NameOwnerChanged`.

import type { DbusSignal, Listened } from "@domicile-desktop/sdk/system";
import { Bus, ListenedKind } from "@domicile-desktop/sdk/system";
import { z } from "zod";

/** The system bus saying a name's owner changed. */
export const NAME_OWNERS = {
  bus: Bus.System,
  interface: "org.freedesktop.DBus",
  member: "NameOwnerChanged",
  path: "/org/freedesktop/DBus",
  sender: "org.freedesktop.DBus",
};

/**
 * Whether what a {@link NAME_OWNERS} match heard says one of `names` started,
 * or may have while the compositor restarted.
 */
export const startedOneOf = (
  names: readonly string[],
  heard: Listened<DbusSignal>,
): boolean => {
  switch (heard.kind) {
    case ListenedKind.Missed: {
      return true;
    }
    case ListenedKind.Heard: {
      const [changed, , owner] = z
        .tuple([z.string(), z.string(), z.string()])
        .parse(heard.item.body);
      return owner !== "" && names.includes(changed);
    }
  }
};

// What the engine says of the browser windows it lists, as React hooks.

import type { BrowserWindow } from "@domicile-desktop/sdk/desktop/browser";
import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import { useCallback, useMemo, useSyncExternalStore } from "react";

import { browserWindowId } from "./window";

/**
 * Whether the engine is capturing browser window `engineId`'s page alone, as
 * a screenshot, a picker's preview or a screen cast of it does. `undefined`
 * for a window that is not a browser window.
 */
export const useCaptured = (
  domicile: Pick<Domicile, "browser">,
  engineId: string | undefined,
): boolean => useListedAs(domicile, engineId, ({ isCaptured }) => isCaptured);

/**
 * Whether the engine unloaded browser window `engineId`'s page to free its
 * memory. `false` for a window that is not a browser window.
 */
export const useDiscarded = (
  domicile: Pick<Domicile, "browser">,
  engineId: string | undefined,
): boolean => useListedAs(domicile, engineId, ({ isDiscarded }) => isDiscarded);

/**
 * The window ids of the browser windows the engine is capturing alone, as
 * {@link useCaptured} says of one.
 */
export const useCapturedWindows = (
  domicile: Pick<Domicile, "browser">,
): ReadonlySet<string> =>
  useListedWindows(domicile, ({ isCaptured }) => isCaptured);

/**
 * The window ids of the browser windows an agent opened (`domicile open
 * --agent`), and those the pages in them opened, whichever seat holds them now.
 */
export const useAgentsOpenedWindows = (
  domicile: Pick<Domicile, "browser">,
): ReadonlySet<string> => useListedWindows(domicile, isFromAnAgent);

/** Whether an agent opened `window`, or a page in a window that is from one. */
const isFromAnAgent = (
  { agent, opener }: BrowserWindow,
  listed: readonly BrowserWindow[],
): boolean => {
  // A window lists after its opener, so the search ends.
  const at = listed.findIndex(({ id }) => id === opener);
  const openedBy = listed[at];
  return (
    agent !== undefined ||
    (openedBy !== undefined && isFromAnAgent(openedBy, listed.slice(0, at)))
  );
};

/** The window ids of the browser windows the engine lists that are `kept`. */
const useListedWindows = (
  domicile: Pick<Domicile, "browser">,
  kept: (window: BrowserWindow, listed: readonly BrowserWindow[]) => boolean,
): ReadonlySet<string> => {
  const subscribe = useCallback(
    (changed: () => void) => domicile.browser.on("change", changed),
    [domicile],
  );
  // A string, so the snapshot is the same while the list is.
  const listed = useSyncExternalStore(subscribe, () =>
    (domicile.browser.windows ?? [])
      .filter((window, _at, listed) => kept(window, listed))
      .map(({ id }) => browserWindowId(id))
      .join("\n"),
  );
  return useMemo(
    () => new Set(listed === "" ? [] : listed.split("\n")),
    [listed],
  );
};

/**
 * Whether the engine lists browser window `engineId` as `kept`. `false` for a
 * window that is not a browser window.
 */
const useListedAs = (
  domicile: Pick<Domicile, "browser">,
  engineId: string | undefined,
  kept: (window: BrowserWindow) => boolean,
): boolean => {
  const subscribe = useCallback(
    (changed: () => void) => domicile.browser.on("change", changed),
    [domicile],
  );
  return useSyncExternalStore(
    subscribe,
    () =>
      engineId !== undefined &&
      (domicile.browser.windows?.some(
        (window) => window.id === engineId && kept(window),
      ) ??
        false),
  );
};

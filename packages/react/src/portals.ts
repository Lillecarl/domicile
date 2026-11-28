import type { Portals } from "@domicile-desktop/sdk/desktop/portals";
import type {
  BoundShortcut,
  Capturing,
  PortalAnswer,
  PortalRequest,
  PortalWallpaper,
} from "@domicile-desktop/sdk/portal";
import { useMemo } from "react";

import { useDomicile } from "./domicile-provider";
import { useWatch } from "./use-watch";

/** A portal request no one has answered yet, with the answer to give it. */
export type OpenPortalRequest = PortalRequest & {
  /** Answer this request. The first answer to reach the compositor wins. */
  answer: (answer: PortalAnswer) => void;
};

/** What {@link usePortalRequests} needs of the desktop. */
export type PortalRequestsDesktop = {
  readonly portals: Pick<Portals, "answer" | "on" | "requests">;
};

/** No requests; one array, so the empty list is stable across renders. */
const NO_REQUESTS: readonly PortalRequest[] = [];

/**
 * Every open portal request, oldest first, each with its own `answer`. A
 * request leaves once the compositor drops it, answered or withdrawn. Empty
 * until the compositor's first push.
 */
export const usePortalRequests = (
  domicile: PortalRequestsDesktop,
): readonly OpenPortalRequest[] => {
  const { portals } = domicile;
  const requests =
    useWatch(portals, "change", () => portals.requests) ?? NO_REQUESTS;
  return useMemo(
    () =>
      requests.map((request) => ({
        ...request,
        answer: (answer: PortalAnswer) => {
          portals.answer(request.id, answer);
        },
      })),
    [portals, requests],
  );
};

// Each below is `undefined` until the compositor's first push.

/** Every session that controls or captures input. */
export const useCapturing = (): readonly Capturing[] | undefined => {
  const { portals } = useDomicile();
  return useWatch(portals, "change", () => portals.capturing);
};

/** Every chord applications hold through the GlobalShortcuts portal. */
export const useBoundShortcuts = (): readonly BoundShortcut[] | undefined => {
  const { portals } = useDomicile();
  return useWatch(portals, "change", () => portals.boundShortcuts);
};

/** The pictures applications set through the Wallpaper portal. */
export const usePortalWallpaper = (): PortalWallpaper | undefined => {
  const { portals } = useDomicile();
  return useWatch(portals, "change", () => portals.wallpaper);
};

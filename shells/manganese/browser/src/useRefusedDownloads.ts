import { hostOf } from "@domicile-desktop/manganese-page-requests/site-host";
import type { SitePermission } from "@domicile-desktop/manganese-page-requests/site-permissions";
import type { PermissionRequest } from "@domicile-desktop/manganese-page-requests/usePermissionRequest";
import { useCallback, useMemo, useState } from "react";

/** Whether a page may download, for its window. */
export type RefusedDownloads = {
  /** To call as the user reloads the page or goes to an address. */
  forget: () => void;
  /** Whether the engine drops every download the page starts. */
  refused: boolean;
  /** The request given, which is noted as it is refused. */
  request: PermissionRequest | undefined;
};

/**
 * Follows whether the user refused `request`, a page's to download several
 * files at once, by blocking or closing it.
 *
 * The engine then drops all of the page's downloads, single ones too, until
 * the user allows the site, reloads the page, or goes to an address or another
 * site. It reports none of them, so this keeps count itself.
 */
export const useRefusedDownloads = (
  request: PermissionRequest | undefined,
  url: string,
  permissions: readonly SitePermission[],
): RefusedDownloads => {
  const host = hostOf(url);
  // The site whose downloads were refused. A page such as a local file has no
  // host, so the site is an object.
  const [refused, setRefused] = useState<
    { host: string | undefined } | undefined
  >(undefined);
  const allowed = permissions.some(
    ({ permission, setting }) =>
      permission === "automatic-downloads" && setting === "allow",
  );
  if (refused !== undefined && (refused.host !== host || allowed)) {
    setRefused(undefined);
  }

  const forget = useCallback(() => {
    setRefused(undefined);
  }, []);
  const noted = useMemo(
    () =>
      request?.permissions.includes("automatic-downloads") === true
        ? {
            ...request,
            deny: () => {
              setRefused({ host });
              request.deny();
            },
            dismiss: () => {
              setRefused({ host });
              request.dismiss();
            },
          }
        : request,
    [host, request],
  );
  return { forget, refused: refused !== undefined, request: noted };
};

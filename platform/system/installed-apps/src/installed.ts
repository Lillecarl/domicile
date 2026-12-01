// The applications a launcher lists: those installed on the desk that are
// not `NoDisplay`. The compositor reads them; see `domicile.apps`.

import type { Result } from "@cprussin/option-result";
import type { InstalledApp, SystemError } from "@domicile-desktop/sdk/system";
import type { AppsDesktop } from "./apps-desktop";

/**
 * Every application to list, unordered. A `Terminal` one runs in the desk's
 * terminal, and is left out on a desk whose config names none.
 */
export const installedApps = async (
  domicile: Pick<AppsDesktop, "apps">,
): Promise<Result<InstalledApp[], SystemError>> =>
  (await domicile.apps.installed()).map((apps) =>
    apps.filter(({ noDisplay }) => !noDisplay),
  );

import type { Result } from "@cprussin/option-result";
import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import type { SystemError } from "@domicile-desktop/sdk/system";
import { onceUnlocked } from "@domicile-desktop/system-bluetooth/once-unlocked";

import type { BluetoothActions } from "./bluetooth-actions";

/**
 * Stops scanning on `adapter`, once the desktop unlocks if the lock refuses
 * it, as when locking closed the panel. BlueZ scans until it is asked to stop.
 */
export const stopScanning = (
  host: Domicile,
  actions: Pick<BluetoothActions, "stopDiscovery">,
  adapter: string,
): Promise<Result<"done", SystemError>> =>
  onceUnlocked(host.session, () => actions.stopDiscovery(host, adapter));

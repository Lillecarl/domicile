// The modules Electron's typings mark as macOS's, which an app finds on Linux
// too, with little in them.

import { EventEmitter } from "node:events";

/** Electron's `inAppPurchase`, which sells nothing on Linux. */
export const createInAppPurchase = () =>
  Object.assign(new EventEmitter(), {
    canMakePayments: () => false,
    getReceiptURL: () => "",
    purchaseProduct: (_product: string, _options?: unknown) =>
      Promise.reject(
        new Error("The inAppPurchase module can only be used on macOS"),
      ),
  });

/** Electron's `pushNotifications`, which on Linux is only an emitter. */
export const createPushNotifications = () => new EventEmitter();

/** Electron's `ShareMenu`: with nothing to share to, it shows nothing. */
export class ShareMenu {
  readonly popup = (_options?: unknown) => undefined;
  readonly closePopup = (_window?: unknown) => undefined;
}

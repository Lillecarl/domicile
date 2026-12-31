import { describe, expect, it } from "bun:test";

import { createInAppPurchase } from "./mac-modules.ts";

describe(createInAppPurchase, () => {
  it("sells nothing, as Electron on Linux", async () => {
    const inAppPurchase = createInAppPurchase();

    expect(inAppPurchase.canMakePayments()).toBe(false);
    expect(inAppPurchase.getReceiptURL()).toBe("");
    await expect(inAppPurchase.purchaseProduct("pro")).rejects.toThrow(
      "can only be used on macOS",
    );
  });
});

import { describe, expect, it } from "bun:test";
import { appDesktop } from "@domicile-desktop/sdk/desktop/app-desktop";
import { desktop } from "@domicile-desktop/sdk/desktop/desktop";
import { FakeDomicileHost } from "@domicile-desktop/sdk/fake-host";
import {
  lockScreenReadouts,
  recordingHost,
  setLockReadoutsRequest,
  systemRequests,
} from "@domicile-desktop/test-support/lock-screen-readouts";

import { watchBattery } from "./battery";
import { lockScreenReadouts as exported } from "./lock-screen";

describe("on a lock screen", () => {
  it("sends the list recorded for it", async () => {
    const fake = new FakeDomicileHost();
    const { session } = desktop(fake.host);
    session.setLockReadouts(exported).catch(() => undefined);
    await Promise.resolve();
    expect(systemRequests(fake.calls)).toEqual([
      setLockReadoutsRequest("system-battery"),
    ]);
  });

  it("sends only the recorded readouts", async () => {
    const { host, sent } = recordingHost();

    await watchBattery(appDesktop(host));

    expect(sent).toEqual(lockScreenReadouts("system-battery"));
  });
});

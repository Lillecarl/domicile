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

import { watchBluetooth } from "./bluetooth";
import { lockScreenReadouts as exported } from "./lock-screen";

describe("on a lock screen", () => {
  it("sends the list recorded for it", async () => {
    const fake = new FakeDomicileHost();
    const { session } = desktop(fake.host);
    session.setLockReadouts(exported).catch(() => undefined);
    await Promise.resolve();
    expect(systemRequests(fake.calls)).toEqual([
      setLockReadoutsRequest("system-bluetooth"),
    ]);
  });

  it("sends only the recorded readouts", async () => {
    const { host, sent } = recordingHost();
    const read = Promise.withResolvers<void>();

    const stop = watchBluetooth(appDesktop(host), () => {
      read.resolve();
    });
    await read.promise;
    stop();

    expect(sent).toEqual(lockScreenReadouts("system-bluetooth"));
  });
});

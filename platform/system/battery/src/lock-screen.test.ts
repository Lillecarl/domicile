import { describe, expect, it } from "bun:test";
import { appDesktop } from "@domicile-desktop/sdk/desktop/app-desktop";
import { wireLockReadout } from "@domicile-desktop/sdk/lock-readout";
import {
  exportedReadouts,
  lockScreenReadouts,
  recordingHost,
} from "@domicile-desktop/test-support/lock-screen-readouts";

import { watchBattery } from "./battery";
import { lockScreenReadouts as exported } from "./lock-screen";

describe("on a lock screen", () => {
  it("exports the list recorded for it", () => {
    expect(exported.map(wireLockReadout)).toEqual(
      exportedReadouts("system-battery"),
    );
  });

  it("sends only the recorded readouts", async () => {
    const { host, sent } = recordingHost();

    await watchBattery(appDesktop(host));

    expect(sent).toEqual(lockScreenReadouts("system-battery"));
  });
});

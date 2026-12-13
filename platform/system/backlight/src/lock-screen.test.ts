import { describe, expect, it } from "bun:test";
import { Ok } from "@cprussin/option-result";
import { appDesktop } from "@domicile-desktop/sdk/desktop/app-desktop";
import { desktop } from "@domicile-desktop/sdk/desktop/desktop";
import { FakeDomicileHost } from "@domicile-desktop/sdk/fake-host";
import type {
  DbusCall,
  Listened,
  Listening,
  SystemError,
} from "@domicile-desktop/sdk/system";
import {
  lockScreenReadouts,
  recordingHost,
  setLockReadoutsRequest,
  systemRequests,
} from "@domicile-desktop/test-support/lock-screen-readouts";
import { fakeSysfs, THINKPAD } from "./fake-system";
import { lockScreenReadouts as exported } from "./lock-screen";
import { brightnessSetter } from "./set-brightness";
import { watchAmbientLight } from "./watch-ambient-light";
import { watchBrightness } from "./watch-brightness";

/** iio-sensor-proxy's properties on a machine with a light sensor. */
const SENSORS = {
  HasAmbientLight: { signature: "b", value: true },
  LightLevel: { signature: "d", value: 120 },
};

describe("on a lock screen", () => {
  it("sends the list recorded for it", async () => {
    const fake = new FakeDomicileHost();
    const { session } = desktop(fake.host);
    session.setLockReadouts(exported).catch(() => undefined);
    await Promise.resolve();
    expect(systemRequests(fake.calls)).toEqual([
      setLockReadoutsRequest("system-backlight"),
    ]);
  });

  it("sends only the recorded readouts", async () => {
    const { host, sent } = recordingHost();
    const recorded = appDesktop(host);
    const sysfs = fakeSysfs(THINKPAD).host;

    // A watch of the kernel's changes reads the kernel, as `/sys` does: the
    // lock lets it through, and it is no readout.
    const watch = await watchBrightness(
      {
        files: {
          ...sysfs.files,
          watchDevices: () =>
            Promise.resolve(
              Ok<Listening<Listened<string>>, SystemError>({
                ended: new Promise(() => {
                  /* runs until stopped */
                }),
                items: new ReadableStream(),
                stop: () => undefined,
              }),
            ),
        },
      },
      () => undefined,
      () => () => undefined,
    );
    expect(watch.isOk()).toBe(true);
    await brightnessSetter({ ...sysfs, dbus: recorded.dbus })(0.5);
    // Recorded as sent, answered as a machine with a sensor answers.
    await watchAmbientLight({
      dbus: {
        call: (call: DbusCall) => {
          recorded.dbus.call(call).catch(() => undefined);
          return Promise.resolve(Ok({ body: [SENSORS], signature: "a{sv}" }));
        },
        match: recorded.dbus.match,
      },
    });

    expect(sent).toEqual(lockScreenReadouts("system-backlight"));
  });
});

import { describe, expect, it } from "bun:test";
import { Err } from "@cprussin/option-result";
import { FakeDesktop } from "@domicile-desktop/sdk/fake-desktop";
import { SystemErrorKind } from "@domicile-desktop/sdk/system";

import { answerBacklight, THINKPAD_BACKLIGHT } from "./fixture";
import { hostBacklight } from "./host-backlight";

/** Let every answered call settle. */
const settle = () => new Promise((settled) => setTimeout(settled, 0));

describe("hostBacklight", () => {
  it("watches the backlight through the kernel's changes and /sys", async () => {
    const fake = new FakeDesktop();
    answerBacklight(fake, THINKPAD_BACKLIGHT);

    const level = await new Promise((resolve) => {
      hostBacklight(fake.domicile).watch(resolve);
    });

    expect(level).toBe(0.6);
    expect(fake.calls).toContainEqual(["files.watchDevices", ["backlight"]]);
  });

  it("stops the watch when it stops", async () => {
    const fake = new FakeDesktop();
    const changes = answerBacklight(fake, THINKPAD_BACKLIGHT);
    const stop = hostBacklight(fake.domicile).watch(() => undefined);
    await settle();

    stop();
    await settle();

    expect(changes.stopped).toBe(true);
  });

  it("sets the level through logind", async () => {
    const fake = new FakeDesktop();
    answerBacklight(fake, THINKPAD_BACKLIGHT);

    hostBacklight(fake.domicile).set(0.5);
    await settle();

    expect(fake.calls).toContainEqual([
      "dbus.call",
      expect.objectContaining({
        body: ["backlight", "acpi_video0", 8],
        member: "SetBrightness",
      }),
    ]);
  });

  it("says when logind refuses a level", async () => {
    const fake = new FakeDesktop();
    answerBacklight(fake, THINKPAD_BACKLIGHT);
    fake.answer("dbus.call", () =>
      Err({ kind: SystemErrorKind.PermissionDenied, message: "no" }),
    );

    const refused = await new Promise((resolve) => {
      hostBacklight(fake.domicile).set(0.5, () => {
        resolve("refused");
      });
    });

    expect(refused).toBe("refused");
  });
});

import { describe, expect, it } from "bun:test";
import { Err } from "@cprussin/option-result";
import type { InstalledApp, SystemError } from "@domicile-desktop/sdk/system";
import { SystemErrorKind } from "@domicile-desktop/sdk/system";

import { fakeDesktop, installedApp } from "./fake-desktop";
import { installedApps } from "./installed";

describe("installedApps", () => {
  it("lists the desk's applications but those not to display", async () => {
    const system = fakeDesktop({}, undefined, undefined, {
      installed: [
        installedApp("editor.desktop", "Editor"),
        installedApp("zenity.desktop", "Zenity", { noDisplay: true }),
      ],
    });

    const listed = (await installedApps(system)).unwrapOr([]);

    expect(listed.map(({ id }) => id)).toStrictEqual(["editor.desktop"]);
  });

  it("fails when the desktop refuses to list them", async () => {
    const system = fakeDesktop({});
    const locked = {
      ...system,
      apps: {
        ...system.apps,
        installed: () =>
          Promise.resolve(
            Err<InstalledApp[], SystemError>({
              kind: SystemErrorKind.Locked,
              message: "locked",
            }),
          ),
      },
    };

    expect(await installedApps(locked)).toStrictEqual(
      Err({ kind: SystemErrorKind.Locked, message: "locked" }),
    );
  });
});

import { describe, expect, it } from "bun:test";
import { Ok, Some } from "@cprussin/option-result";
import { fakeDesktop } from "@domicile-desktop/system-apps/fake-desktop";

import { menuIcons } from "./menu-icons";

const SYMBOLIC = { symbolic: true, url: "data:image/svg+xml;base64,eA==" };

describe("menuIcons", () => {
  it("finds menu-sized action and status icons, before apps, in the config's icon theme", async () => {
    const desktop = fakeDesktop({}, undefined, undefined, {
      icons: { exit: SYMBOLIC },
    });
    const icons = await menuIcons(desktop, () => Promise.resolve("Adwaita"));

    expect(await icons.andThenAsync((icon) => icon("exit"))).toStrictEqual(
      Ok(Some(SYMBOLIC)),
    );
    expect(desktop.iconQueries).toStrictEqual([
      {
        names: ["exit"],
        query: {
          contexts: ["actions", "status", "devices", "apps"],
          size: 16,
          theme: "Adwaita",
        },
      },
    ]);
  });
});

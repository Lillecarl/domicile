import { describe, expect, it } from "bun:test";
import type { Option, Result } from "@cprussin/option-result";
import { Err, None, Ok, Some } from "@cprussin/option-result";
import type { FoundIcon, SystemError } from "@domicile-desktop/sdk/system";
import { SystemErrorKind } from "@domicile-desktop/sdk/system";

import { appIcons, themedIcons } from "./app-icons";
import { fakeDesktop } from "./fake-desktop";

const PNG = "data:image/png;base64,cG5n";

describe("appIcons", () => {
  it("finds an app's icon at a launcher row's size in hicolor alone by default", async () => {
    const system = fakeDesktop({}, undefined, undefined, {
      icons: { editor: PNG },
    });
    const icon = appIcons(system);

    expect(await icon("editor")).toStrictEqual(Ok(Some(PNG)));
    expect(await icon("missing")).toStrictEqual(Ok(None()));
    expect(system.iconQueries).toStrictEqual([
      {
        names: ["editor"],
        query: { contexts: ["apps"], size: 48, theme: undefined },
      },
      {
        names: ["missing"],
        query: { contexts: ["apps"], size: 48, theme: undefined },
      },
    ]);
  });

  it("asks for the theme, size and contexts it is given", async () => {
    const system = fakeDesktop({});
    await appIcons(system, ["status", "apps"], { size: 16, theme: "Papirus" })(
      "sync",
    );

    expect(system.iconQueries).toStrictEqual([
      {
        names: ["sync"],
        query: { contexts: ["status", "apps"], size: 16, theme: "Papirus" },
      },
    ]);
  });

  it("asks for the names wanted together in one call, and each name once", async () => {
    const system = fakeDesktop({}, undefined, undefined, {
      icons: { editor: PNG },
    });
    const icon = appIcons(system);

    const both = await Promise.all([icon("editor"), icon("notes")]);
    await icon("editor");

    expect(both).toStrictEqual([Ok(Some(PNG)), Ok(None())]);
    expect(system.iconQueries.map(({ names }) => names)).toStrictEqual([
      ["editor", "notes"],
    ]);
  });

  it("fails when the desktop refuses to look", async () => {
    const base = fakeDesktop({});
    const refused: Result<FoundIcon[], SystemError> = Err({
      kind: SystemErrorKind.Locked,
      message: "locked",
    });
    const icon = appIcons({
      apps: { ...base.apps, icons: () => Promise.resolve(refused) },
    });

    expect(await icon("editor")).toStrictEqual(
      Err({ kind: SystemErrorKind.Locked, message: "locked" }),
    );
  });
});

describe("themedIcons", () => {
  it("says which icons are drawn in one color", async () => {
    const icon = themedIcons(
      fakeDesktop({}, undefined, undefined, {
        icons: {
          "edit-copy": {
            symbolic: true,
            url: "data:image/svg+xml;base64,eA==",
          },
        },
      }),
      ["actions"],
    );

    expect(await icon("edit-copy")).toStrictEqual(
      Ok(
        Some({ symbolic: true, url: "data:image/svg+xml;base64,eA==" }),
      ) as Result<Option<{ symbolic: boolean; url: string }>, SystemError>,
    );
  });
});

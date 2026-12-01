import { describe, expect, it } from "bun:test";
import type { Result } from "@cprussin/option-result";
import type { InstalledApp, SystemError } from "@domicile-desktop/sdk/system";
import {
  fakeDesktop,
  installedApp,
} from "@domicile-desktop/system-apps/fake-desktop";

import { clientIcons } from "./client-icons";

const entry = (id: string, icon: string, windowClass?: string) =>
  installedApp(`${id}.desktop`, "App", { icon, windowClass });

const SVG = "data:image/svg+xml;base64,c3Zn";

/**
 * The icon `clientIcons` finds for `desktopId`, with `icons` found by name
 * and `installed` installed.
 */
const iconFor = async (
  icons: Record<string, string>,
  desktopId: string,
  installed: InstalledApp[] = [],
): Promise<string | undefined> => {
  const lookup = succeeded(
    await clientIcons(
      fakeDesktop({}, undefined, undefined, { icons, installed }),
      () => Promise.resolve(undefined),
    ),
  );
  return succeeded(await lookup(desktopId)).match({
    None: () => undefined,
    Some: (url) => url,
  });
};

const succeeded = <T extends NonNullable<unknown>>(
  result: Result<T, SystemError>,
): T =>
  result.match({
    Err: (error) => {
      throw new Error(`test: the read failed: ${error.message}`);
    },
    Ok: (value) => value,
  });

describe("clientIcons", () => {
  it("draws a client with its desktop entry's icon", async () => {
    expect(
      await iconFor({ files: SVG }, "org.gnome.Nautilus", [
        entry("org.gnome.Nautilus", "files"),
      ]),
    ).toStrictEqual(SVG);
  });

  // Some clients' app ids differ from their entry's name only in case.
  it("finds an entry whatever its case", async () => {
    expect(
      await iconFor({ "firefox-browser": SVG }, "Firefox", [
        entry("firefox", "firefox-browser"),
      ]),
    ).toStrictEqual(SVG);
  });

  // An entry named for its launcher names its client with `StartupWMClass`.
  it("finds an entry by its window class", async () => {
    expect(
      await iconFor({ chat: SVG }, "slack", [
        entry("launch-slack", "chat", "Slack"),
      ]),
    ).toStrictEqual(SVG);
  });

  it("prefers the entry a client's app id names to one claiming it by class", async () => {
    expect(
      await iconFor(
        { agenda: "data:image/svg+xml;base64,YQ==", emacs: SVG },
        "emacs",
        [entry("agenda", "agenda", "emacs"), entry("emacs", "emacs")],
      ),
    ).toStrictEqual(SVG);
  });

  // An app can install its own entry naming an icon no data directory holds.
  it("passes over an entry whose icon is not found", async () => {
    expect(
      await iconFor({ "chat-icon": SVG }, "chat", [
        entry("chat", "missing"),
        entry("launch-chat", "chat-icon", "chat"),
      ]),
    ).toStrictEqual(SVG);
  });

  // Apps often install an icon named after their app id, entry or not.
  it("draws a client with no entry with the icon named after it", async () => {
    expect(await iconFor({ kitty: SVG }, "kitty")).toStrictEqual(SVG);
  });

  it("asks for title-bar-sized icons in the icon theme", async () => {
    const desktop = fakeDesktop({}, undefined, undefined, {});
    const lookup = succeeded(
      await clientIcons(desktop, () => Promise.resolve("Papirus")),
    );
    await lookup("kitty");

    expect(desktop.iconQueries).toStrictEqual([
      {
        names: ["kitty"],
        query: { contexts: ["apps"], size: 16, theme: "Papirus" },
      },
    ]);
  });

  it("draws nothing for a client with no icon", async () => {
    expect(await iconFor({}, "org.example.Unknown")).toStrictEqual(undefined);
  });
});

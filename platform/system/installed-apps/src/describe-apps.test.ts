import { describe, expect, it } from "bun:test";

import { describeApps } from "./describe-apps";
import { fakeDesktop, installedApp } from "./fake-desktop";

const ENVIRONMENT = () => ({
  code: 0,
  stderr: "",
  stdout: "XDG_DATA_HOME=/data\0XDG_DATA_DIRS=/share\0",
});

const EVINCE = installedApp("org.gnome.Evince.desktop", "Document Viewer", {
  icon: "evince",
});

describe("describeApps", () => {
  it("names each id by its desktop entry, with its icon", async () => {
    const system = fakeDesktop(
      {
        "/share/icons/hicolor/scalable/apps/evince.svg": "svg",
      },
      ENVIRONMENT,
      undefined,
      { installed: [EVINCE] },
    );

    const described = await describeApps(system, ["org.gnome.Evince"]);

    expect(described.unwrapOr([])).toStrictEqual([
      {
        icon: "data:image/svg+xml;base64,c3Zn",
        id: "org.gnome.Evince",
        name: "Document Viewer",
      },
    ]);
  });

  it("draws icons from the config's icon theme before hicolor", async () => {
    const system = fakeDesktop(
      {
        "/share/icons/hicolor/scalable/apps/evince.svg": "svg",
        "/share/icons/Papirus/48x48/apps/evince.svg": "papirus",
        "/share/icons/Papirus/index.theme":
          "[Icon Theme]\nDirectories=48x48/apps\n[48x48/apps]\nSize=48\nContext=Applications\n",
      },
      ENVIRONMENT,
      "Papirus",
      { installed: [EVINCE] },
    );

    const described = await describeApps(system, ["org.gnome.Evince"]);

    expect(described.unwrapOr([])).toStrictEqual([
      {
        icon: "data:image/svg+xml;base64,cGFwaXJ1cw==",
        id: "org.gnome.Evince",
        name: "Document Viewer",
      },
    ]);
  });

  it("names an id with no entry, or an entry with no icon found, as it can", async () => {
    const system = fakeDesktop({}, ENVIRONMENT, undefined, {
      installed: [
        installedApp("editor.desktop", "Editor", { icon: "missing" }),
        installedApp("notes.desktop", "Notes"),
      ],
    });

    const described = await describeApps(system, [
      "editor",
      "notes",
      "org.example.Unknown",
    ]);

    expect(described.unwrapOr([])).toStrictEqual([
      { icon: undefined, id: "editor", name: "Editor" },
      { icon: undefined, id: "notes", name: "Notes" },
      { icon: undefined, id: "org.example.Unknown", name: "Unknown" },
    ]);
  });

  it("matches an id to an entry named differently", async () => {
    const system = fakeDesktop(
      { "/share/icons/hicolor/scalable/apps/chromium.svg": "svg" },
      ENVIRONMENT,
      undefined,
      {
        installed: [
          installedApp("chromium-browser.desktop", "Chromium", {
            icon: "chromium",
          }),
          installedApp("editor.desktop", "Editor", {
            windowClass: "org.example.TextEditor",
          }),
          installedApp("org.example.Viewer.desktop", "Viewer"),
        ],
      },
    );

    const described = await describeApps(system, [
      "com.chromium.Chromium",
      "org.example.TextEditor",
      "org.example.viewer",
    ]);

    expect(described.unwrapOr([])).toStrictEqual([
      {
        icon: "data:image/svg+xml;base64,c3Zn",
        id: "com.chromium.Chromium",
        name: "Chromium",
      },
      { icon: undefined, id: "org.example.TextEditor", name: "Editor" },
      { icon: undefined, id: "org.example.viewer", name: "Viewer" },
    ]);
  });
});

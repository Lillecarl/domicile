import { describe, expect, it } from "bun:test";
import { FakeDesktop } from "@domicile-desktop/sdk/fake-desktop";
import {
  fakeDesktop,
  installedApp,
} from "@domicile-desktop/system-apps/fake-desktop";
import { act, renderHook, waitFor } from "@testing-library/react";

import { useAppNames } from "./useAppNames";

// Created outside render, since a new system reads again.
const system = {
  ...fakeDesktop({}, undefined, undefined, {
    icons: { zoom: "data:image/svg+xml;base64,c3Zn" },
    installed: [installedApp("us.zoom.Zoom.desktop", "Zoom", { icon: "zoom" })],
  }),
  session: new FakeDesktop().domicile.session,
};

describe("useAppNames", () => {
  it("names an application by its desktop entry, with its icon", async () => {
    const { result } = renderHook(() => useAppNames(system, ["us.zoom.Zoom"]));
    // Its id, made readable, until the entry is read.
    expect(result.current("us.zoom.Zoom")).toStrictEqual({
      icon: undefined,
      name: "Zoom",
    });

    await waitFor(() => {
      expect(result.current("us.zoom.Zoom")).toStrictEqual({
        icon: "data:image/svg+xml;base64,c3Zn",
        name: "Zoom",
      });
    });
  });

  it("names an application with no entry by its id", async () => {
    const { result } = renderHook(() =>
      useAppNames(system, ["us.zoom.Zoom", "org.example.Unknown"]),
    );
    await waitFor(() => {
      expect(result.current("us.zoom.Zoom").name).toBe("Zoom");
    });

    expect(result.current("org.example.Unknown")).toStrictEqual({
      icon: undefined,
      name: "Unknown",
    });
  });

  it("names an application asked for while locked once the desktop unlocks", async () => {
    const fake = new FakeDesktop();
    fake.set({ session: { locked: true } });
    const reads: (boolean | undefined)[] = [];
    const locking = {
      ...system,
      apps: {
        ...system.apps,
        names: (ids: readonly string[]) => {
          reads.push(fake.domicile.session.locked);
          return system.apps.names(ids);
        },
      },
      session: fake.domicile.session,
    };
    const { result } = renderHook(() => useAppNames(locking, ["us.zoom.Zoom"]));
    expect(result.current("us.zoom.Zoom").icon).toBeUndefined();

    act(() => {
      fake.set({ session: { locked: false } });
    });

    await waitFor(() => {
      expect(result.current("us.zoom.Zoom").icon).toBeDefined();
    });
    expect(reads).not.toContain(true);
  });

  it("names an application with no id", () => {
    const { result } = renderHook(() => useAppNames(system, [""]));

    expect(result.current("")).toStrictEqual({
      icon: undefined,
      name: "An application",
    });
  });
});

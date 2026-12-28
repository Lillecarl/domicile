import { describe, expect, it, mock } from "bun:test";
import { spyOnConsoleError } from "@domicile-desktop/test-support/console-error";
import { act, renderHook, waitFor } from "@testing-library/react";

import {
  fakeService,
  longFeeder,
  scannerOption,
  testScanner,
} from "./fake-scanner";
import { DOCUMENT_PRESET, PHOTOS_PRESET, PRESETS } from "./presets";
import type { ScannerOption, ScannerService } from "./scanner-service";
import { MissingReaderError, Scanned } from "./scanner-service";
import { BusyKind, useScanSession } from "./useScanSession";

const renderSession = (
  service: ScannerService = fakeService(),
  opened: readonly ScannerOption[] = testScanner(),
) => {
  const onPage = mock();
  return {
    onPage,
    service,
    ...renderHook(() =>
      useScanSession({ onHold: mock(), onPage, opened, service }),
    ),
  };
};

type Rendered = ReturnType<typeof renderSession>;

const preview = async ({ result }: Rendered) => {
  await act(() => result.current.takePreview());
  expect(result.current.preview).toBeDefined();
};

/** A feeder given a stack of each of these many sheets in turn. */
const stacks = (...sheets: number[]) => {
  let left = sheets.flatMap((count) => [
    ...Array.from({ length: count }, () =>
      Scanned.Page({ height: 100, path: "/pages/raw.png", width: 100 }),
    ),
    Scanned.FeederEmpty(),
  ]);
  return mock(() => {
    const [next = Scanned.FeederEmpty(), ...rest] = left;
    left = rest;
    return { cancel: mock(), done: Promise.resolve(next) };
  });
};

const DRAWN = { angle: 0, height: 20, id: 1, width: 20, x: 5, y: 5 };

describe(useScanSession, () => {
  it("previews what is on the glass", async () => {
    const rendered = renderSession();
    await preview(rendered);
    expect(rendered.result.current.boxes).toHaveLength(1);
    expect(rendered.result.current.selected?.angle).toBe(2);
    expect(rendered.result.current.busy.kind).toBe(BusyKind.Idle);
  });

  it("scans the box drawn, then looks for the next page anew", async () => {
    const rendered = renderSession();
    const { onPage, result, service } = rendered;
    await preview(rendered);
    act(() => {
      result.current.draw([DRAWN]);
    });
    expect(result.current.boxes).toEqual([DRAWN]);
    await act(async () => {
      expect(await result.current.scan()).toBe(true);
    });
    expect(onPage).toHaveBeenCalledTimes(1);
    expect(result.current.preview).toBeUndefined();
    expect(result.current.boxes).toEqual([]);
    expect(service.findThings).toHaveBeenCalledTimes(1);
  });

  it("keeps a custom area for the next page", async () => {
    const rendered = renderSession();
    const { result } = rendered;
    act(() => {
      result.current.change({ paper: "custom" });
    });
    expect(result.current.boxes).toMatchObject([{ height: 200, width: 200 }]);
    act(() => {
      result.current.draw([DRAWN]);
    });
    await preview(rendered);
    expect(result.current.boxes).toEqual([DRAWN]);
    await act(() => result.current.scan());
    expect(result.current.boxes).toEqual([DRAWN]);
  });

  it("puts the paper chosen on the preview", async () => {
    const rendered = renderSession();
    const { result } = rendered;
    await preview(rendered);
    act(() => {
      result.current.draw([DRAWN]);
    });
    act(() => {
      result.current.change({ paper: "a5" });
    });
    await waitFor(() => {
      expect(result.current.boxes).toMatchObject([{ width: 148 }]);
    });
  });

  it("finds the edges again", async () => {
    const rendered = renderSession();
    const { result } = rendered;
    await preview(rendered);
    act(() => {
      result.current.draw([DRAWN]);
    });
    act(() => {
      result.current.findAgain();
    });
    await waitFor(() => {
      expect(result.current.selected?.angle).toBe(2);
    });
  });

  it.each(["custom", "letter"] as const)(
    "finds the edges on the %s area",
    async (paper) => {
      const rendered = renderSession();
      const { result } = rendered;
      act(() => {
        result.current.change({ paper });
      });
      await preview(rendered);
      act(() => {
        result.current.findAgain();
      });
      await waitFor(() => {
        expect(result.current.boxes).toMatchObject([
          { angle: 2, height: 100, width: 100 },
        ]);
      });
    },
  );

  it("scans all of the glass after a longer feeder", async () => {
    const scanner = longFeeder("ADF");
    const service = fakeService(scanner);
    const { result } = renderSession(service, await scanner.refresh());
    act(() => {
      result.current.change({ paper: "whole" });
    });
    await act(() => result.current.scan());
    expect(service.set).not.toHaveBeenCalledWith(5, {
      type: "numbers",
      values: [356],
    });
    expect(service.develop).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        area: { angle: 0, height: 1, width: 1, x: 0, y: 0 },
      }),
    );
  });

  it("sets the scanner by what it holds, not what it held", async () => {
    const { result, service } = renderSession(
      fakeService(),
      testScanner({
        mode: { text: "Color", type: "text" },
        resolution: { type: "numbers", values: [300] },
      }),
    );
    await act(() => result.current.scan());
    expect(service.set).toHaveBeenCalledWith(7, {
      type: "numbers",
      values: [300],
    });
  });

  it("says why a scan failed, and is ready for another", async () => {
    const { onPage, result } = renderSession(
      fakeService({
        scan: () => ({
          cancel: mock(),
          done: Promise.reject(new Error("no light")),
        }),
      }),
    );
    await act(async () => {
      expect(await result.current.scan()).toBe(false);
    });
    expect(result.current.failure).toMatchObject({
      detail: "no light",
      title: "Can't scan",
    });
    expect(result.current.busy.kind).toBe(BusyKind.Idle);
    expect(onPage).not.toHaveBeenCalled();
  });

  it("stops the scan under way", async () => {
    const { promise, resolve } = Promise.withResolvers<Scanned>();
    const cancel = mock(() => {
      resolve(Scanned.Canceled());
    });
    const { result } = renderSession(
      fakeService({ scan: () => ({ cancel, done: promise }) }),
    );
    let scanning: Promise<boolean> | undefined;
    act(() => {
      scanning = result.current.scan();
    });
    await waitFor(() => {
      expect(result.current.busy.kind).toBe(BusyKind.Scanning);
    });
    await act(async () => {
      // The scan starts once the scanner is set.
      await waitFor(() => {
        result.current.cancel();
        expect(cancel).toHaveBeenCalled();
      });
      expect(await scanning).toBe(false);
    });
  });

  it("scans the next page by itself until stopped", async () => {
    const { onPage, result } = renderSession();
    act(() => {
      result.current.change({ nextAfter: 0.01 });
    });
    expect(result.current.needsUser).toBe(true);
    let scanning: Promise<boolean> | undefined;
    act(() => {
      scanning = result.current.scan();
    });
    await waitFor(() => {
      expect(onPage.mock.calls.length).toBeGreaterThan(2);
    });
    await act(async () => {
      result.current.cancel();
      expect(await scanning).toBe(true);
    });
    expect(result.current.busy.kind).toBe(BusyKind.Idle);
  });

  it("waits for the stack to be turned over, then scans the backs", async () => {
    const { onPage, result } = renderSession(
      fakeService({ scan: stacks(2, 2) }),
    );
    act(() => {
      result.current.change({ bothSides: true, source: "feeder" });
    });
    expect(result.current.needsUser).toBe(true);
    let scanning: Promise<boolean> | undefined;
    act(() => {
      scanning = result.current.scan();
    });
    await waitFor(() => {
      expect(result.current.busy.kind).toBe(BusyKind.Turning);
    });
    expect(onPage).not.toHaveBeenCalled();
    await act(async () => {
      result.current.resume();
      await scanning;
    });
    expect(onPage).toHaveBeenCalledTimes(4);
    expect(result.current.failure).toBeUndefined();
  });

  it("says when the feeder is empty", async () => {
    const { result } = renderSession(fakeService({ scan: stacks(0) }));
    act(() => {
      result.current.change({ source: "feeder" });
    });
    await act(async () => {
      expect(await result.current.scan()).toBe(false);
    });
    expect(result.current.failure?.title).toBe("The feeder is empty");
  });

  it("says when a page's text can't turn it, and scans on", async () => {
    const { onPage, result } = renderSession(
      fakeService({
        findUpright: () => Promise.reject(new Error("no Tesseract")),
        scan: stacks(2),
      }),
    );
    act(() => {
      result.current.change({ source: "feeder", turns: "text" });
    });
    await act(async () => {
      expect(await result.current.scan()).toBe(true);
    });
    expect(onPage).toHaveBeenCalledTimes(2);
    expect(result.current.failure).toMatchObject({
      detail: "no Tesseract",
      title: "Can't turn every page by its text",
    });
  });

  it("says that Tesseract is missing only to a user who asked for turns", async () => {
    const missing = new MissingReaderError("no Tesseract");
    const { onPage, result } = renderSession(
      fakeService({ findUpright: () => Promise.reject(missing) }),
    );
    const logged = spyOnConsoleError();
    await act(() => result.current.scan());
    expect(onPage).toHaveBeenCalledTimes(1);
    expect(result.current.failure).toBeUndefined();
    expect(logged).toHaveBeenCalledTimes(1);
    act(() => {
      result.current.choose(PHOTOS_PRESET);
      result.current.change({ turns: "text" });
    });
    await act(() => result.current.scan());
    expect(result.current.failure?.detail).toBe("no Tesseract");
  });

  it("scans by another preset, and keeps it", async () => {
    const { result, service } = renderSession();
    await act(() => result.current.scan(PHOTOS_PRESET));
    expect(result.current.preset.id).toBe("photo");
    expect(service.develop).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ dpi: 600 }),
    );
  });

  it("stops a feeder even between two sheets", async () => {
    const developing = Promise.withResolvers<void>();
    const service = fakeService({
      scan: stacks(3),
    });
    const { develop } = service;
    const { onPage, result } = renderSession({
      ...service,
      develop: (...asked) => {
        developing.resolve();
        return develop(...asked);
      },
    });
    act(() => {
      result.current.change({ source: "feeder" });
    });
    await act(async () => {
      const scanning = result.current.scan();
      await developing.promise;
      result.current.cancel();
      expect(await scanning).toBe(true);
    });
    expect(onPage).toHaveBeenCalledTimes(1);
    expect(service.scan).toHaveBeenCalledTimes(1);
  });

  it("starts no second scan during one", async () => {
    const { result, service } = renderSession();
    await act(async () => {
      await Promise.all([result.current.scan(), result.current.scan()]);
    });
    expect(service.scan).toHaveBeenCalledTimes(1);
  });

  it("tells a changed preset from an unchanged one", () => {
    const { result } = renderSession();
    expect(result.current.changed).toBe(false);
    act(() => {
      result.current.change({ brightness: 10 });
    });
    expect(result.current.changed).toBe(true);
    act(() => {
      result.current.choose(DOCUMENT_PRESET);
    });
    expect(result.current.changed).toBe(false);
    act(() => {
      result.current.choose(PRESETS[1] ?? DOCUMENT_PRESET);
    });
    expect(result.current.settings.dpi).toBe(600);
  });

  it("keeps the password when the settings become a preset", () => {
    const { result } = renderSession();
    const { save } = result.current.settings;
    act(() => {
      result.current.change({
        colors: "gray",
        save: { ...save, password: "hush" },
      });
    });
    act(() => {
      expect(result.current.makePreset("Bills")).toMatchObject({
        name: "Bills",
        settings: { colors: "gray", save: { password: "" } },
      });
    });
    expect(result.current.preset.name).toBe("Bills");
    expect(result.current.changed).toBe(false);
    expect(result.current.settings.save.password).toBe("hush");
  });

  it("puts the scanner's own options back for a preset without them", async () => {
    const { result, service } = renderSession();
    const picture = async () =>
      (await service.refresh()).find(({ name }) => name === "test-picture")
        ?.value;
    const option = testScanner().find(({ name }) => name === "test-picture");
    if (option === undefined) {
      throw new Error("The test scanner has no test picture");
    }
    const grid = { text: "Grid", type: "text" } as const;
    await act(async () => {
      result.current.setDriver(option, grid);
      await Promise.resolve();
    });
    await act(() => result.current.scan());
    expect(await picture()).toEqual(grid);
    act(() => {
      result.current.choose(DOCUMENT_PRESET);
    });
    await act(() => result.current.scan());
    expect(await picture()).toEqual(option.value);
    await act(() =>
      result.current.scan({
        ...DOCUMENT_PRESET,
        settings: {
          ...DOCUMENT_PRESET.settings,
          driver: { "test-picture": grid },
        },
      }),
    );
    expect(await picture()).toEqual(grid);
    await act(() => result.current.scan(DOCUMENT_PRESET));
    expect(await picture()).toEqual(option.value);
  });

  it("sets a preset's own options in the order they were made", async () => {
    // Like SANE's gamma, which can be set only once custom gamma is on.
    let custom = false;
    let gamma = 1;
    const options = () => [
      scannerOption("custom-gamma", {
        kind: "switch",
        option: 90,
        value: { on: custom, type: "switch" },
      }),
      scannerOption("gamma", {
        active: custom,
        kind: "decimal",
        option: 91,
        value: { type: "numbers", values: [gamma] },
      }),
    ];
    const service = fakeService({
      refresh: () => Promise.resolve(options()),
      set: (_, value) => {
        if (value.type === "switch") {
          custom = value.on;
        } else if (value.type === "numbers") {
          gamma = value.values[0] ?? gamma;
        }
        return Promise.resolve(options());
      },
    });
    const { result } = renderSession(service, options());
    const own = {
      ...DOCUMENT_PRESET,
      id: "own",
      settings: {
        ...DOCUMENT_PRESET.settings,
        driver: {
          "custom-gamma": { on: true, type: "switch" as const },
          gamma: { type: "numbers" as const, values: [2] },
        },
      },
    };
    for (const preset of [own, DOCUMENT_PRESET]) {
      await act(() => result.current.scan(preset));
    }
    expect({ custom, gamma }).toEqual({ custom: false, gamma: 1 });
    await act(() => result.current.scan(own));
    expect({ custom, gamma }).toEqual({ custom: true, gamma: 2 });
  });

  it("sets a driver's option at once and keeps it for scans", async () => {
    const { result, service } = renderSession();
    const option = testScanner().find(({ name }) => name === "test-picture");
    if (option === undefined) {
      throw new Error("The test scanner has no test picture");
    }
    act(() => {
      result.current.setDriver(option, { text: "Grid", type: "text" });
    });
    await waitFor(() => {
      expect(service.set).toHaveBeenCalledWith(option.option, {
        text: "Grid",
        type: "text",
      });
    });
    expect(result.current.settings.driver).toEqual({
      "test-picture": { text: "Grid", type: "text" },
    });
    act(() => {
      result.current.setDriverAutomatic(option);
    });
    expect(result.current.settings.driver).toEqual({});
    await waitFor(() => {
      expect(service.setAutomatic).toHaveBeenCalledWith(option.option);
    });
  });
});

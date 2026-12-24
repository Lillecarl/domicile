import { describe, expect, it, mock } from "bun:test";

import { scannerOption, testScanner } from "./fake-scanner";
import type { Film } from "./films";
import { NO_FILM } from "./films";
import { ControlKind, matching, Section } from "./option-row";
import type { Context } from "./options";
import { optionRows } from "./options";
import type { ScannerOption } from "./scanner-service";
import { DOCUMENT } from "./settings";

const context = (over: Partial<Context> = {}): Context => ({
  addFilm: mock(),
  button: { on: "chosen", onChange: mock() },
  change: mock(),
  chooseProfile: mock(),
  films: [],
  matchCard: mock(),
  options: testScanner(),
  press: mock(),
  profiles: [],
  removeFilm: mock(),
  setDriver: mock(),
  setDriverAutomatic: mock(),
  settings: DOCUMENT,
  ...over,
});

const rowOf = (over: Partial<Context>, id: string) =>
  optionRows(context(over)).find((row) => row.id === id);

const source = (...values: string[]): ScannerOption[] => [
  scannerOption("source", { limits: { type: "texts", values } }),
];

describe(optionRows, () => {
  it("lists every option the driver reports by its own name", () => {
    const names = optionRows(context())
      .filter(({ section }) => section === Section.Driver)
      .map(({ title }) => title);
    expect(names).toEqual(testScanner().map(({ name }) => name));
  });

  it("gives each row its own id", () => {
    const ids = optionRows(context()).map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("offers the sources the scanner has", () => {
    const choices = (options: ScannerOption[]) => {
      const control = rowOf({ options }, "source")?.control;
      return control?.kind === ControlKind.Segments
        ? control.choices.map(({ label }) => label)
        : undefined;
    };
    expect(choices(testScanner())).toEqual(["Glass", "Feeder"]);
    expect(choices(source("Flatbed", "ADF", "Transparency Unit"))).toEqual([
      "Glass",
      "Feeder",
      "Film",
    ]);
    expect(choices(source("Flatbed"))).toBeUndefined();
  });

  it("offers both sides unless the feeder always does", () => {
    const settings = { ...DOCUMENT, source: "feeder" as const };
    const shown = (...values: string[]) =>
      rowOf({ options: source(...values), settings }, "both-sides");
    expect(shown("Flatbed", "ADF", "ADF Duplex")).toBeDefined();
    expect(shown("Flatbed", "ADF")?.hint).toContain("Turn the stack over");
    expect(shown("Flatbed", "ADF Duplex")).toBeUndefined();
  });

  it("shows the settings that go with the color chosen", () => {
    const settings = { ...DOCUMENT, colors: "black_and_white" as const };
    expect(rowOf({ settings }, "black-below")).toBeDefined();
    expect(rowOf({ settings }, "saturation")).toBeUndefined();
    expect(rowOf({}, "black-below")).toBeUndefined();
    expect(rowOf({}, "saturation")).toBeDefined();
  });

  it("lists the stocks of the kind of film chosen", () => {
    const film = (kind: Film["kind"], name: string): Film => ({
      id: name,
      kind,
      levels: { ...DOCUMENT.levels, red: { black: 0.1, gamma: 1, white: 0.9 } },
      name,
    });
    const gold = film("negative", "Gold 200");
    const over = {
      addFilm: mock(),
      change: mock(),
      films: [gold, film("slide", "Velvia")],
      removeFilm: mock(),
      settings: { ...DOCUMENT, source: "film" as const },
    };
    const control = rowOf(over, "stock")?.control;
    if (control?.kind !== ControlKind.Pick) {
      throw new Error("The film stock is not picked from a list");
    }
    expect(control.choices.map(({ label }) => label)).toEqual([
      "Any film",
      "Gold 200",
      "Add a film…",
    ]);
    control.onChange("add");
    expect(over.addFilm).toHaveBeenCalledTimes(1);
    control.onChange("Gold 200");
    expect(over.change).toHaveBeenLastCalledWith({
      fix: false,
      levels: gold.levels,
      stock: "Gold 200",
    });

    const chosen = {
      ...over,
      settings: { ...over.settings, stock: "Gold 200" },
    };
    const remove = rowOf(chosen, "remove-stock")?.control;
    if (remove?.kind !== ControlKind.Press) {
      throw new Error("The film stock has no button to remove it");
    }
    remove.onPress();
    expect(over.removeFilm).toHaveBeenCalledWith(gold);
    expect(over.change).toHaveBeenLastCalledWith(NO_FILM);
    // Another kind of film is another stock.
    const kind = rowOf(chosen, "film")?.control;
    if (kind?.kind === ControlKind.Pick) {
      kind.onChange("slide");
    }
    expect(over.change).toHaveBeenLastCalledWith({ ...NO_FILM, film: "slide" });
  });

  it("matches colors by the profile chosen", () => {
    expect(rowOf({}, "intent")).toBeUndefined();
    const change = mock();
    const chooseProfile = mock();
    const settings = { ...DOCUMENT, profile: "/home/me/ET-3760.icc" };
    const over = { change, chooseProfile, settings };
    expect(rowOf(over, "intent")).toBeDefined();
    const control = rowOf(over, "profile")?.control;
    if (control?.kind !== ControlKind.Pick) {
      throw new Error("The profile is not picked from a list");
    }
    expect(control.choices.map(({ label }) => label)).toEqual([
      "Built in",
      "ET-3760",
      "Choose a file…",
    ]);
    control.onChange("choose");
    expect(chooseProfile).toHaveBeenCalledTimes(1);
    expect(change).not.toHaveBeenCalled();
    control.onChange("built-in");
    expect(change).toHaveBeenCalledWith({ profile: undefined });
  });

  it("changes the setting its row is for", () => {
    const change = mock();
    const control = rowOf({ change }, "brightness")?.control;
    if (control?.kind === ControlKind.Slide) {
      control.onChange(12);
    }
    expect(change).toHaveBeenCalledWith({ brightness: 12 });
  });

  it("names a driver's option plainly where it can", () => {
    const options = [
      scannerOption("lamp-off-at-exit", {
        kind: "switch",
        value: { on: true, type: "switch" },
      }),
    ];
    expect(rowOf({ options }, "named-lamp-off-at-exit")).toMatchObject({
      section: Section.Advanced,
      title: "Turn the lamp off when done",
    });
  });

  it("keeps an option that can't change now, disabled", () => {
    const row = optionRows(context()).find(
      ({ title }) => title === "three-pass",
    );
    expect(row?.disabled).toBe(true);
  });

  it("sets a list of numbers once it is whole", () => {
    const setDriver = mock();
    const table = scannerOption("gamma-table", {
      kind: "whole",
      length: 3,
      value: { type: "numbers", values: [0, 1, 2] },
    });
    const control = rowOf({ options: [table], setDriver }, "driver-1")?.control;
    if (control?.kind === ControlKind.Text) {
      expect(control.value).toBe("0 1 2");
      control.onChange("0, 1");
      control.onChange("0 1 x");
      expect(setDriver).not.toHaveBeenCalled();
      control.onChange("0, 5, 9");
    }
    expect(setDriver).toHaveBeenCalledWith(table, {
      type: "numbers",
      values: [0, 5, 9],
    });
  });

  it("lets the scanner choose an option that can choose itself", () => {
    const setDriverAutomatic = mock();
    const option = scannerOption("threshold", { automatic: true });
    rowOf(
      { options: [option], setDriverAutomatic },
      "driver-1",
    )?.onAutomatic?.();
    expect(setDriverAutomatic).toHaveBeenCalledWith(option);
  });
});

describe(matching, () => {
  const found = (query: string) =>
    matching(optionRows(context()), query).map(({ title }) => title);

  it("finds a row by its name, or by SANE's or XSane's", () => {
    expect(found("bright")).toEqual(["Brightness"]);
    expect(found("descreen")).toEqual(["Remove print dots"]);
    expect(found("resolution")).toEqual([
      "Detail",
      "Preview detail",
      "resolution",
    ]);
  });

  it("needs every word", () => {
    expect(found("preview gray")).toEqual(["Preview in gray"]);
    expect(found("preview nothing")).toEqual([]);
  });
});

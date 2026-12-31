import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";

import type { Measure } from "../benchmarks/compare";
import type { Night } from "../benchmarks/night";
import { NIGHT } from "../benchmarks/night";
import { Compositor } from "./Compositor";
import { Lighter } from "./Lighter";

/** `NIGHT` with Domicile's median on `measure` moved to `median`. */
const withDomicile = (
  measure: keyof Night["measures"],
  median: number,
): Night => {
  const was: Measure = NIGHT.measures[measure];
  return {
    ...NIGHT,
    measures: {
      ...NIGHT.measures,
      [measure]: {
        ...was,
        values: {
          ...was.values,
          domicile: { max: median, median, min: median },
        },
      },
    },
  };
};

describe("Compositor", () => {
  test("compares Chromiums on the page, and leaves that to the other windows on the desk", () => {
    const { unmount } = render(<Compositor where="page" />);
    expect(screen.getByText("Chromium on Domicile")).toBeInTheDocument();
    unmount();

    render(<Compositor where="window" />);
    expect(screen.queryByText("Chromium on Domicile")).not.toBeInTheDocument();
  });

  test("says what Domicile is under its hook", () => {
    render(<Compositor where="page" />);

    expect(
      screen.getByText(
        /Domicile is a Wayland compositor and desktop platform made from Chromium/,
      ),
    ).toBeInTheDocument();
  });

  test("in a desk window, owns up to the computer being the only fake part", () => {
    render(<Compositor where="window" />);

    expect(
      screen.getByText(/The only fake part is the computer/),
    ).toBeInTheDocument();
  });
});

describe("Lighter", () => {
  test("claims how much faster a browser opens when the night shows it", () => {
    render(<Lighter night={withDomicile("browserLaunch", 1)} />);

    expect(screen.getByText(/opens 2.7× faster/)).toBeInTheDocument();
  });

  test("claims nothing when the night shows no clear win", () => {
    render(<Lighter night={withDomicile("browserLaunch", 2.8)} />);

    expect(screen.queryByText(/faster than on/)).not.toBeInTheDocument();
  });

  test("claims the memory saved when the night shows it", () => {
    render(<Lighter night={withDomicile("busyMemory", 1500)} />);

    expect(screen.getByText(/% less memory/)).toBeInTheDocument();
  });

  test("claims no memory saved when the night shows no clear win", () => {
    render(<Lighter night={withDomicile("busyMemory", 2050)} />);

    expect(screen.queryByText(/% less memory/)).not.toBeInTheDocument();
  });
});

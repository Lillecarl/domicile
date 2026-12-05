import { describe, expect, test } from "bun:test";
import type { Declared, Edge } from "./layers";
import { problems } from "./layers";

const declared: Declared = {
  exceptions: [],
  layers: {
    sdk: { about: "", uses: [] },
    shell: { about: "", uses: ["sdk"] },
    tool: { about: "", uses: ["sdk", "shell"] },
  },
  packages: { check: "tool", desk: "shell", kit: "sdk" },
};

const edge = (from: string, to: string, kind: Edge["kind"] = "runtime") => ({
  from,
  kind,
  to,
  where: `${from}/package.json`,
});

describe("problems", () => {
  test("a layer may use the ones it names, and itself", () => {
    expect(
      problems(
        declared,
        ["kit", "desk", "check"],
        [edge("desk", "kit"), edge("check", "desk")],
      ),
    ).toEqual([]);
  });

  test("a layer may not use one above it", () => {
    expect(
      problems(declared, ["kit", "desk", "check"], [edge("kit", "desk")]),
    ).toEqual([
      "kit (sdk) uses desk (shell) in kit/package.json, which its layer may not",
    ]);
  });

  test("tests may use any layer, since nothing ships them", () => {
    expect(
      problems(
        declared,
        ["kit", "desk", "check"],
        [edge("kit", "check", "dev")],
      ),
    ).toEqual([]);
  });

  test("a package in no layer, and one declared that is gone, fail", () => {
    expect(problems(declared, ["kit", "desk", "new"], [])).toEqual([
      "new is in no layer: give it a `layer` in its package.json policy",
      "check has a layer but is no package here",
    ]);
  });

  test("an exception allows one use, and fails once it is not needed", () => {
    const excepted = {
      ...declared,
      exceptions: [
        { from: "kit", to: "desk", why: "because" },
        { from: "kit", to: "check", why: "once" },
      ],
    };
    expect(
      problems(excepted, ["kit", "desk", "check"], [edge("kit", "desk")]),
    ).toEqual([
      "the exception for kit using check is no longer needed: remove it from kit's package.json policy",
    ]);
  });

  test("a layer or package naming no layer fails", () => {
    expect(
      problems(
        {
          ...declared,
          layers: { ...declared.layers, odd: { about: "", uses: ["nowhere"] } },
          packages: { ...declared.packages, lost: "nowhere" },
        },
        ["kit", "desk", "check", "lost"],
        [],
      ),
    ).toEqual([
      "layer odd uses nowhere, which is no layer",
      "lost is in nowhere, which is no layer",
    ]);
  });
});

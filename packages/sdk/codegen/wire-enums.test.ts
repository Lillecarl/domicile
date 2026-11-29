import { describe, expect, it } from "bun:test";

import type { JsonSchema, RootSchema } from "./json-schema";
import type { WireEnum } from "./wire-enums";
import {
  cppLists,
  enumerator,
  idlEnum,
  mojomEnums,
  namesOf,
} from "./wire-enums";

const rootOf = (defs: Readonly<Record<string, JsonSchema>>): RootSchema => ({
  $defs: defs,
  title: "WireLine",
});

const THEME: WireEnum = {
  about: "The theme",
  definition: "Theme",
  macro: "DOMICILE_THEMES",
};

const ROOT = rootOf({
  Theme: {
    oneOf: [
      { const: "dark", description: "The default.", type: "string" },
      { const: "light", description: "Dark on light.", type: "string" },
    ],
  },
});

describe("namesOf", () => {
  it("reads an enum's names, and a union's, in order", () => {
    expect(
      namesOf(rootOf({ Shape: { enum: ["none", "default"] } }), "Shape"),
    ).toEqual(["none", "default"]);
    expect(namesOf(ROOT, "Theme")).toEqual(["dark", "light"]);
  });

  it("refuses an enum schemars reordered, documenting only some variants", () => {
    expect(() =>
      namesOf(
        rootOf({
          Turn: {
            oneOf: [
              { enum: ["normal", "rotate-180"], type: "string" },
              { const: "rotate-90", description: "A quarter.", type: "string" },
            ],
          },
        }),
        "Turn",
      ),
    ).toThrow("document every variant of Turn or none");
  });

  it("refuses what is not an enum of names", () => {
    expect(() =>
      namesOf(rootOf({ Size: { type: "integer" } }), "Size"),
    ).toThrow("Size is not an enum of names");
  });
});

describe("enumerator", () => {
  it("is the name in Chromium's spelling", () => {
    expect(enumerator("dark")).toBe("kDark");
    expect(enumerator("context-menu")).toBe("kContextMenu");
    expect(enumerator("e-resize")).toBe("kEResize");
    expect(enumerator("rotate-90")).toBe("kRotate90");
  });
});

describe("the engine's files", () => {
  it("lines up an X-macro's backslashes past its longest line", () => {
    expect(cppLists(ROOT, [THEME], ["Generated."])).toContain(
      [
        "#define DOMICILE_THEMES(X) \\",
        '  X(kDark, "dark")         \\',
        '  X(kLight, "light")',
      ].join("\n"),
    );
  });

  it("numbers the mojom enum in the schema's order", () => {
    expect(mojomEnums(ROOT, [THEME], ["Generated."])).toContain(
      "enum Theme {\n  kDark,\n  kLight,\n};",
    );
  });

  it("puts the WebIDL enum's doc on it", () => {
    expect(
      idlEnum(ROOT, THEME, "DomicileTheme", ["Light or dark."], ["Generated."]),
    ).toEndWith(
      '// Generated.\n\n// Light or dark.\nenum DomicileTheme {\n  "dark",\n  "light",\n};\n',
    );
  });
});

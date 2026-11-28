import { describe, expect, it } from "bun:test";

import type { JsonSchema, RootSchema } from "./json-schema";
import { enumeratorOf, memberOf, pascal, readerOfLines } from "./wire-cpp";

/** A union of lines, as schemars writes `HostMessage`. */
const linesOf = (
  lines: Readonly<Record<string, Readonly<Record<string, JsonSchema>>>>,
  required: Readonly<Record<string, readonly string[]>>,
  defs: Readonly<Record<string, JsonSchema>> = {},
): RootSchema => ({
  $defs: {
    ...defs,
    Line: {
      oneOf: Object.entries(lines).map(([type, properties]) => ({
        properties: { ...properties, type: { const: type, type: "string" } },
        required: ["type", ...(required[type] ?? [])],
        type: "object",
      })),
    },
  },
  title: "Line",
});

const read = (root: RootSchema, reads: readonly string[]) =>
  readerOfLines(root, {
    header: ["A test."],
    name: "TestLine",
    path: "components/test/test_lines.h",
    reads,
    union: "Line",
  });

const PRESENCES = linesOf(
  {
    shown: {
      at: {
        items: { format: "double", type: "number" },
        maxItems: 2,
        minItems: 2,
        type: "array",
      },
      count: { default: 3, format: "uint32", type: "integer" },
      delete: { type: "boolean" },
      name: { type: ["string", "null"] },
      tilt: { $ref: "#/$defs/Tilt", default: "none" },
      tilted: { $ref: "#/$defs/Tilt" },
    },
    unread: { what: { type: "string" } },
  },
  { shown: ["at", "delete", "tilted"], unread: ["what"] },
  { Tilt: { enum: ["none", "rotate-90"], type: "string" } },
);

describe("names", () => {
  it("are C++'s", () => {
    expect(pascal("app_appeared")).toBe("AppAppeared");
    expect(enumeratorOf("rotate-90")).toBe("kRotate90");
    expect(memberOf("private")).toBe("private_");
    expect(memberOf("app_id")).toBe("app_id");
  });
});

describe("readerOfLines", () => {
  const { header, roots, source } = read(PRESENCES, ["shown"]);

  it("declares the lines it reads and nothing else", () => {
    expect(roots).toEqual(["TestLineShown"]);
    expect(header).toContain("struct TestLineShown {");
    expect(header).not.toContain("TestLineUnread");
    expect(source).toContain('return type == "shown";');
  });

  it("gives each member the C++ type of its schema", () => {
    expect(header).toContain("  std::array<double, 2> at = {};\n");
    expect(header).toContain("  uint32_t count = 3;\n");
    expect(header).toContain("  bool delete_ = false;\n");
    expect(header).toContain("  std::optional<std::string> name;\n");
    expect(header).toContain("  Tilt tilt = Tilt::kNone;\n");
    expect(header).toContain("enum class Tilt {\n  kNone,\n  kRotate90,\n};");
  });

  it("reads each member as its presence says", () => {
    expect(source).toContain('Required(dict, "at", out.at, at)');
    expect(source).toContain('Defaulted(dict, "count", out.count, at)');
    expect(source).toContain('Optional(dict, "name", out.name, at)');
    expect(source).toContain('DefaultedName(dict, "tilt", out.tilt, at)');
    expect(source).toContain('Required(dict, "tilted", out.tilted, at)');
  });

  it("reads an enum from a value only where one is read so", () => {
    expect(source).toContain(
      "bool Read(const base::Value& value, Tilt& out, Path& at) {",
    );
    const { source: namedOnly } = read(
      linesOf(
        { shown: { tilt: { $ref: "#/$defs/Tilt", default: "none" } } },
        {},
        { Tilt: { enum: ["none", "rotate-90"], type: "string" } },
      ),
      ["shown"],
    );
    expect(namedOnly).toContain("bool Named(std::string_view name, Tilt& out)");
    expect(namedOnly).not.toContain(
      "bool Read(const base::Value& value, Tilt& out, Path& at)",
    );
  });

  it("hands each enum value on by its wire name", () => {
    expect(header).toContain("std::string_view NameOf(Tilt value);");
    expect(source).toContain(
      '    case Tilt::kRotate90:\n      return "rotate-90";',
    );
  });

  it("refuses a definition that holds itself", () => {
    expect(() =>
      read(
        linesOf(
          { shown: { tree: { $ref: "#/$defs/Tree" } } },
          { shown: ["tree"] },
          {
            Tree: {
              properties: { child: { $ref: "#/$defs/Tree" } },
              required: ["child"],
              type: "object",
            },
          },
        ),
        ["shown"],
      ),
    ).toThrow("Tree holds itself");
  });
});

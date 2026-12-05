import { describe, expect, it } from "bun:test";

import type { JsonSchema, RootSchema } from "./json-schema";
import {
  enumeratorOf,
  memberOf,
  pascal,
  readerOfLines,
  writerOfLines,
} from "./wire-cpp";

/** A line whose `method` names which of its alternatives' keys it has. */
const FLATTENED: RootSchema = {
  $defs: {
    Line: {
      oneOf: [
        {
          oneOf: [
            {
              properties: {
                method: { const: "get", type: "string" },
                url: { type: "string" },
              },
              required: ["method", "url"],
              type: "object",
            },
            {
              properties: { method: { const: "flush", type: "string" } },
              required: ["method"],
              type: "object",
            },
          ],
          properties: {
            call: { format: "int32", type: "integer" },
            type: { const: "call", type: "string" },
          },
          required: ["type", "call"],
          type: "object",
        },
      ],
    },
  },
  title: "Line",
};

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

  it("hands any value on as it is", () => {
    const { header: anyHeader, source: anySource } = read(
      linesOf(
        { shown: { params: { any: true }, result: { any: true } } },
        { shown: ["result"] },
      ),
      ["shown"],
    );
    expect(anyHeader).toContain("  std::optional<base::Value> params;\n");
    expect(anyHeader).toContain("  base::Value result;\n");
    expect(anySource).toContain("out = value.Clone();");
  });

  it("hands any object on as it is", () => {
    const { header, source } = read(
      linesOf(
        {
          shown: {
            params: { additionalProperties: true, type: "object" },
          },
        },
        { shown: ["params"] },
      ),
      ["shown"],
    );
    expect(header).toContain("  base::DictValue params;\n");
    expect(source).toContain("out = dict->Clone();");
    expect(source).toContain('return at.Fail("is not an object");');
  });

  it("tells a null that unsets from a key left out", () => {
    const { header: unsetHeader, source: unsetSource } = read(
      linesOf(
        {
          shown: {
            mode: {
              anyOf: [{ $ref: "#/$defs/Tilt" }, { type: "null" }],
              "x-null-unsets": true,
            },
            switches: {
              default: {},
              properties: { on: { type: ["boolean", "null"] } },
              type: "object",
              "x-null-unsets": true,
            },
          },
        },
        {},
        { Tilt: { enum: ["none", "rotate-90"], type: "string" } },
      ),
      ["shown"],
    );
    expect(unsetHeader).toContain(
      "  std::optional<std::optional<Tilt>> mode;\n",
    );
    expect(unsetHeader).toContain("  std::optional<std::optional<bool>> on;\n");
    expect(unsetSource).toContain('Unsettable(dict, "mode", out.mode, at)');
    expect(unsetSource).toContain('Unsettable(dict, "on", out.on, at)');
  });

  it("names the namespace it is told to", () => {
    const { header: named } = readerOfLines(PRESENCES, {
      header: ["A test."],
      name: "TestLine",
      namespace: "domicile::test_wire",
      path: "components/test/test_lines.h",
      reads: ["shown"],
      union: "Line",
    });
    expect(named).toContain("namespace domicile::test_wire {");
    expect(named).not.toContain("namespace domicile::wire {");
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
    ).toThrow("Tree holds itself other than in a list");
  });

  it("declares ahead a definition a list in it holds", () => {
    const { header, source } = read(
      linesOf(
        { shown: { tree: { $ref: "#/$defs/Tree" } } },
        { shown: ["tree"] },
        {
          Tree: {
            properties: {
              children: { items: { $ref: "#/$defs/Tree" }, type: "array" },
              label: { type: "string" },
            },
            required: ["label"],
            type: "object",
          },
        },
      ),
      ["shown"],
    );
    expect(header).toContain("struct Tree;\n\nstruct Tree {");
    expect(header).toContain("std::optional<std::vector<Tree>> children;");
    expect(source).toContain(
      "bool ReadFields(const base::DictValue& dict, Tree& out, Path& at);",
    );
  });

  it("names the type of each line it reads by the line's struct", () => {
    const { header } = read(PRESENCES, ["shown"]);
    expect(header).toContain(
      "template <typename Line>\ninline constexpr std::string_view kTypeOf = std::string_view();",
    );
    expect(header).toContain(
      'template <>\ninline constexpr std::string_view kTypeOf<TestLineShown> =\n    "shown";',
    );
    expect(header).not.toContain("kTypeOf<TestLineUnread>");
  });

  it("reads a union flattened into a line from the line's own keys", () => {
    const { header, source } = read(FLATTENED, ["call"]);
    expect(header).toContain("struct TestLineCallGet {\n  std::string url;\n");
    expect(header).toContain(
      "using TestLineCallMethod = std::variant<TestLineCallGet, TestLineCallFlush>;",
    );
    expect(header).toContain(
      "  int32_t call = 0;\n  TestLineCallMethod method;\n",
    );
    expect(source).toContain(
      'Required(dict, "call", out.call, at) &&\n         ReadFields(dict, out.method, at)',
    );
    expect(source).toContain('dict.FindString("method")');
  });

  it("refuses flattened alternatives that name no tag", () => {
    const untagged: RootSchema = {
      $defs: {
        Line: {
          oneOf: [
            {
              oneOf: [
                { properties: { url: { type: "string" } }, type: "object" },
                { properties: { all: { type: "boolean" } }, type: "object" },
              ],
              properties: { type: { const: "call", type: "string" } },
              required: ["type"],
              type: "object",
            },
          ],
        },
      },
      title: "Line",
    };
    expect(() => read(untagged, ["call"])).toThrow(
      "TestLineCall's alternatives have no tag they all name",
    );
  });

  it("compares each struct it declares by its members", () => {
    expect(read(FLATTENED, ["call"]).header).toContain(
      "  std::string url;\n\n  friend bool operator==(const TestLineCallGet&,\n                         const TestLineCallGet&) = default;\n};",
    );
  });

  it("declares nothing ahead when no list holds its own definition", () => {
    expect(read(PRESENCES, ["shown"]).header).not.toMatch(/^struct \w+;$/m);
  });
});

describe("writerOfLines", () => {
  const reader = read(PRESENCES, ["shown"]);
  const written = linesOf(
    {
      said: {
        at: { $ref: "#/$defs/Tilt" },
        to: { type: ["string", "null"] },
        words: { items: { type: "string" }, type: "array" },
      },
      unwritten: { what: { type: "string" } },
    },
    { said: ["at", "words"], unwritten: ["what"] },
    { Tilt: { enum: ["none", "rotate-90"], type: "string" } },
  );
  const write = (beside: boolean) =>
    writerOfLines(written, {
      header: ["A test."],
      lines: [{ name: "TestOut", union: "Line", writes: ["said"] }],
      path: "components/test/test_out.h",
      ...(beside
        ? { beside: { path: "components/test/test_lines.h", reader } }
        : {}),
    });

  it("writes each line it names with its tag, and nothing else", () => {
    const { header, source } = write(false);
    expect(header).toContain("struct TestOutSaid {");
    expect(header).not.toContain("TestOutUnwritten");
    expect(header).toContain(
      "base::DictValue WriteLine(const TestOutSaid& line);",
    );
    expect(source).toContain('dict.Set("type", "said");');
  });

  it("leaves an absent optional out rather than writing null", () => {
    const { source } = write(false);
    expect(source).toContain(
      '  if (value.to) {\n    dict.Set("to", ValueOf(*value.to));\n  }\n',
    );
    expect(source).toContain('  dict.Set("words", ValueOf(value.words));\n');
  });

  it("reuses a type the reader beside it declares", () => {
    const alone = write(false);
    expect(alone.header).toContain("enum class Tilt {");
    expect(alone.header).toContain("std::string_view NameOf(Tilt value);");
    expect(alone.header).not.toContain("test_lines.h");
    const beside = write(true);
    expect(beside.header).not.toContain("enum class Tilt {");
    expect(beside.header).not.toContain("NameOf(Tilt");
    expect(beside.header).toContain('#include "components/test/test_lines.h"');
  });

  it("writes a flattened union's keys beside the line's own", () => {
    const { source } = writerOfLines(FLATTENED, {
      header: ["A test."],
      lines: [{ name: "TestOut", union: "Line", writes: ["call"] }],
      path: "components/test/test_out.h",
    });
    expect(source).toContain("  dict.Merge(FieldsOf(value.method));\n");
    expect(source).toContain('dict.Set("method", TagOf(held));');
  });

  it("writes a line the reader beside it reads with that reader's struct", () => {
    const { header, source } = writerOfLines(PRESENCES, {
      beside: { path: "components/test/test_lines.h", reader },
      header: ["A test."],
      lines: [{ name: "TestLine", union: "Line", writes: ["shown"] }],
      path: "components/test/test_out.h",
    });
    expect(header).not.toContain("struct TestLineShown {");
    expect(header).toContain(
      "base::DictValue WriteLine(const TestLineShown& line);",
    );
    expect(source).toContain('dict.Set("type", "shown");');
  });
});

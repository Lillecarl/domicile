import { describe, expect, it } from "bun:test";

import type { JsonSchema, RootSchema } from "./json-schema";
import { jsonSchemaToZod } from "./json-schema-to-zod";

const HEADER = ["Generated."];

const emit = (
  root: JsonSchema,
  defs: Readonly<Record<string, JsonSchema>> = {},
): string =>
  jsonSchemaToZod(
    { ...root, $defs: defs, title: "Config" },
    { header: HEADER },
  );

/** The Zod schema `schema` emits, as the root's only property. */
const schemaOf = (schema: JsonSchema): string => {
  const emitted = emit({
    properties: { value: schema },
    required: ["value"],
    type: "object",
  });
  const match = /^ {2}value: (.*),\n\}\);/ms.exec(emitted);
  if (match?.[1] === undefined) {
    throw new Error(`no property in ${emitted}`);
  } else {
    return match[1];
  }
};

describe("jsonSchemaToZod", () => {
  it("writes any value, the schema `true`, as z.unknown()", () => {
    expect(schemaOf({ items: { any: true }, type: "array" })).toBe(
      "z.array(z.unknown())",
    );
  });

  it("starts with the header and imports Zod", () => {
    expect(emit({ type: "object" })).toStartWith(
      '// Generated.\n\nimport { z } from "zod";\n',
    );
  });

  it("closes an object, filling an unset property from its default", () => {
    expect(
      emit({
        description: "The config.",
        properties: {
          name: { type: "string" },
          size: { default: 1, type: "integer" },
        },
        required: ["name"],
        type: "object",
      }),
    ).toContain(`/** The config. */
export const configSchema = z.strictObject({
  name: z.string(),
  size: z.number().int().prefault(1),
});`);
  });

  it("reads null and an unset nullable property as undefined", () => {
    expect(
      emit({
        properties: { name: { default: null, type: ["string", "null"] } },
        type: "object",
      }),
    ).toContain(
      "name: z.string().nullish().transform((value) => value ?? undefined),",
    );
    expect(
      schemaOf({ anyOf: [{ $ref: "#/$defs/Mode" }, { type: "null" }] }),
    ).toBe("modeSchema.nullish().transform((value) => value ?? undefined)");
  });

  it("throws on an optional property with no default to fill in", () => {
    expect(() =>
      emit({ properties: { name: { type: "string" } }, type: "object" }),
    ).toThrow("name");
  });

  it("emits each definition before the schemas that use it", () => {
    expect(
      emit(
        {
          properties: { pair: { $ref: "#/$defs/Pair" } },
          required: ["pair"],
          type: "object",
        },
        {
          Mode: { enum: ["dark", "light"], type: "string" },
          Pair: { prefixItems: [{ $ref: "#/$defs/Mode" }], type: "array" },
        },
      ),
    ).toEndWith(`export const modeSchema = z.enum(["dark", "light"]);

export const pairSchema = z.tuple([modeSchema]);

export const configSchema = z.strictObject({
  pair: pairSchema,
});
`);
  });

  it("checks the constraints the schema states", () => {
    expect(schemaOf({ maximum: 9, minimum: -1, type: "number" })).toBe(
      "z.number().min(-1).max(9)",
    );
    expect(schemaOf({ format: "uint32", minimum: 1, type: "integer" })).toBe(
      "z.number().int().min(1).max(4294967295)",
    );
    expect(schemaOf({ format: "int64", type: "integer" })).toBe(
      "z.number().int()",
    );
    expect(() => schemaOf({ format: "uint8", type: "integer" })).toThrow(
      "uint8",
    );
    expect(schemaOf({ exclusiveMinimum: 0, type: "number" })).toBe(
      "z.number().gt(0)",
    );
    expect(schemaOf({ pattern: "^#[0-9a-f]{6}$", type: "string" })).toBe(
      'z.string().regex(new RegExp("^#[0-9a-f]{6}$"))',
    );
    expect(
      schemaOf({
        items: { type: "integer" },
        maxItems: 2,
        minItems: 2,
        type: "array",
      }),
    ).toBe("z.array(z.number().int()).min(2).max(2)");
  });

  it("emits maps, open objects, constants and unions", () => {
    expect(
      schemaOf({ additionalProperties: { type: "boolean" }, type: "object" }),
    ).toBe("z.record(z.string(), z.boolean())");
    expect(schemaOf({ additionalProperties: true, type: "object" })).toBe(
      "z.record(z.string(), z.unknown())",
    );
    expect(schemaOf({ const: "on", type: "string" })).toBe('z.literal("on")');
    expect(
      schemaOf({
        oneOf: [{ const: "on" }, { items: { type: "string" }, type: "array" }],
      }),
    ).toBe('z.union([z.literal("on"), z.array(z.string())])');
  });

  it("writes a union of names as one enum, in its order", () => {
    expect(
      schemaOf({
        oneOf: [
          { enum: ["normal", "rotate-180"], type: "string" },
          { const: "rotate-90", type: "string" },
        ],
      }),
    ).toBe('z.enum(["normal", "rotate-180", "rotate-90"])');
  });

  it("throws on a reference cycle, which it cannot order", () => {
    expect(() =>
      emit(
        { type: "object" },
        { Tree: { items: { $ref: "#/$defs/Tree" }, type: "array" } },
      ),
    ).toThrow("Tree");
  });

  it("writes only what it is asked for, past a cycle in what it leaves out", () => {
    const zod = jsonSchemaToZod(
      {
        $defs: {
          Leaf: { type: "string" },
          Tree: {
            properties: {
              children: { items: { $ref: "#/$defs/Tree" }, type: "array" },
              leaf: { $ref: "#/$defs/Leaf" },
            },
            type: "object",
          },
          Wanted: {
            properties: { leaf: { $ref: "#/$defs/Leaf" } },
            required: ["leaf"],
            type: "object",
          },
        },
        title: "Root",
        type: "object",
      },
      { header: HEADER, only: ["Wanted"] },
    );
    expect(zod).toContain("export const leafSchema");
    expect(zod).toContain("export const wantedSchema");
    expect(zod).not.toContain("treeSchema");
  });

  describe("read as a wire", () => {
    const wire = (root: JsonSchema): string =>
      jsonSchemaToZod(
        { ...root, $defs: {}, title: "Line" },
        {
          header: HEADER,
          reading: { unknownKeys: "ignore", unsetWithoutDefault: "optional" },
        },
      );

    it("drops unknown keys, and leaves a property with no default unset", () => {
      expect(
        wire({
          properties: { name: { type: "string" }, size: { type: "integer" } },
          required: ["name"],
          type: "object",
        }),
      ).toContain(`export const lineSchema = z.object({
  name: z.string(),
  size: z.number().int().optional(),
});`);
    });
  });

  it("extends a definition with a variant's own properties", () => {
    expect(
      emit(
        {
          oneOf: [
            {
              $ref: "#/$defs/Status",
              properties: { type: { const: "status", type: "string" } },
              required: ["type"],
              type: "object",
            },
          ],
        },
        {
          Status: {
            properties: { locked: { type: "boolean" } },
            required: ["locked"],
            type: "object",
          },
        },
      ),
    ).toContain(
      `export const configSchema = statusSchema.extend(z.strictObject({
  type: z.literal("status"),
}).shape);`,
    );
  });

  it("gives each variant of a flattened enum the fields beside it", () => {
    expect(
      schemaOf({
        oneOf: [
          {
            properties: { phase: { const: "begin", type: "string" } },
            required: ["phase"],
            type: "object",
          },
          {
            properties: { phase: { const: "end", type: "string" } },
            required: ["phase"],
            type: "object",
          },
        ],
        properties: { app_id: { type: "string" } },
        required: ["app_id"],
        type: "object",
      }),
    ).toBe(`z.union([z.strictObject({
    app_id: z.string(),
    phase: z.literal("begin"),
  }), z.strictObject({
    app_id: z.string(),
    phase: z.literal("end"),
  })])`);
  });

  it("writes only the definitions asked for, after what they use", () => {
    const written = jsonSchemaToZod(
      {
        $defs: {
          Pick: { enum: ["a", "b"], type: "string" },
          Request: {
            properties: { pick: { $ref: "#/$defs/Pick" } },
            required: ["pick"],
            type: "object",
          },
          Unused: { type: "boolean" },
        },
        title: "Config",
        type: "object",
      },
      { header: HEADER, only: ["Request"] },
    );
    expect(written).toContain(`export const pickSchema = z.enum(["a", "b"]);

export const requestSchema = z.strictObject({`);
    expect(written).not.toContain("unusedSchema");
    expect(written).not.toContain("configSchema");
  });

  it("writes the lines asked for of a union, with what they use", () => {
    const line = (type: string): JsonSchema => ({
      properties: {
        pick: { $ref: "#/$defs/Pick" },
        type: { const: type, type: "string" },
      },
      required: ["type", "pick"],
      type: "object",
    });
    const root: RootSchema = {
      $defs: {
        Message: { oneOf: [line("say_hi"), line("say_bye")] },
        Pick: { enum: ["a", "b"], type: "string" },
        Unused: { type: "boolean" },
      },
      title: "Config",
      type: "object",
    };
    const written = jsonSchemaToZod(root, {
      header: HEADER,
      lines: { types: ["say_bye"], union: "Message" },
    });
    expect(written).toContain(`export const pickSchema = z.enum(["a", "b"]);

export const sayByeLineSchema = z.strictObject({
  pick: pickSchema,
  type: z.literal("say_bye"),
});`);
    expect(written).not.toContain("say_hi");
    expect(written).not.toContain("unusedSchema");
    expect(written).not.toContain("configSchema");
    expect(() =>
      jsonSchemaToZod(root, {
        header: HEADER,
        lines: { types: ["say_what"], union: "Message" },
      }),
    ).toThrow("Message has no say_what line");
  });
});

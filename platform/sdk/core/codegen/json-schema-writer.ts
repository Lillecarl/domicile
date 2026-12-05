// What every generator from a parsed JSON Schema shares: walking a schema's
// union, references, objects and property names. Each generator says how to
// write each piece in its language through a `Writer`.

import type { JsonSchema, TypeName } from "./json-schema";

/** How a generator writes the pieces [`alternativesOf`] finds. */
export type Writer = {
  /** A use of the definition `name`. */
  readonly reference: (name: string) => string;
  /**
   * The definition `name`, an object, with the properties `own` names too, as
   * serde writes a tagged enum's variant that holds a struct.
   */
  readonly extension: (name: string, own: JsonSchema, indent: string) => string;
  /** An enum of strings: one member, or one for each value. */
  readonly enumOf: (values: readonly string[]) => readonly string[];
  readonly constOf: (value: string) => string;
  /** Any JSON value, as the schema `true` allows. */
  readonly any: string;
  /** A schema of a single `type`, which may hold others at `indent`. */
  readonly typed: (
    type: TypeName,
    schema: JsonSchema,
    indent: string,
  ) => string;
};

/** How a generator writes the three kinds of object [`objectOf`] tells apart. */
export type ObjectWriter = {
  /** One that names its keys. */
  readonly closed: (schema: JsonSchema, indent: string) => string;
  /** One open to any key, of any value. */
  readonly open: string;
  /** A map: any key, each value `values`. */
  readonly map: (values: JsonSchema, indent: string) => string;
};

const DEFINITION = "#/$defs/";

/** A property name JavaScript takes unquoted. */
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** A file's leading comment, from its lines. */
export const headerComment = (lines: readonly string[]): string =>
  lines.map((line) => `// ${line}`.trimEnd()).join("\n");

/** The members of the union `schema` is, one for a schema that is not one. */
export const alternativesOf = (
  schema: JsonSchema,
  indent: string,
  writer: Writer,
): readonly string[] => {
  const variants = schema.oneOf ?? schema.anyOf;
  if (schema.any === true) {
    return [writer.any];
  } else if (schema.$ref !== undefined && schema.properties !== undefined) {
    const { $ref, ...own } = schema;
    return [writer.extension(definitionNamed($ref), own, indent)];
  } else if (schema.$ref !== undefined) {
    return [writer.reference(definitionNamed(schema.$ref))];
  } else if (schema.enum !== undefined) {
    return writer.enumOf(schema.enum);
  } else if (schema.const !== undefined) {
    return [writer.constOf(schema.const)];
  } else if (variants !== undefined) {
    return variants.flatMap((variant) =>
      alternativesOf(withShared(schema, variant), indent, writer),
    );
  } else if (schema.type === undefined) {
    throw new Error(`no type in ${JSON.stringify(schema)}`);
  } else {
    return [schema.type]
      .flat()
      .map((type) => writer.typed(type, schema, indent));
  }
};

/**
 * The strings `schema` allows, in its order, when it allows only strings: an
 * `enum`, a `const`, or a union of them, as serde writes a unit-only enum.
 * Undefined for any other schema.
 */
export const stringsOf = (
  schema: JsonSchema,
): readonly string[] | undefined => {
  const variants = schema.oneOf ?? schema.anyOf;
  if (schema.$ref !== undefined || schema.properties !== undefined) {
    return undefined;
  } else if (schema.enum !== undefined) {
    return schema.enum;
  } else if (schema.const !== undefined) {
    return [schema.const];
  } else if (variants === undefined) {
    return undefined;
  } else {
    const each = variants.map(stringsOf);
    return each.every((strings) => strings !== undefined)
      ? each.flat()
      : undefined;
  }
};

/**
 * `variant` with the properties its union names for every variant, as serde
 * writes an enum flattened into a struct: the struct's fields beside each
 * variant's own.
 */
export const withShared = (
  union: JsonSchema,
  variant: JsonSchema,
): JsonSchema =>
  union.properties === undefined
    ? variant
    : {
        ...variant,
        properties: { ...union.properties, ...variant.properties },
        required: [...(union.required ?? []), ...(variant.required ?? [])],
        type: "object",
      };

/** The object `schema` is, as `writer` writes its kind. */
export const objectOf = (
  schema: JsonSchema,
  indent: string,
  writer: ObjectWriter,
): string => {
  if (schema.additionalProperties === undefined) {
    return writer.closed(schema, indent);
  } else if (schema.additionalProperties === true) {
    return writer.open;
  } else {
    return writer.map(schema.additionalProperties, indent);
  }
};

/** The definition `name`; a name with none throws. */
export const definitionOf = (
  $defs: Readonly<Record<string, JsonSchema>>,
  name: string,
): JsonSchema => {
  const schema = $defs[name];
  if (schema === undefined) {
    throw new Error(`a reference to no definition: ${name}`);
  } else {
    return schema;
  }
};

/** The definitions `schema` refers to, anywhere inside it. */
export const references = (schema: JsonSchema): readonly string[] => [
  ...(schema.$ref === undefined ? [] : [definitionNamed(schema.$ref)]),
  ...[
    ...(schema.anyOf ?? []),
    ...(schema.oneOf ?? []),
    ...(schema.prefixItems ?? []),
    ...Object.values(schema.properties ?? {}),
    ...(schema.items === undefined ? [] : [schema.items]),
    ...(schema.additionalProperties === undefined ||
    schema.additionalProperties === true
      ? []
      : [schema.additionalProperties]),
  ].flatMap(references),
];

/** `roots` and every definition they use, at any depth, beside `seen`. */
export const usedBy = (
  $defs: Readonly<Record<string, JsonSchema>>,
  roots: readonly string[],
  seen: ReadonlySet<string> = new Set(),
): ReadonlySet<string> =>
  roots.reduce(
    (found, root) =>
      found.has(root)
        ? found
        : usedBy(
            $defs,
            references(definitionOf($defs, root)),
            new Set([...found, root]),
          ),
    seen,
  );

/** The definition a `$ref` names; one outside the definitions throws. */
export const definitionNamed = ($ref: string): string => {
  if ($ref.startsWith(DEFINITION)) {
    return $ref.slice(DEFINITION.length);
  } else {
    throw new Error(`a reference outside the definitions: ${$ref}`);
  }
};

/** `name` as an object key: bare when it is an identifier, else quoted. */
export const propertyName = (name: string): string =>
  IDENTIFIER.test(name) ? name : JSON.stringify(name);

// TypeScript types for a parsed JSON Schema: the root becomes a type named by
// its title, each definition a type of its own, and each description its
// JSDoc.
//
// The output is unformatted; the caller runs a formatter over it.

import { jsDoc } from "./js-doc";
import type { JsonSchema, RootSchema, TypeName } from "./json-schema";
import type { Writer } from "./json-schema-writer";
import {
  alternativesOf,
  headerComment,
  objectOf as objectOfKind,
  propertyName,
} from "./json-schema-writer";

export type Options = {
  /** The file's leading comment, one line each. */
  readonly header: readonly string[];
};

export const jsonSchemaToTypeScript = (
  { $defs, title, ...root }: RootSchema,
  options: Options,
): string =>
  [
    headerComment(options.header),
    definition(title, root),
    ...Object.entries($defs).map(([name, schema]) => definition(name, schema)),
  ]
    .join("\n\n")
    .concat("\n");

const definition = (name: string, schema: JsonSchema): string =>
  `${doc(schema, "")}export type ${name} = ${typeOf(schema, "")};`;

const typeOf = (schema: JsonSchema, indent: string): string =>
  alternatives(schema, indent).join(" | ");

const alternatives = (schema: JsonSchema, indent: string): readonly string[] =>
  alternativesOf(schema, indent, WRITER);

const typeNamed = (
  type: TypeName,
  schema: JsonSchema,
  indent: string,
): string => {
  switch (type) {
    case "array": {
      return arrayOf(schema, indent);
    }
    case "boolean":
    case "null":
    case "string": {
      return type;
    }
    case "integer":
    case "number": {
      return "number";
    }
    case "object": {
      return objectOf(schema, indent);
    }
  }
};

const arrayOf = (schema: JsonSchema, indent: string): string => {
  if (schema.prefixItems !== undefined) {
    return `[${schema.prefixItems.map((item) => typeOf(item, indent)).join(", ")}]`;
  } else if (schema.items === undefined) {
    throw new Error(`an array with no items in ${JSON.stringify(schema)}`);
  } else {
    const element = alternatives(schema.items, indent);
    return element.length === 1
      ? `${element.join("")}[]`
      : `(${element.join(" | ")})[]`;
  }
};

const objectOf = (schema: JsonSchema, indent: string): string =>
  objectOfKind(schema, indent, {
    closed: closedObjectOf,
    map: (values, inner) =>
      `Record<string, ${alternatives(values, inner).join(" | ")}>`,
    open: "Record<string, unknown>",
  });

const closedObjectOf = (schema: JsonSchema, indent: string): string => {
  const inner = `${indent}  `;
  const required = new Set(schema.required);
  const properties = Object.entries(schema.properties ?? {}).map(
    ([name, property]) =>
      `${doc(property, inner)}${inner}${propertyName(name)}${required.has(name) ? "" : "?"}: ${typeOf(property, inner)};\n`,
  );
  return properties.length === 0 ? "{}" : `{\n${properties.join("")}${indent}}`;
};

const WRITER: Writer = {
  constOf: (value) => JSON.stringify(value),
  enumOf: (values) => values.map((value) => JSON.stringify(value)),
  extension: (name, own, indent) => `${name} & ${closedObjectOf(own, indent)}`,
  reference: (name) => name,
  typed: (type, schema, indent) => typeNamed(type, schema, indent),
};

const doc = (schema: JsonSchema, indent: string): string =>
  jsDoc(schema.description?.split("\n") ?? [], indent);

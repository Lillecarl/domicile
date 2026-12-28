// The engine's reader of the chrome socket's lines, from the protocol's JSON
// Schema: a C++ struct for each line it reads and each type those hold, and a
// reader from `base::Value` to them that checks every field as serde does.
//
// The reader is strict where the schema is: a missing required field, a value
// of the wrong type, a name an enum does not have or a number out of its
// type's range fails the whole line, with where and why. Unknown keys are
// skipped, so a newer compositor may add fields; an `Option` may be absent or
// `null`; a field with a default may be absent, and an enum field with a
// default keeps it for a name this engine does not know, so a newer compositor
// may add values there too.

import type { JsonSchema, RootSchema, TypeName } from "./json-schema";
import {
  definitionNamed,
  definitionOf,
  headerComment,
  stringsOf,
  withShared,
} from "./json-schema-writer";

/** A C++ type of a value on the wire. */
type CppType =
  | { readonly kind: "string" }
  | { readonly kind: "bool" }
  | { readonly kind: "integer"; readonly cpp: string }
  | { readonly kind: "number"; readonly cpp: "double" | "float" }
  | { readonly kind: "optional"; readonly of: CppType }
  | { readonly kind: "vector"; readonly of: CppType }
  | { readonly kind: "array"; readonly of: CppType; readonly length: number }
  | { readonly kind: "map"; readonly of: CppType }
  | { readonly kind: "named"; readonly name: string }
  /** Any JSON value, handed on as it is. */
  | { readonly kind: "any" }
  /** Any JSON object, handed on as it is. */
  | { readonly kind: "object" };

/** What a JSON value is, which tells an untagged union's alternatives apart. */
type JsonKind = "string" | "bool" | "number" | "list" | "dict";

/** A struct's member. */
type Field = {
  /** The key on the wire. */
  readonly key: string;
  /** The C++ member. */
  readonly member: string;
  readonly type: CppType;
  /**
   * `required`: the key must be there. `optional`: absent or `null` is
   * `std::nullopt`. `defaulted`: absent keeps `initializer`. `named`: an enum
   * that keeps `initializer` when absent or a name this engine does not know,
   * as a newer compositor may write. `unsettable`: absent is `std::nullopt`,
   * and `null` a held `std::nullopt`, which unsets it. `flattened`: a tagged
   * union whose alternatives' keys sit beside the struct's own, under its
   * tag `key`, as serde flattens an enum into a struct.
   */
  readonly presence:
    | "required"
    | "optional"
    | "defaulted"
    | "named"
    | "unsettable"
    | "flattened";
  readonly initializer?: string | undefined;
  readonly doc?: string | undefined;
};

/** A type the generated header declares. */
type Declaration =
  | {
      readonly kind: "enum";
      readonly name: string;
      readonly values: readonly string[];
      readonly doc?: string | undefined;
    }
  | {
      readonly kind: "struct";
      readonly name: string;
      /** A definition whose fields it holds too, as serde flattens one. */
      readonly base?: string | undefined;
      readonly fields: readonly Field[];
      readonly doc?: string | undefined;
    }
  | {
      readonly kind: "untagged";
      readonly name: string;
      /** Each alternative, and the kind of JSON value that is it. */
      readonly alternatives: readonly {
        readonly type: CppType;
        readonly json: JsonKind;
      }[];
      readonly doc?: string | undefined;
    }
  | {
      readonly kind: "union";
      readonly name: string;
      /** The key whose value names the alternative. */
      readonly tag: string;
      readonly alternatives: readonly {
        readonly value: string;
        readonly struct: string;
      }[];
      readonly doc?: string | undefined;
    };

/** What [`readerOf`] writes. */
export type Reader = {
  /** The root union's alternatives: which lines the engine reads. */
  readonly roots: readonly string[];
  /** Every C++ name the header declares, which a writer beside it reuses. */
  readonly declared: ReadonlySet<string>;
  /** `host_lines.h`. */
  readonly header: string;
  /** `host_lines.cc`. */
  readonly source: string;
};

/** Where the generated files are, from `src/`, and their names. */
export type ReaderOptions = {
  /** The definition of the union of lines, such as `HostMessage`. */
  readonly union: string;
  /** The `type`s of the lines the engine reads. Others are not generated. */
  readonly reads: readonly string[];
  /** The header, from the engine's `src/`. */
  readonly path: string;
  /** The C++ name of the union of the lines read, such as `HostLine`. */
  readonly name: string;
  /** The header comment's lines. */
  readonly header: readonly string[];
  /** The C++ namespace, `domicile::wire` unless another wire's. */
  readonly namespace?: string;
};

const KEYWORDS = new Set([
  "auto",
  "bool",
  "case",
  "char",
  "class",
  "const",
  "default",
  "delete",
  "do",
  "double",
  "else",
  "enum",
  "explicit",
  "export",
  "extern",
  "false",
  "float",
  "for",
  "friend",
  "goto",
  "if",
  "inline",
  "int",
  "long",
  "namespace",
  "new",
  "operator",
  "private",
  "protected",
  "public",
  "register",
  "return",
  "short",
  "signed",
  "sizeof",
  "static",
  "struct",
  "switch",
  "template",
  "this",
  "throw",
  "true",
  "try",
  "typedef",
  "typename",
  "union",
  "unsigned",
  "using",
  "virtual",
  "void",
  "volatile",
  "while",
]);

const INTEGERS: Readonly<Record<string, string>> = {
  int: "int64_t",
  int8: "int8_t",
  int16: "int16_t",
  int32: "int32_t",
  int64: "int64_t",
  uint: "uint64_t",
  uint8: "uint8_t",
  uint16: "uint16_t",
  uint32: "uint32_t",
  uint64: "uint64_t",
};

/** `app_appeared` as a C++ type name: `AppAppeared`. */
export const pascal = (name: string): string =>
  name
    .split(/[-_ ]/)
    .filter((word) => word !== "")
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join("");

/** A wire name as a C++ enumerator: `rotate-90` is `kRotate90`. */
export const enumeratorOf = (name: string): string => `k${pascal(name)}`;

/** A wire key as a C++ member: itself, unless it is a keyword. */
export const memberOf = (key: string): string => {
  const member = key.replace(/[^A-Za-z0-9_]/g, "_");
  return KEYWORDS.has(member) ? `${member}_` : member;
};

/** `text` as `//` lines at `indent`, wrapped at 80 columns. */
export const commentOf = (text: string | undefined, indent: string): string => {
  if (text === undefined || text.trim() === "") {
    return "";
  }
  const width = 80 - indent.length - 3;
  const lines = text.split("\n").flatMap((paragraph) => {
    if (paragraph.trim() === "") {
      return [""];
    }
    const wrapped: string[] = [];
    let line = "";
    for (const word of paragraph.trim().split(/\s+/)) {
      if (line !== "" && line.length + 1 + word.length > width) {
        wrapped.push(line);
        line = word;
      } else {
        line = line === "" ? word : `${line} ${word}`;
      }
    }
    wrapped.push(line);
    return wrapped;
  });
  return `${lines.map((line) => `${indent}// ${line}`.trimEnd()).join("\n")}\n`;
};

/** The schema's `type`s other than `null`, and whether it allows `null`. */
const typesOf = (
  schema: JsonSchema,
): { readonly types: readonly TypeName[]; readonly nullable: boolean } => {
  const all = schema.type === undefined ? [] : [schema.type].flat();
  return {
    nullable: all.includes("null"),
    types: all.filter((type) => type !== "null"),
  };
};

/** `schema` without the `null` in its union, and whether it had one. */
const withoutNull = (
  schema: JsonSchema,
): { readonly schema: JsonSchema; readonly nullable: boolean } => {
  const variants = schema.anyOf ?? schema.oneOf;
  if (variants !== undefined && schema.properties === undefined) {
    const rest = variants.filter(
      (variant) => !(variant.type === "null" && variant.$ref === undefined),
    );
    if (rest.length === 1 && rest.length < variants.length) {
      const [only] = rest;
      if (only !== undefined) {
        return {
          nullable: true,
          schema: { ...only, description: schema.description },
        };
      }
    }
  }
  const { types, nullable } = typesOf(schema);
  if (nullable) {
    const [only, ...others] = types;
    if (only === undefined || others.length > 0) {
      throw new Error(`a union of types: ${JSON.stringify(schema)}`);
    }
    return { nullable, schema: { ...schema, type: only } };
  }
  return { nullable: false, schema };
};

/** The key every alternative names a constant under: a tagged union's tag. */
const tagOf = (alternatives: readonly JsonSchema[]): string | undefined => {
  const [first] = alternatives;
  const keys = Object.entries(first?.properties ?? {})
    .filter(([, property]) => property.const !== undefined)
    .map(([key]) => key);
  return keys.find((key) =>
    alternatives.every(
      (alternative) => alternative.properties?.[key]?.const !== undefined,
    ),
  );
};

/** Turns the schema's definitions into C++ declarations, in use order. */
class Model {
  readonly declarations: Declaration[] = [];
  /** What JSON value each declared name reads from. */
  private readonly kinds = new Map<string, JsonKind>();
  /** How often each name is used, and how often by a `named` field. */
  private readonly uses = new Map<string, number>();
  private readonly namedUses = new Map<string, number>();
  private readonly declared = new Set<string>();
  private readonly declaring = new Set<string>();
  /**
   * The structs a list holds while they are still being declared, as a menu
   * entry holds its submenu's: declared ahead, since a `std::vector` may hold
   * a type that is not complete yet.
   */
  readonly ahead = new Set<string>();
  /** How many lists deep the type being read is, in this definition. */
  #inList = 0;

  constructor(private readonly root: RootSchema) {}

  /** The definition `name`, declared before anything that uses it. */
  definition(name: string): string {
    if (this.declared.has(name)) {
      return name;
    } else if (this.declaring.has(name) && this.#inList > 0) {
      this.ahead.add(name);
      return name;
    } else if (this.declaring.has(name)) {
      throw new Error(
        `${name} holds itself other than in a list, which a C++ value cannot`,
      );
    }
    // A list in the definition that holds this one is not a list in this.
    const inList = this.#inList;
    this.#inList = 0;
    this.declaring.add(name);
    this.declare(name, definitionOf(this.root.$defs, name));
    this.declaring.delete(name);
    this.#inList = inList;
    return name;
  }

  /** The union `name`'s alternatives that `reads` names, as structs. */
  lines(
    union: string,
    reads: readonly string[],
    name: string,
  ): readonly string[] {
    const schema = definitionOf(this.root.$defs, union);
    const variants = schema.oneOf ?? schema.anyOf ?? [];
    const tag = tagOf(variants);
    if (tag === undefined) {
      throw new Error(`${union} is not a tagged union`);
    }
    const byValue = new Map(
      variants.map((variant) => [variant.properties?.[tag]?.const, variant]),
    );
    const missing = reads.filter((value) => !byValue.has(value));
    if (missing.length > 0) {
      throw new Error(`${union} has no ${missing.join(", ")}`);
    }
    const alternatives = reads.map((value) => {
      const variant = byValue.get(value);
      if (variant === undefined) {
        throw new Error(`${union} has no ${value}`);
      }
      const struct = `${name}${pascal(value)}`;
      this.declareStruct(struct, variant, tag);
      return { struct, value };
    });
    this.declarations.push({
      alternatives,
      doc: schema.description,
      kind: "union",
      name,
      tag,
    });
    return alternatives.map((alternative) => alternative.struct);
  }

  private declare(name: string, schema: JsonSchema): void {
    const strings = stringsOf(schema);
    const variants = schema.oneOf ?? schema.anyOf;
    if (strings !== undefined) {
      this.declarations.push({
        doc: schema.description,
        kind: "enum",
        name,
        values: strings,
      });
      this.kinds.set(name, "string");
    } else if (variants !== undefined) {
      this.declareUnion(name, schema, variants);
    } else if (typesOf(schema).types.includes("object")) {
      this.declareStruct(name, schema, undefined);
    } else {
      throw new Error(`${name} is neither an object, a union nor an enum`);
    }
    this.declared.add(name);
  }

  private declareUnion(
    name: string,
    schema: JsonSchema,
    variants: readonly JsonSchema[],
    prefix = name,
  ): void {
    const alternatives = variants.map((variant) => withShared(schema, variant));
    const tag = tagOf(alternatives);
    if (tag === undefined) {
      this.declareUntagged(name, schema, alternatives);
      return;
    }
    const declared = alternatives.map((alternative) => {
      const value = alternative.properties?.[tag]?.const;
      if (value === undefined) {
        throw new Error(`${name} has an alternative with no ${tag}`);
      }
      const struct = `${prefix}${pascal(value)}`;
      this.declareStruct(struct, alternative, tag);
      return { struct, value };
    });
    this.declarations.push({
      alternatives: declared,
      doc: schema.description,
      kind: "union",
      name,
      tag,
    });
    this.kinds.set(name, "dict");
  }

  /** A union whose alternatives are each a different kind of JSON value. */
  private declareUntagged(
    name: string,
    schema: JsonSchema,
    variants: readonly JsonSchema[],
  ): void {
    const alternatives = variants.map((variant, index) => {
      const type = this.typeOf(variant, `${name}${index}`);
      return { json: this.jsonOf(type), type };
    });
    const kinds = alternatives.map((alternative) => alternative.json);
    if (new Set(kinds).size !== kinds.length) {
      throw new Error(
        `${name} is an untagged union of alternatives the same JSON value could be`,
      );
    }
    this.declarations.push({
      alternatives,
      doc: schema.description,
      kind: "untagged",
      name,
    });
  }

  /** A use of `name` as a value. */
  private named(name: string): CppType {
    this.uses.set(name, (this.uses.get(name) ?? 0) + 1);
    return { kind: "named", name };
  }

  /**
   * The names some value is read as, which need a reader from a value: not
   * an enum only `named` fields hold, which `DefaultedName` reads.
   */
  get valued(): ReadonlySet<string> {
    return new Set(
      [...this.uses]
        .filter(([name, uses]) => uses > (this.namedUses.get(name) ?? 0))
        .map(([name]) => name),
    );
  }

  /** The names some field, list or map holds, as a writer writes them. */
  get used(): ReadonlySet<string> {
    return new Set(this.uses.keys());
  }

  /** What JSON value `type` reads from. */
  private jsonOf(type: CppType): JsonKind {
    switch (type.kind) {
      case "string":
        return "string";
      case "bool":
        return "bool";
      case "integer":
      case "number":
        return "number";
      case "vector":
      case "array":
        return "list";
      case "map":
      case "object":
        return "dict";
      case "optional":
        throw new Error("an untagged union's alternative may be null");
      case "any":
        throw new Error("an untagged union's alternative may be any value");
      case "named": {
        const kind = this.kinds.get(type.name);
        if (kind === undefined) {
          throw new Error(`${type.name} is not one value of JSON`);
        }
        return kind;
      }
    }
  }

  private declareStruct(
    name: string,
    schema: JsonSchema,
    tag: string | undefined,
    unsetting = false,
  ): void {
    const base =
      schema.$ref === undefined
        ? undefined
        : this.definition(definitionNamed(schema.$ref));
    const required = new Set(schema.required ?? []);
    const fields = [
      ...Object.entries(schema.properties ?? {})
        .filter(([key]) => key !== tag)
        .map(([key, property]) =>
          this.field(name, key, property, required.has(key), unsetting),
        ),
      ...this.flattened(name, schema),
    ];
    this.declarations.push({
      base,
      doc: schema.description,
      fields,
      kind: "struct",
      name,
    });
    this.kinds.set(name, "dict");
  }

  /**
   * The member holding the tagged union an object's `oneOf` is, whose
   * alternatives' keys sit beside its own properties: none when it has none.
   * The union is `name` and its tag's name, each alternative `name` and its
   * tag's value.
   */
  private flattened(name: string, schema: JsonSchema): readonly Field[] {
    const variants = schema.oneOf ?? schema.anyOf;
    if (variants === undefined || schema.properties === undefined) {
      return [];
    }
    const tag = tagOf(variants);
    if (tag === undefined) {
      throw new Error(`${name}'s alternatives have no tag they all name`);
    }
    const union = `${name}${pascal(tag)}`;
    this.declareUnion(union, { oneOf: variants }, variants, name);
    this.declared.add(union);
    return [
      {
        key: tag,
        member: memberOf(tag),
        presence: "flattened",
        type: { kind: "named", name: union },
      },
    ];
  }

  private field(
    owner: string,
    key: string,
    property: JsonSchema,
    required: boolean,
    unsetting: boolean,
  ): Field {
    const { schema, nullable } = withoutNull(property);
    const unsets = property["x-null-unsets"] === true;
    const type = this.typeOf(schema, `${owner}${pascal(key)}`, unsets);
    const doc = property.description;
    if (nullable && !required && (unsets || unsetting)) {
      return {
        doc,
        key,
        member: memberOf(key),
        presence: "unsettable",
        type: { kind: "optional", of: { kind: "optional", of: type } },
      };
    } else if (nullable) {
      return {
        doc,
        key,
        member: memberOf(key),
        presence: "optional",
        type: { kind: "optional", of: type },
      };
    } else if (required) {
      return { doc, key, member: memberOf(key), presence: "required", type };
    } else if (type.kind === "named" && typeof property.default === "string") {
      this.namedUses.set(type.name, (this.namedUses.get(type.name) ?? 0) + 1);
      return {
        doc,
        initializer: `${type.name}::${enumeratorOf(property.default)}`,
        key,
        member: memberOf(key),
        presence: "named",
        type,
      };
    } else if (property.default === undefined) {
      return {
        doc,
        key,
        member: memberOf(key),
        presence: "optional",
        type: { kind: "optional", of: type },
      };
    } else {
      return {
        doc,
        initializer: initializerOf(property.default, key),
        key,
        member: memberOf(key),
        presence: "defaulted",
        type,
      };
    }
  }

  /**
   * The C++ type of `schema`; an inline object or union is named `name`. An
   * inline object `unsetting` its keys reads each one's `null` as unsetting.
   */
  private typeOf(schema: JsonSchema, name: string, unsetting = false): CppType {
    if (schema.any === true) {
      return { kind: "any" };
    }
    if (schema.$ref !== undefined && schema.properties === undefined) {
      return this.named(this.definition(definitionNamed(schema.$ref)));
    }
    const strings = stringsOf(schema);
    if (
      strings !== undefined ||
      schema.oneOf !== undefined ||
      schema.anyOf !== undefined ||
      schema.$ref !== undefined
    ) {
      if (!this.declared.has(name)) {
        this.declare(name, schema);
      }
      return this.named(name);
    }
    const { types } = typesOf(schema);
    const [type, ...others] = types;
    if (type === undefined || others.length > 0) {
      throw new Error(`${name} has no single type: ${JSON.stringify(schema)}`);
    }
    switch (type) {
      case "string":
        return { kind: "string" };
      case "boolean":
        return { kind: "bool" };
      case "integer": {
        const cpp = INTEGERS[schema.format ?? "int64"];
        if (cpp === undefined) {
          throw new Error(`${name} is an integer of format ${schema.format}`);
        }
        return { cpp, kind: "integer" };
      }
      case "number":
        return {
          cpp: schema.format === "float" ? "float" : "double",
          kind: "number",
        };
      case "array":
        return this.arrayOf(schema, name);
      case "object":
        if (schema.additionalProperties !== undefined) {
          if (
            schema.additionalProperties === true &&
            schema.properties === undefined
          ) {
            return { kind: "object" };
          } else if (
            schema.additionalProperties === true ||
            schema.properties !== undefined
          ) {
            throw new Error(`${name} is an object open to any key`);
          }
          return {
            kind: "map",
            of: this.typeOf(schema.additionalProperties, `${name}Value`),
          };
        }
        if (!this.declared.has(name)) {
          this.declareStruct(name, schema, undefined, unsetting);
          this.declared.add(name);
        }
        return this.named(name);
      case "null":
        throw new Error(`${name} is only null`);
    }
  }

  private arrayOf(schema: JsonSchema, name: string): CppType {
    if (schema.prefixItems !== undefined) {
      const items = schema.prefixItems.map((item, index) =>
        this.typeOf(item, `${name}${index}`),
      );
      const [first] = items;
      if (
        first === undefined ||
        items.some((item) => JSON.stringify(item) !== JSON.stringify(first))
      ) {
        throw new Error(`${name} is a tuple of different types`);
      }
      return { kind: "array", length: items.length, of: first };
    }
    if (schema.items === undefined) {
      throw new Error(`${name} is an array of nothing`);
    }
    const length =
      schema.minItems !== undefined && schema.minItems === schema.maxItems
        ? schema.minItems
        : undefined;
    // A `std::array` holds its items in itself, so only a vector's may be
    // declared ahead.
    this.#inList += length === undefined ? 1 : 0;
    const of = this.typeOf(schema.items, `${name}Item`);
    this.#inList -= length === undefined ? 1 : 0;
    return length === undefined
      ? { kind: "vector", of }
      : { kind: "array", length, of };
  }
}

/** A schema's `default` as a member initializer. */
const initializerOf = (value: unknown, key: string): string => {
  if (Array.isArray(value)) {
    return `{${value.map((item) => initializerOf(item, key)).join(", ")}}`;
  } else if (typeof value === "boolean") {
    return String(value);
  } else if (typeof value === "number") {
    return String(value);
  } else if (typeof value === "string") {
    return JSON.stringify(value);
  } else if (
    typeof value === "object" &&
    value !== null &&
    Object.keys(value).length === 0
  ) {
    // An empty map or an object of optional keys: each is its own empty.
    return "{}";
  } else {
    throw new Error(`${key}'s default is not one C++ can initialize with`);
  }
};

/** `type` as C++. */
const spelled = (type: CppType): string => {
  switch (type.kind) {
    case "string":
      return "std::string";
    case "bool":
      return "bool";
    case "integer":
    case "number":
      return type.cpp;
    case "optional":
      return `std::optional<${spelled(type.of)}>`;
    case "vector":
      return `std::vector<${spelled(type.of)}>`;
    case "array":
      return `std::array<${spelled(type.of)}, ${type.length}>`;
    case "map":
      return `base::flat_map<std::string, ${spelled(type.of)}>`;
    case "named":
      return type.name;
    case "any":
      return "base::Value";
    case "object":
      return "base::DictValue";
  }
};

/** A member's default when the schema gives none: zero for a number. */
const zeroOf = (type: CppType): string => {
  if (type.kind === "bool") {
    return " = false";
  } else if (type.kind === "integer" || type.kind === "number") {
    return " = 0";
  } else if (
    type.kind === "array" &&
    (type.of.kind === "integer" || type.of.kind === "number")
  ) {
    return " = {}";
  } else {
    return "";
  }
};

/** A member's initializer: the schema's default, else zero unless optional. */
const initializerOfField = (field: Field): string => {
  if (field.initializer !== undefined) {
    return ` = ${field.initializer}`;
  } else if (field.presence === "optional" || field.presence === "unsettable") {
    return "";
  } else {
    return zeroOf(field.type);
  }
};

/** A `std::variant` of `alternatives`, one a line when they do not fit one. */
const variantOf = (alternatives: readonly string[]): string => {
  const oneLine = `std::variant<${alternatives.join(", ")}>`;
  return oneLine.length <= 60
    ? oneLine
    : `std::variant<\n${alternatives.map((alternative) => `    ${alternative}`).join(",\n")}>`;
};

/** A struct's `==`, member by member, on one line when it fits in 80. */
const equalityOf = (name: string): string => {
  const oneLine = `  friend bool operator==(const ${name}&, const ${name}&) = default;`;
  return oneLine.length <= 80
    ? oneLine
    : `  friend bool operator==(const ${name}&,\n                         const ${name}&) = default;`;
};

const declarationOf = (declaration: Declaration): string => {
  const doc = commentOf(declaration.doc, "");
  switch (declaration.kind) {
    case "enum":
      return `${doc}enum class ${declaration.name} {\n${declaration.values
        .map((value) => `  ${enumeratorOf(value)},\n`)
        .join("")}};`;
    case "struct": {
      const base =
        declaration.base === undefined ? "" : ` : ${declaration.base}`;
      const fields = declaration.fields
        .map((field) => {
          return `${commentOf(field.doc, "  ")}  ${spelled(field.type)} ${field.member}${initializerOfField(field)};\n`;
        })
        .join("");
      return `${doc}struct ${declaration.name}${base} {\n${fields}\n${equalityOf(declaration.name)}\n};`;
    }
    case "untagged":
      return `${doc}using ${declaration.name} = ${variantOf(declaration.alternatives.map((alternative) => spelled(alternative.type)))};`;
    case "union":
      return `${doc}// Which one its \`${declaration.tag}\` names.\nusing ${declaration.name} = ${variantOf(declaration.alternatives.map((alternative) => alternative.struct))};`;
  }
};

const readerDeclarationOf = (
  declaration: Declaration,
  valued: ReadonlySet<string>,
): string => {
  const read = `bool Read(const base::Value& value, ${declaration.name}& out, Path& at);`;
  const fields = `bool ReadFields(const base::DictValue& dict, ${declaration.name}& out, Path& at);`;
  // An enum is read from a name, and from a value only where one is.
  const own =
    declaration.kind === "enum"
      ? `bool Named(std::string_view name, ${declaration.name}& out);`
      : fields;
  if (declaration.kind === "untagged") {
    return read;
  } else if (valued.has(declaration.name)) {
    return `${own}\n${read}`;
  } else {
    return own;
  }
};

/** The C++ string literal of `text`. */
const literal = (text: string): string => JSON.stringify(text);

/** base::Value's test for each kind of JSON value. */
const IS: Readonly<Record<JsonKind, string>> = {
  bool: "is_bool",
  dict: "is_dict",
  list: "is_list",
  number: "is_double() || value.is_int",
  string: "is_string",
};

/** Reads an enum from a value, which must name one of its values. */
const enumReaderOf = (name: string): string =>
  `bool Read(const base::Value& value, ${name}& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is \`", *name, "\`, which names no ${name}"}));
}`;

/** Reads an object's fields once `value` is found to be one. */
const objectReaderOf = (name: string): string =>
  `bool Read(const base::Value& value, ${name}& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}`;

/** The helper that reads a field of each presence. */
const READERS: Readonly<
  Record<Exclude<Field["presence"], "flattened">, string>
> = {
  defaulted: "Defaulted",
  named: "DefaultedName",
  optional: "Optional",
  required: "Required",
  unsettable: "Unsettable",
};

const readerOf = (
  declaration: Declaration,
  valued: ReadonlySet<string>,
): string => {
  const objectReader = valued.has(declaration.name)
    ? `${objectReaderOf(declaration.name)}\n\n`
    : "";
  switch (declaration.kind) {
    case "enum":
      return `bool Named(std::string_view name, ${declaration.name}& out) {
${declaration.values
  .map(
    (value) => `  if (name == ${literal(value)}) {
    out = ${declaration.name}::${enumeratorOf(value)};
    return true;
  }
`,
  )
  .join("")}  return false;
}${valued.has(declaration.name) ? `\n\n${enumReaderOf(declaration.name)}` : ""}`;
    case "struct": {
      const fields = declaration.fields.map((field) =>
        field.presence === "flattened"
          ? `ReadFields(dict, out.${field.member}, at)`
          : `${READERS[field.presence]}(dict, ${literal(field.key)}, out.${field.member}, at)`,
      );
      const reads = [
        ...(declaration.base === undefined
          ? []
          : [`ReadFields(dict, static_cast<${declaration.base}&>(out), at)`]),
        ...fields,
      ];
      const body =
        reads.length === 0
          ? "  (void)dict;\n  (void)out;\n  (void)at;\n  return true;\n"
          : `  return ${reads.join(" &&\n         ")};\n`;
      return `${objectReader}bool ReadFields(const base::DictValue& dict, ${declaration.name}& out, Path& at) {
${body}}`;
    }
    case "untagged":
      return `bool Read(const base::Value& value, ${declaration.name}& out, Path& at) {
${declaration.alternatives
  .map(
    (alternative, index) => `  if (value.${IS[alternative.json]}()) {
    return Read(value, out.emplace<${index}>(), at);
  }
`,
  )
  .join(
    "",
  )}  return at.Fail("is none of the values a ${declaration.name} may be");
}`;
    case "union":
      return `${objectReader}bool ReadFields(const base::DictValue& dict, ${declaration.name}& out, Path& at) {
  const std::string* tag = dict.FindString(${literal(declaration.tag)});
  if (!tag) {
    return at.Fail("has no string \`${declaration.tag}\`");
  }
${declaration.alternatives
  .map(
    (alternative) => `  if (*tag == ${literal(alternative.value)}) {
    return ReadFields(dict, out.emplace<${alternative.struct}>(), at);
  }
`,
  )
  .join("")}  return at.Fail(base::StrCat(
      {"has a \`${declaration.tag}\` of \`", *tag, "\`, which this engine does not read"}));
}`;
  }
};

type EnumDeclaration = Extract<Declaration, { readonly kind: "enum" }>;

const enumsOf = (
  declarations: readonly Declaration[],
): readonly EnumDeclaration[] =>
  declarations.filter(
    (declaration): declaration is EnumDeclaration =>
      declaration.kind === "enum",
  );

/** `NameOf`, which hands a value on by its wire name. */
const nameOfDefinition = (declaration: EnumDeclaration): string =>
  `std::string_view NameOf(${declaration.name} value) {
  switch (value) {
${declaration.values
  .map(
    (value) => `    case ${declaration.name}::${enumeratorOf(value)}:
      return ${literal(value)};
`,
  )
  .join("")}  }
  NOTREACHED();
}`;

/** The C++ include guard of the header at `path`. */
/** The structs a list holds before they are complete, declared ahead. */
const aheadOf = (names: Iterable<string>): string =>
  [...names].map((name) => `struct ${name};\n\n`).join("");

const guardOf = (path: string): string =>
  `${path.replace(/[^A-Za-z0-9]/g, "_").toUpperCase()}_`;

const PRELUDE = `// Where in the line a reader is, so a failure says which value it was.
class Path {
 public:
  // Records why the value here is not what the schema says. Returns false,
  // for the reader to return.
  bool Fail(std::string_view why) {
    error_ = keys_.empty() ? std::string(why)
                           : base::StrCat({"\`", Where(), "\` ", why});
    return false;
  }

  const std::string& error() const { return error_; }

  // One step down, for as long as it lives.
  class Into {
   public:
    Into(Path& path, std::string step) : path_(path) {
      path_->keys_.push_back(std::move(step));
    }
    ~Into() { path_->keys_.pop_back(); }
    Into(const Into&) = delete;
    Into& operator=(const Into&) = delete;

   private:
    const raw_ref<Path> path_;
  };

 private:
  std::string Where() const {
    std::string where;
    for (const std::string& key : keys_) {
      if (!where.empty() && key.front() != '[') {
        where += '.';
      }
      where += key;
    }
    return where;
  }

  std::vector<std::string> keys_;
  std::string error_;
};

template <typename T>
bool Read(const base::Value& value, std::optional<T>& out, Path& at);
template <typename T>
bool Read(const base::Value& value, std::vector<T>& out, Path& at);
template <typename T, size_t N>
bool Read(const base::Value& value, std::array<T, N>& out, Path& at);
template <typename T>
bool Read(const base::Value& value,
          base::flat_map<std::string, T>& out,
          Path& at);
template <typename T>
  requires(std::is_integral_v<T> && !std::is_same_v<T, bool>)
bool Read(const base::Value& value, T& out, Path& at);
template <typename T>
  requires std::is_floating_point_v<T>
bool Read(const base::Value& value, T& out, Path& at);
template <typename T>
  requires std::is_same_v<T, base::Value>
bool Read(const base::Value& value, T& out, Path& at);
template <typename T>
  requires std::is_same_v<T, base::DictValue>
bool Read(const base::Value& value, T& out, Path& at);

bool Read(const base::Value& value, std::string& out, Path& at) {
  if (const std::string* text = value.GetIfString()) {
    out = *text;
    return true;
  }
  return at.Fail("is not a string");
}

bool Read(const base::Value& value, bool& out, Path& at) {
  if (const std::optional<bool> flag = value.GetIfBool()) {
    out = *flag;
    return true;
  }
  return at.Fail("is not true or false");
}
`;

const TEMPLATES = `template <typename T>
  requires(std::is_integral_v<T> && !std::is_same_v<T, bool>)
bool Read(const base::Value& value, T& out, Path& at) {
  // base::Value holds a whole number that fits an int as one, and any other
  // as a double: a u32 over INT32_MAX arrives as a double.
  const std::optional<double> number = value.GetIfDouble();
  if (!number) {
    return at.Fail("is not a number");
  }
  // Every T's range is [min, 2^digits), and both ends are exact doubles.
  const double above = std::ldexp(1.0, std::numeric_limits<T>::digits);
  const double below = std::is_signed_v<T> ? -above : 0.0;
  if (*number != std::trunc(*number) || *number < below || *number >= above) {
    return at.Fail("is not a whole number in its type's range");
  }
  out = static_cast<T>(*number);
  return true;
}

template <typename T>
  requires std::is_floating_point_v<T>
bool Read(const base::Value& value, T& out, Path& at) {
  if (const std::optional<double> number = value.GetIfDouble()) {
    out = static_cast<T>(*number);
    return true;
  }
  return at.Fail("is not a number");
}

// Any value, handed on as it is.
template <typename T>
  requires std::is_same_v<T, base::Value>
bool Read(const base::Value& value, T& out, Path& at) {
  (void)at;
  out = value.Clone();
  return true;
}

// Any object, handed on as it is.
template <typename T>
  requires std::is_same_v<T, base::DictValue>
bool Read(const base::Value& value, T& out, Path& at) {
  if (const base::DictValue* dict = value.GetIfDict()) {
    out = dict->Clone();
    return true;
  }
  return at.Fail("is not an object");
}

template <typename T>
bool Read(const base::Value& value, std::optional<T>& out, Path& at) {
  if (value.is_none()) {
    out.reset();
    return true;
  }
  return Read(value, out.emplace(), at);
}

template <typename T>
bool Read(const base::Value& value, std::vector<T>& out, Path& at) {
  const base::ListValue* list = value.GetIfList();
  if (!list) {
    return at.Fail("is not a list");
  }
  out.clear();
  out.reserve(list->size());
  for (size_t index = 0; index < list->size(); ++index) {
    Path::Into into(at, base::StrCat({"[", base::NumberToString(index), "]"}));
    if (!Read((*list)[index], out.emplace_back(), at)) {
      return false;
    }
  }
  return true;
}

template <typename T, size_t N>
bool Read(const base::Value& value, std::array<T, N>& out, Path& at) {
  const base::ListValue* list = value.GetIfList();
  if (!list || list->size() != N) {
    return at.Fail(
        base::StrCat({"is not a list of ", base::NumberToString(N)}));
  }
  for (size_t index = 0; index < N; ++index) {
    Path::Into into(at, base::StrCat({"[", base::NumberToString(index), "]"}));
    if (!Read((*list)[index], out[index], at)) {
      return false;
    }
  }
  return true;
}

template <typename T>
bool Read(const base::Value& value,
          base::flat_map<std::string, T>& out,
          Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  out.clear();
  for (const auto [key, entry] : *dict) {
    Path::Into into(at, base::StrCat({"[", key, "]"}));
    if (!Read(entry, out[key], at)) {
      return false;
    }
  }
  return true;
}

// A key the line must have.
template <typename T>
bool Required(const base::DictValue& dict,
              std::string_view key,
              T& out,
              Path& at) {
  const base::Value* value = dict.Find(key);
  if (!value) {
    return at.Fail(base::StrCat({"has no \`", key, "\`"}));
  }
  Path::Into into(at, std::string(key));
  return Read(*value, out, at);
}

// A key that may be absent or null, as an \`Option\` is.
template <typename T>
bool Optional(const base::DictValue& dict,
              std::string_view key,
              std::optional<T>& out,
              Path& at) {
  const base::Value* value = dict.Find(key);
  if (!value) {
    out.reset();
    return true;
  }
  Path::Into into(at, std::string(key));
  return Read(*value, out, at);
}

// An enum that may be absent or name a value this engine does not know,
// which keeps the member's default: a newer compositor may write one.
template <typename T>
bool DefaultedName(const base::DictValue& dict,
                   std::string_view key,
                   T& out,
                   Path& at) {
  const base::Value* value = dict.Find(key);
  if (!value) {
    return true;
  }
  Path::Into into(at, std::string(key));
  const std::string* name = value->GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  Named(*name, out);
  return true;
}

// A key whose \`null\` unsets it, apart from its absence, which leaves it.
template <typename T>
bool Unsettable(const base::DictValue& dict,
                std::string_view key,
                std::optional<std::optional<T>>& out,
                Path& at) {
  const base::Value* value = dict.Find(key);
  if (!value) {
    out.reset();
    return true;
  }
  if (value->is_none()) {
    out.emplace();
    return true;
  }
  Path::Into into(at, std::string(key));
  return Read(*value, out.emplace().emplace(), at);
}

// A key that may be absent, which keeps the member's default.
template <typename T>
bool Defaulted(const base::DictValue& dict,
               std::string_view key,
               T& out,
               Path& at) {
  const base::Value* value = dict.Find(key);
  if (!value) {
    return true;
  }
  Path::Into into(at, std::string(key));
  return Read(*value, out, at);
}
`;

/**
 * The reader of `options.union`'s lines `options.reads` names, and of every
 * type they hold.
 */
export const readerOfLines = (
  root: RootSchema,
  options: ReaderOptions,
): Reader => {
  const model = new Model(root);
  const roots = model.lines(options.union, options.reads, options.name);
  const { declarations, valued } = model;
  const lines = declarations.at(-1);
  if (lines?.kind !== "union") {
    throw new Error(`${options.union}'s lines are not a union`);
  }
  const { tag } = lines;
  const guard = guardOf(options.path);
  const namespace = options.namespace ?? "domicile::wire";
  const header = `${headerComment(options.header)}

#ifndef ${guard}
#define ${guard}

#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

#include "base/containers/flat_map.h"
#include "base/types/expected.h"
#include "base/values.h"

namespace ${namespace} {

${aheadOf(model.ahead)}${declarations.map(declarationOf).join("\n\n")}

// Each enum's value by its name on the wire.
${enumsOf(declarations)
  .map((declaration) => `std::string_view NameOf(${declaration.name} value);`)
  .join("\n")}

// \`line\` as the ${options.name} its \`type\` names, or where and why it is not
// one. A \`type\` this engine does not read is an error too: ask
// Reads${options.name} first.
base::expected<${options.name}, std::string> Read${options.name}(
    const base::DictValue& line);

// Whether \`type\` is a line Read${options.name} reads.
bool Reads${options.name}(std::string_view type);

// The \`${tag}\` each line Read${options.name} reads has, by its struct.
template <typename Line>
inline constexpr std::string_view k${pascal(tag)}Of = std::string_view();
${roots
  .map(
    (struct, index) =>
      `template <>\ninline constexpr std::string_view k${pascal(tag)}Of<${struct}> =\n    ${literal(options.reads[index] ?? "")};`,
  )
  .join("\n")}

}  // namespace ${namespace}

#endif  // ${guard}
`;
  const source = `${headerComment(options.header)}

#include "${options.path}"

#include <cmath>
#include <limits>
#include <type_traits>
#include <utility>

#include "base/memory/raw_ref.h"
#include "base/notreached.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"

namespace ${namespace} {

namespace {

${PRELUDE}
${declarations.map((declaration) => readerDeclarationOf(declaration, valued)).join("\n")}

${TEMPLATES}
${declarations.map((declaration) => readerOf(declaration, valued)).join("\n\n")}

}  // namespace

base::expected<${options.name}, std::string> Read${options.name}(
    const base::DictValue& line) {
  ${options.name} read;
  Path at;
  if (!ReadFields(line, read, at)) {
    return base::unexpected(at.error());
  }
  return read;
}

${enumsOf(declarations).map(nameOfDefinition).join("\n\n")}

bool Reads${options.name}(std::string_view type) {
  return ${options.reads.map((type) => `type == ${literal(type)}`).join(" ||\n         ")};
}

}  // namespace ${namespace}
`;
  return {
    declared: new Set(declarations.map((declaration) => declaration.name)),
    header,
    roots,
    source,
  };
};

/** Where the writer's files are, and what it writes. */
export type WriterOptions = {
  /** The lines written, from each union they are of. */
  readonly lines: readonly WrittenLines[];
  /** The header, from the engine's `src/`. */
  readonly path: string;
  readonly header: readonly string[];
  /** The C++ namespace, `domicile::wire` unless another wire's. */
  readonly namespace?: string;
  /** A reader whose header declares types the lines hold too, to reuse. */
  readonly beside?: { readonly path: string; readonly reader: Reader };
};

/** Some of a union's lines, which the engine writes. */
export type WrittenLines = {
  /** The definition of the union of lines, such as `ChromeMessage`. */
  readonly union: string;
  /** The `type`s of the lines the engine writes. Others are not generated. */
  readonly writes: readonly string[];
  /** The prefix of each line's struct, such as `ChromeLine`. */
  readonly name: string;
};

/** What [`writerOfLines`] writes. */
export type Writer = {
  readonly header: string;
  readonly source: string;
};

/** Writes each kind of value; the declared types' overloads come after. */
const WRITER_TEMPLATES = `template <typename T>
  requires std::is_same_v<T, std::string>
base::Value ValueOf(const T& value) {
  if (base::IsStringUTF8AllowingNoncharacters(value)) {
    return base::Value(value);
  }
  // A server's cookies, headers and certificates may hold bytes that are not
  // UTF-8, which base::Value refuses. They become the characters with their
  // codes, as fetch's Headers shows them.
  const auto bytes = base::as_byte_span(value);
  return base::Value(
      base::UTF16ToUTF8(std::u16string(bytes.begin(), bytes.end())));
}

template <typename T>
  requires std::is_same_v<T, bool>
base::Value ValueOf(T value) {
  return base::Value(value);
}

// base::Value holds a whole number that fits an int as one. A 64-bit one past
// that goes as a double, exact to 2^53, which the compositor reads with
// \`whole_number\`. A 32-bit one past it cannot go at all: serde refuses a
// double for a \`u32\`.
template <typename T>
  requires(std::is_integral_v<T> && !std::is_same_v<T, bool>)
base::Value ValueOf(T value) {
  if (base::IsValueInRangeForNumericType<int>(value)) {
    return base::Value(static_cast<int>(value));
  }
  CHECK_EQ(sizeof(T), 8u) << "domicile: " << value
                          << " is past what base::Value holds as a whole "
                             "number, and the compositor reads no double here";
  CHECK_LE(std::fabs(static_cast<double>(value)), std::ldexp(1.0, 53))
      << "domicile: " << value << " is past what a double holds exactly";
  return base::Value(static_cast<double>(value));
}

template <typename T>
  requires std::is_floating_point_v<T>
base::Value ValueOf(T value) {
  return base::Value(static_cast<double>(value));
}

template <typename T>
  requires std::is_enum_v<T>
base::Value ValueOf(T value) {
  return base::Value(NameOf(value));
}

template <typename T>
  requires std::is_same_v<T, base::Value>
base::Value ValueOf(const T& value) {
  return value.Clone();
}

template <typename T>
  requires std::is_same_v<T, base::DictValue>
base::Value ValueOf(const T& value) {
  return base::Value(value.Clone());
}

template <typename T>
base::Value ValueOf(const std::optional<T>& value);
template <typename T>
base::Value ValueOf(const std::vector<T>& value);
template <typename T, size_t N>
base::Value ValueOf(const std::array<T, N>& value);
template <typename T>
base::Value ValueOf(const base::flat_map<std::string, T>& value);
`;

const WRITER_CONTAINERS = `template <typename T>
base::Value ValueOf(const std::optional<T>& value) {
  return value ? ValueOf(*value) : base::Value();
}

template <typename T>
base::Value ValueOf(const std::vector<T>& value) {
  base::ListValue list;
  for (const T& item : value) {
    list.Append(ValueOf(item));
  }
  return base::Value(std::move(list));
}

template <typename T, size_t N>
base::Value ValueOf(const std::array<T, N>& value) {
  base::ListValue list;
  for (const T& item : value) {
    list.Append(ValueOf(item));
  }
  return base::Value(std::move(list));
}

template <typename T>
base::Value ValueOf(const base::flat_map<std::string, T>& value) {
  base::DictValue dict;
  for (const auto& [key, entry] : value) {
    dict.Set(key, ValueOf(entry));
  }
  return base::Value(std::move(dict));
}
`;

/** The writer's own overloads for `declaration`, declared before any use. */
const writerDeclarationOf = (
  declaration: Declaration,
  used: ReadonlySet<string>,
): string => {
  const value = `base::Value ValueOf(const ${declaration.name}& value);`;
  const fields = `base::DictValue FieldsOf(const ${declaration.name}& value);`;
  switch (declaration.kind) {
    case "enum":
      return "";
    case "untagged":
      return value;
    case "struct":
    case "union":
      return used.has(declaration.name) ? `${fields}\n${value}` : fields;
  }
};

/** A struct's or union's value, once its fields are. */
const valueOfFields = (name: string): string =>
  `base::Value ValueOf(const ${name}& value) {
  return base::Value(FieldsOf(value));
}`;

const writerOf = (
  declaration: Declaration,
  used: ReadonlySet<string>,
): string => {
  const value = used.has(declaration.name)
    ? `\n\n${valueOfFields(declaration.name)}`
    : "";
  switch (declaration.kind) {
    case "enum":
      return "";
    case "struct": {
      const start =
        declaration.base === undefined
          ? "  base::DictValue dict;\n"
          : `  base::DictValue dict =\n      FieldsOf(static_cast<const ${declaration.base}&>(value));\n`;
      const sets = declaration.fields
        .map((field) => {
          if (field.presence === "optional") {
            return `  if (value.${field.member}) {
    dict.Set(${literal(field.key)}, ValueOf(*value.${field.member}));
  }
`;
          } else if (field.presence === "flattened") {
            return `  dict.Merge(FieldsOf(value.${field.member}));\n`;
          } else if (field.presence === "unsettable") {
            return `  if (value.${field.member}) {
    dict.Set(${literal(field.key)}, *value.${field.member}
                                       ? ValueOf(**value.${field.member})
                                       : base::Value());
  }
`;
          } else {
            return `  dict.Set(${literal(field.key)}, ValueOf(value.${field.member}));\n`;
          }
        })
        .join("");
      const unused =
        declaration.fields.length === 0 && declaration.base === undefined
          ? "  (void)value;\n"
          : "";
      return `base::DictValue FieldsOf(const ${declaration.name}& value) {
${unused}${start}${sets}  return dict;
}${value}`;
    }
    case "untagged":
      return `base::Value ValueOf(const ${declaration.name}& value) {
  return std::visit([](const auto& held) { return ValueOf(held); }, value);
}`;
    case "union":
      return `base::DictValue FieldsOf(const ${declaration.name}& value) {
  return std::visit(
      [](const auto& held) {
        base::DictValue dict = FieldsOf(held);
        dict.Set(${literal(declaration.tag)}, TagOf(held));
        return dict;
      },
      value);
}${value}`;
  }
};

/** Each tagged alternative's tag, which its union's FieldsOf sets. */
const tagsOf = (declarations: readonly Declaration[]): readonly string[] =>
  declarations.flatMap((declaration) =>
    declaration.kind === "union"
      ? declaration.alternatives.map(
          (alternative) =>
            `std::string_view TagOf(const ${alternative.struct}&) {
  return ${literal(alternative.value)};
}`,
        )
      : [],
  );

/**
 * The writer of the lines `options.lines` names: a struct for each, and for each type they hold that `options.beside`'s header does not
 * already declare, and a `WriteLine` from each to the `base::DictValue` the
 * compositor reads, `type` and all.
 */
export const writerOfLines = (
  root: RootSchema,
  options: WriterOptions,
): Writer => {
  const model = new Model(root);
  const roots = options.lines.flatMap(({ union, writes, name }) => {
    const structs = model.lines(union, writes, name);
    const lines = model.declarations.at(-1);
    if (lines?.kind !== "union") {
      throw new Error(`${union}'s lines are not a union`);
    }
    return structs.map((struct, index) => ({
      struct,
      tag: lines.tag,
      value: writes[index] ?? "",
    }));
  });
  // The lines' own unions are not written: each line is, by WriteLine.
  const unions = new Set(options.lines.map((lines) => lines.name));
  const declarations = model.declarations.filter(
    (declaration) =>
      !(declaration.kind === "union" && unions.has(declaration.name)),
  );
  const { used } = model;
  const shared = options.beside?.reader.declared ?? new Set<string>();
  const own = declarations.filter(
    (declaration) => !shared.has(declaration.name),
  );
  const guard = guardOf(options.path);
  const namespace = options.namespace ?? "domicile::wire";
  // Included only when it declares a type the lines hold.
  const beside =
    options.beside === undefined || own.length === declarations.length
      ? ""
      : `#include "${options.beside.path}"\n`;
  const ownEnums = enumsOf(own);
  const header = `${headerComment(options.header)}

#ifndef ${guard}
#define ${guard}

#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

#include "base/containers/flat_map.h"
#include "base/values.h"
${beside}
namespace ${namespace} {

${aheadOf([...model.ahead].filter((name) => own.some((declaration) => declaration.name === name)))}${own.map(declarationOf).join("\n\n")}
${
  ownEnums.length === 0
    ? ""
    : `
// Each enum's value by its name on the wire.
${ownEnums
  .map((declaration) => `std::string_view NameOf(${declaration.name} value);`)
  .join("\n")}
`
}
// Each line as its reader reads it, tag and all.
${roots.map(({ struct }) => `base::DictValue WriteLine(const ${struct}& line);`).join("\n")}

}  // namespace ${namespace}

#endif  // ${guard}
`;
  const source = `${headerComment(options.header)}

#include "${options.path}"

#include <cmath>
#include <type_traits>
#include <utility>

#include "base/check_op.h"
#include "base/containers/span.h"
#include "base/notreached.h"
#include "base/numerics/safe_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"

namespace ${namespace} {

namespace {

${WRITER_TEMPLATES}
${declarations
  .map((declaration) => writerDeclarationOf(declaration, used))
  .filter((text) => text !== "")
  .join("\n")}

${WRITER_CONTAINERS}
${[
  ...tagsOf(declarations),
  ...declarations.map((declaration) => writerOf(declaration, used)),
]
  .filter((text) => text !== "")
  .join("\n\n")}

}  // namespace

${roots
  .map(
    ({
      struct,
      tag,
      value,
    }) => `base::DictValue WriteLine(const ${struct}& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set(${literal(tag)}, ${literal(value)});
  return dict;
}`,
  )
  .join("\n\n")}
${ownEnums.length === 0 ? "" : `\n${ownEnums.map(nameOfDefinition).join("\n\n")}\n`}
}  // namespace ${namespace}
`;
  return { header, source };
};

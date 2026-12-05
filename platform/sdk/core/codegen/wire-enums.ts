// The engine's copies of the wire's closed sets of names, from the protocol's
// JSON Schema: the X-macro lists its codecs expand, the mojom enums that carry
// a name between its processes, and the WebIDL enums a page is handed.
//
// The mojom numbers its enumerators by position, so each list keeps the
// schema's order, which is the Rust enum's. That holds only while schemars
// writes the variants in it: it lists every undocumented variant first, as one
// `enum`, so an enum that documents some variants and not others is refused.

import type { JsonSchema, RootSchema } from "./json-schema";
import { definitionOf, headerComment, stringsOf } from "./json-schema-writer";

/** One of the protocol's enums, as the engine names it. */
export type WireEnum = {
  /** Its name in the schema's `$defs`: the Rust enum's. */
  readonly definition: string;
  /** The X-macro listing it, in `wire_enums.h`. */
  readonly macro: string;
  /** What each list means, for the comment over it. */
  readonly about: string;
};

/** The names `definition` takes, in the Rust enum's order. */
export const namesOf = (
  { $defs }: RootSchema,
  definition: string,
): readonly string[] => {
  const schema = definitionOf($defs, definition);
  const names = stringsOf(schema);
  if (names === undefined) {
    throw new Error(`${definition} is not an enum of names`);
  } else if (isReordered(schema)) {
    throw new Error(
      `document every variant of ${definition} or none: schemars lists the undocumented ones first, so the schema's order is not the Rust enum's`,
    );
  } else {
    return names;
  }
};

/** Whether schemars moved some of `schema`'s variants ahead of the rest. */
const isReordered = (schema: JsonSchema): boolean =>
  (schema.oneOf ?? schema.anyOf ?? []).some(
    (variant) => variant.enum !== undefined,
  );

/** The C++ and mojom enumerator for a wire name: `rotate-90` is `kRotate90`. */
export const enumerator = (name: string): string =>
  `k${name
    .split("-")
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join("")}`;

const COPYRIGHT = [
  "Copyright 2026 Connor Prussin",
  "SPDX-License-Identifier: MIT",
];

/** A generated engine file's leading comment's lines. */
export const withCopyright = (header: readonly string[]): readonly string[] =>
  withoutTrailingBlanks([...COPYRIGHT, "", ...header]);

/** A generated engine file's leading comment. */
const leading = (header: readonly string[]): string =>
  headerComment(withCopyright(header));

const withoutTrailingBlanks = (lines: readonly string[]): readonly string[] =>
  lines.at(-1) === "" ? withoutTrailingBlanks(lines.slice(0, -1)) : lines;

/**
 * A `#define`, its lines' backslashes lined up past the longest, as
 * clang-format leaves them.
 */
const define = (head: string, lines: readonly string[]): string => {
  const all = [head, ...lines];
  const width = Math.max(...all.map((line) => line.length));
  return all
    .map((line, index) =>
      index === all.length - 1 ? line : `${line.padEnd(width)} \\`,
    )
    .join("\n");
};

/** `components/domicile/common/wire_enums.h`: each enum's X-macro list. */
export const cppLists = (
  root: RootSchema,
  enums: readonly WireEnum[],
  header: readonly string[],
): string => {
  const guard = "COMPONENTS_DOMICILE_COMMON_WIRE_ENUMS_H_";
  const lists = enums.map(
    (wire) =>
      `${headerComment([`${wire.about}. \`domicile_protocol::${wire.definition}\`'s`, "variants in its order, each as its `mojom` enumerator and wire name."])}\n${define(
        `#define ${wire.macro}(X)`,
        namesOf(root, wire.definition).map(
          (name) => `  X(${enumerator(name)}, "${name}")`,
        ),
      )}`,
  );
  return [
    leading(header),
    `#ifndef ${guard}\n#define ${guard}`,
    ...lists,
    `#endif  // ${guard}`,
  ]
    .join("\n\n")
    .concat("\n");
};

/** `components/domicile/mojom/wire_enums.mojom`: each enum, numbered in order. */
export const mojomEnums = (
  root: RootSchema,
  enums: readonly WireEnum[],
  header: readonly string[],
): string =>
  [
    leading(header),
    "module domicile.mojom;",
    ...enums.map(
      (wire) =>
        `${headerComment([`${wire.about}. \`domicile_protocol::${wire.definition}\`'s`, "variants in its order."])}\nenum ${wire.definition} {\n${namesOf(
          root,
          wire.definition,
        )
          .map((name) => `  ${enumerator(name)},\n`)
          .join("")}};`,
    ),
  ]
    .join("\n\n")
    .concat("\n");

/**
 * A WebIDL file of one enum, which the bindings check each value against.
 * `about` sits on the enum, where the SDK's `domicile-host.ts` reads its doc.
 */
export const idlEnum = (
  root: RootSchema,
  wire: WireEnum,
  name: string,
  about: readonly string[],
  header: readonly string[],
): string =>
  [
    leading(header),
    `${headerComment(about)}\nenum ${name} {\n${namesOf(root, wire.definition)
      .map((value) => `  "${value}",\n`)
      .join("")}};`,
  ]
    .join("\n\n")
    .concat("\n");

// The engine's copies of the `<webview>` element's closed sets of names, from
// the SDK's lists in `src/webview-element.ts`: the mojom enums that carry each
// name from the browser to the element, and the codecs between an enumerator
// and the name a shell reads or passes.
//
// The SDK's list is the one hand-kept copy. The mojom numbers its enumerators
// by position, so each enum keeps the list's order.

import { headerComment } from "./json-schema-writer";
import { commentOf } from "./wire-cpp";
import { enumerator, withCopyright } from "./wire-enums";

/** One of the element's lists, as the engine names it. */
export type WebViewNames = {
  /** The SDK's list, such as `WEBVIEW_SECURITY_LEVELS`. */
  readonly list: string;
  /** Its names, in order. */
  readonly names: readonly string[];
  /** What some of the names mean, for a comment over each in the mojom. */
  readonly docs?: Readonly<Record<string, string>>;
  /** The `mojom` enum, such as `WebViewSecurity`. */
  readonly mojom: string;
  /** What the enum is, for the comment over it in the mojom: paragraphs. */
  readonly about: string;
  /**
   * An enumerator ahead of the names that has none, which the element reads
   * as `""`: `kRunning` while a page still has its renderer.
   */
  readonly unnamed?: string;
};

/** The enumerators of `names`, the unnamed one first. */
const enumeratorsOf = ({ names, unnamed }: WebViewNames): readonly string[] => [
  ...(unnamed === undefined ? [] : [unnamed]),
  ...names.map(enumerator),
];

/** Where each enum's names come from, for the comments over its copies. */
const fromTheSdk = ({ list }: WebViewNames): string =>
  `\`${list}\` in the SDK's \`src/webview-element.ts\``;

/**
 * Refuses a list two of whose names would be one enumerator, or whose docs
 * name a name it does not have.
 */
const checked = (lists: readonly WebViewNames[]): readonly WebViewNames[] => {
  for (const names of lists) {
    const enumerators = enumeratorsOf(names);
    if (new Set(enumerators).size !== enumerators.length) {
      throw new Error(`two of ${names.list}'s names are one enumerator`);
    }
    const stray = Object.keys(names.docs ?? {}).filter(
      (name) => !names.names.includes(name),
    );
    if (stray.length > 0) {
      throw new Error(`${names.list} has no ${stray.join(", ")} to document`);
    }
  }
  return lists;
};

/** An enum's body in the mojom: each enumerator, under its doc if it has one. */
const mojomBody = (names: WebViewNames): string =>
  [
    ...(names.unnamed === undefined ? [] : [`  ${names.unnamed},\n`]),
    ...names.names.map(
      (name) =>
        `${commentOf(names.docs?.[name], "  ")}  ${enumerator(name)},\n`,
    ),
  ].join("");

/** `components/domicile/mojom/web_view_names.mojom`: each enum, in order. */
export const mojomNames = (
  lists: readonly WebViewNames[],
  header: readonly string[],
): string =>
  [
    headerComment(withCopyright(header)),
    "module domicile.mojom;",
    ...checked(lists).map(
      (names) =>
        `${commentOf(`${names.about}\n\nThe names, in order: ${fromTheSdk(names)}.`, "")}enum ${names.mojom} {\n${mojomBody(names)}};`,
    ),
  ]
    .join("\n\n")
    .concat("\n");

/** The two codecs of one enum: enumerator to name, and name to enumerator. */
const codecs = (names: WebViewNames): string => {
  const cases = [
    ...(names.unnamed === undefined
      ? []
      : [`    case Enum::${names.unnamed}:\n      return "";`]),
    ...names.names.map(
      (name) => `    case Enum::${enumerator(name)}:\n      return "${name}";`,
    ),
  ];
  const ifs = names.names.map(
    (name) =>
      `  if (name == "${name}") {\n    return Enum::${enumerator(name)};\n  }`,
  );
  return [
    `${commentOf(`The name of a \`mojom::${names.mojom}\`, as ${fromTheSdk(names)} has it${names.unnamed === undefined ? "" : `, or "" for \`${names.unnamed}\``}.`, "")}template <typename Enum>\nconst char* ${names.mojom}Name(Enum value) {\n  switch (value) {\n${cases.join("\n")}\n  }\n  NOTREACHED();\n}`,
    `\n${commentOf(`The \`mojom::${names.mojom}\` named \`name\`, or \`std::nullopt\` for a name not in ${fromTheSdk(names)}.`, "")}template <typename Enum>\nstd::optional<Enum> ${names.mojom}Named(std::string_view name) {\n${ifs.join("\n")}\n  return std::nullopt;\n}`,
  ].join("\n");
};

/** `components/domicile/common/web_view_names.h`: each enum's codecs. */
export const cppNames = (
  lists: readonly WebViewNames[],
  header: readonly string[],
): string => {
  const guard = "COMPONENTS_DOMICILE_COMMON_WEB_VIEW_NAMES_H_";
  return [
    headerComment(withCopyright(header)),
    `#ifndef ${guard}\n#define ${guard}`,
    "#include <optional>\n#include <string_view>",
    '#include "base/notreached.h"',
    "namespace domicile {",
    ...checked(lists).map(codecs),
    "}  // namespace domicile",
    `#endif  // ${guard}`,
  ]
    .join("\n\n")
    .concat("\n");
};

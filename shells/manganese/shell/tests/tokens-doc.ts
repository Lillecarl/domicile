// `docs/TOKENS.md`: every token manganese's `theme` option can override,
// with its value in each condition, read from Panda's codegen output. Run
// this file to write it; `tokens-doc.test.ts` fails when it is stale.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { token } from "../styled-system/tokens";
import type { Token } from "../styled-system/types/tokens";

/** Where the doc is, from this package's root. */
export const TOKENS_DOC = "docs/TOKENS.md";

/** The command that writes the doc. */
export const TOKENS_DOC_COMMAND =
  "bun shells/manganese/shell/tests/tokens-doc.ts";

/** The selectors Panda declares each condition's values under, in order. */
const CONDITIONS = [
  { name: "Value", selector: ":where(:root, :host)" },
  { name: "Light", selector: "[data-theme=light]" },
  { name: "High contrast", selector: "[data-contrast=high]" },
  {
    name: "Light, high contrast",
    selector: "[data-theme=light][data-contrast=high]",
  },
] as const;

type ConditionName = (typeof CONDITIONS)[number]["name"];

/** What a reader of a category must know before overriding it. */
const NOTES: Readonly<Record<string, string>> = {
  breakpoints:
    "Media queries take these when the CSS is built, so an override changes nothing.",
};

/** A spacing or size step: `spacing.0.25`, `sizes.-1`. */
const STEP = /^(?:spacing|sizes)\.-?\d+(?:\.\d+)?$/u;

/**
 * A negated spacing or size token: `spacing.-1`, `spacing.-tabGap`. It shares
 * the custom property of the token it negates.
 */
const NEGATIVE = /^(?:spacing|sizes)\.-/u;

/** A palette's step: `colors.amber.500`. */
const PALETTE_STEP = /^colors\.(?<palette>\w+)\.\d+$/u;

/** The doc, from the generated token map and stylesheet. */
export const tokensDoc = (): string => {
  const generated = join(import.meta.dir, "../styled-system");
  const paths = tokenPaths(
    readFileSync(join(generated, "tokens/index.js"), "utf8"),
  );
  const values = conditionValues(
    readFileSync(join(generated, "styles.css"), "utf8"),
    paths,
  );
  const categories = [...new Set(paths.map(categoryOf))];
  return [
    "# Tokens",
    "",
    `<!-- Generated from Panda's output by \`${TOKENS_DOC_COMMAND}\`. Do not edit. -->`,
    "",
    "Every token manganese's `theme` option can override, by path, with its",
    "value in each condition. `{path}` is another token. `Value` is the dark",
    "theme's, and every condition's where its column is empty. See",
    "[Theming](/docs/guidelines/STYLING.md#theming) for the option and which",
    "tokens are a stable contract.",
    "",
    ...categories.flatMap((category) =>
      categorySection(
        category,
        paths.filter((path) => categoryOf(path) === category),
        values,
      ),
    ),
  ].join("\n");
};

/** Every token path in the generated `tokens` map, sorted. */
const tokenPaths = (source: string): string[] => {
  const literal = /^const tokens = (?<map>\{.*\})$/mu.exec(source)?.groups?.map;
  if (literal === undefined) {
    throw new Error("the generated tokens/index.js has no `tokens` map");
  } else {
    return Object.keys(JSON.parse(literal)).toSorted((a, b) =>
      a.localeCompare(b, "en", { numeric: true }),
    );
  }
};

/** Each token's value in each condition, with references as `{path}`. */
const conditionValues = (
  css: string,
  paths: readonly string[],
): Map<string, Partial<Record<ConditionName, string>>> => {
  const layer = css.slice(css.indexOf("@layer tokens {"));
  const pathOf = new Map(
    paths
      .filter((path) => !NEGATIVE.test(path))
      .toReversed()
      .map((path) => [propertyOf(path), path] as const)
      .filter(
        (entry): entry is readonly [string, string] => entry[0] !== undefined,
      ),
  );
  const values = new Map<string, Partial<Record<ConditionName, string>>>();
  for (const block of layer.matchAll(
    /^ {2}(?<selector>[^\n{]+) \{\n(?<body>(?: {4}--[^\n]*\n)*) {2}\}$/gmu,
  )) {
    const condition = CONDITIONS.find(
      ({ selector }) => selector === block.groups?.selector,
    );
    if (condition !== undefined) {
      for (const declaration of (block.groups?.body ?? "").matchAll(
        /^ {4}(?<property>--[\w-]+): (?<value>.*);$/gmu,
      )) {
        const path = pathOf.get(declaration.groups?.property ?? "");
        if (path !== undefined) {
          values.set(path, {
            ...values.get(path),
            [condition.name]: (declaration.groups?.value ?? "").replaceAll(
              /var\((?<property>--[\w-]+)\)/gu,
              (reference, property: string) => {
                const referenced = pathOf.get(property);
                return referenced === undefined ? reference : `{${referenced}}`;
              },
            ),
          });
        }
      }
    }
  }
  return values;
};

/** The custom property behind `path`. */
const propertyOf = (path: string): string | undefined =>
  // A path from the generated map, so one of the `Token` union.
  /^var\((?<property>--[\w-]+)\)$/u.exec(token.var(path as Token))?.groups
    ?.property;

const categoryOf = (path: string): string => path.split(".")[0] ?? path;

/** A category's heading, its scales in a line each, and a table of the rest. */
const categorySection = (
  category: string,
  paths: readonly string[],
  values: Map<string, Partial<Record<ConditionName, string>>>,
): string[] => {
  const steps = paths.filter((path) => STEP.test(path));
  const palettes = Map.groupBy(
    paths.filter((path) => PALETTE_STEP.test(path)),
    (path) => PALETTE_STEP.exec(path)?.groups?.palette ?? "",
  );
  const listed = paths.filter(
    (path) =>
      !STEP.test(path) && !PALETTE_STEP.test(path) && !NEGATIVE.test(path),
  );
  const columns = CONDITIONS.map(({ name }) => name).filter((name) =>
    listed.some((path) => values.get(path)?.[name] !== undefined),
  );
  return [
    `## ${category}`,
    "",
    ...(NOTES[category] === undefined ? [] : [NOTES[category], ""]),
    ...(steps.length === 0 ? [] : [...stepLines(category, steps), ""]),
    ...(palettes.size === 0
      ? []
      : [
          ...[...palettes].map(
            ([palette, members]) =>
              `- \`colors.${palette}.{${members.map((path) => path.split(".").at(-1)).join(",")}}\``,
          ),
          "",
        ]),
    ...(listed.length === 0
      ? []
      : [
          `| Token | ${columns.join(" | ")} |`,
          `|---|${columns.map(() => "---|").join("")}`,
          ...listed.map(
            (path) =>
              `| \`${path}\` | ${columns.map((name) => cell(values.get(path)?.[name])).join(" | ")} |`,
          ),
          "",
        ]),
  ];
};

/** A line for a spacing or size scale. */
const stepLines = (category: string, steps: readonly string[]): string[] => {
  const negative = steps.filter((path) => path.startsWith(`${category}.-`));
  return [
    `- \`${category}.0\` to \`${category}.1000\` in quarter steps (${(steps.length - negative.length).toString()} tokens), each step \`0.25rem\`: \`${category}.0.5\` is \`0.125rem\`.`,
    ...(negative.length === 0
      ? []
      : [
          `- \`${category}.-0.25\` to \`${category}.-1000\`, and \`${category}.-\` before any other name, negate the token of the same name, and share its custom property: override the positive token.`,
        ]),
  ];
};

const cell = (value: string | undefined): string =>
  value === undefined ? "" : `\`${value.replaceAll("|", "\\|")}\``;

// Run as a script: writes the doc. Last, so every helper is defined.
if (import.meta.main) {
  writeFileSync(join(import.meta.dir, "..", TOKENS_DOC), tokensDoc());
}

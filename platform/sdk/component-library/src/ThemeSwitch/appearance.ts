// The config's look on the page: its accent, contrast and motion, and a
// shell's theme option, which overrides its Panda tokens. See "Theming" in
// docs/guidelines/STYLING.md.

import type { Appearance } from "@domicile-desktop/sdk/desktop/appearance";
import type { ThemeOverrides, ThemeValue } from "@domicile-desktop/sdk/options";

import { token } from "../../styled-system/tokens";

/** The custom property in a `var(--name)` reference. */
const customProperty = (reference: string): string => {
  const property = /^var\((?<property>--[\w-]+)\)$/u.exec(reference)?.groups
    ?.property;
  if (property === undefined) {
    throw new Error(`${reference} does not name a custom property`);
  } else {
    return property;
  }
};

/**
 * The custom property behind the `accent` token. Panda hashes it, so it is
 * read from the token's reference.
 */
const ACCENT_PROPERTY = customProperty(token.var("colors.accent"));

/** The conditions a token's value can be given for. */
enum Condition {
  Dark = "base",
  Light = "light",
  ContrastHigh = "contrastHigh",
  LightContrastHigh = "lightContrastHigh",
}

/**
 * Where each condition's values go, as Panda emits them for tokens. A panel
 * over the wallpaper (`data-tone="overPhoto"`) declares the dark values again
 * in either theme, so a dark value is set there too. The sheet is unlayered,
 * so it wins over Panda's `@layer tokens` whatever the specificity; within it,
 * the more specific selector wins, so a dark value stands under high contrast
 * unless `_contrastHigh` is given.
 */
const SELECTORS: Readonly<Record<Condition, string>> = {
  [Condition.Dark]: ":root:not([data-theme=light]), [data-tone=overPhoto]",
  [Condition.Light]: "[data-theme=light]",
  [Condition.ContrastHigh]:
    ":root[data-contrast=high]:not([data-theme=light]), [data-contrast=high] [data-tone=overPhoto]",
  [Condition.LightContrastHigh]: "[data-theme=light][data-contrast=high]",
};

/** Marks the element holding the overrides sheet. */
const SHEET_MARK = "data-theme-overrides";

/** A `{category.name}` reference to a token inside a value. */
const REFERENCE = /\{(?<path>[^{}]+)\}/gu;

/**
 * A Panda config's generated `token`, as far as these need. Its `var` gives
 * `undefined` for a path the config has no token for, whatever its type says.
 */
export type TokenVars<Path extends string> = {
  readonly var: (path: Path) => string | undefined;
};

type ApplyOptions<Path extends string> = {
  /**
   * The shell's own generated `token`, which knows its presets' tokens. Panda
   * hashes custom property names, so they are read from it.
   */
  readonly token: TokenVars<Path>;
  readonly document?: Document;
};

/**
 * Applies the config's accent, contrast and motion to `<html>`, where the
 * preset's `accent` token, `_contrastHigh` condition and reduced-motion rules
 * read them. The accent replaces both themes' own.
 */
export const applyAppearance = (
  { accentColor, highContrast, reducedMotion }: Appearance,
  root: HTMLElement = document.documentElement,
): void => {
  if (accentColor === undefined) {
    root.style.removeProperty(ACCENT_PROPERTY);
  } else {
    root.style.setProperty(ACCENT_PROPERTY, accentColor);
  }
  if (highContrast) {
    root.setAttribute("data-contrast", "high");
  } else {
    root.removeAttribute("data-contrast");
  }
  root.toggleAttribute("data-reduced-motion", reducedMotion);
};

/**
 * Sets `overrides` in one unlayered stylesheet on `document`, replacing the
 * last call's. `{}` removes them. Each value goes into its declaration
 * through the CSSOM, so no value can add a rule. Throws on a token `token`
 * has not, or a reference to one: check config values with
 * `readThemeOverrides` first.
 */
export const applyThemeOverrides = <Path extends string>(
  overrides: ThemeOverrides,
  { document = globalThis.document, token: shellToken }: ApplyOptions<Path>,
): void => {
  const sheet = overridesSheet(document);
  while (sheet.cssRules.length > 0) {
    sheet.deleteRule(0);
  }
  const declarations = entriesOf(overrides).flatMap(({ path, value }) => {
    const property = overriddenProperty(shellToken, path);
    if (property === undefined) {
      throw new Error(`${path}: no such token`);
    } else {
      return Object.entries(conditionsOf(value)).map(([condition, raw]) => {
        const resolved = resolvedValue(shellToken, raw);
        if (resolved === undefined) {
          throw new Error(`${path}: ${JSON.stringify(raw)} names no token`);
        } else {
          return { condition, property, value: resolved };
        }
      });
    }
  });
  for (const condition of Object.values(Condition)) {
    const own = declarations.filter((entry) => entry.condition === condition);
    if (own.length > 0) {
      const index = sheet.insertRule(
        `${SELECTORS[condition]} {}`,
        sheet.cssRules.length,
      );
      const { style } = sheet.cssRules[index] as CSSStyleRule;
      for (const { property, value } of own) {
        style.setProperty(property, value);
      }
    }
  }
};

/**
 * `overrides` without each token `shellToken` has not, or whose value
 * references a token it has not, and one line per dropped override saying
 * why.
 */
export const readThemeOverrides = <Path extends string>(
  overrides: ThemeOverrides,
  shellToken: TokenVars<Path>,
): { readonly overrides: ThemeOverrides; readonly dropped: string[] } => {
  const problems = entriesOf(overrides).flatMap(({ path, value }) => {
    const problem = tokenProblem(shellToken, path, value);
    return problem === undefined ? [] : [{ path, problem }];
  });
  const bad = new Set(problems.map(({ path }) => path));
  return {
    dropped: problems.map(({ path, problem }) => `${path}: ${problem}`),
    overrides: Object.fromEntries(
      Object.entries(overrides).map(([category, tokens]) => [
        category,
        Object.fromEntries(
          Object.entries(tokens).filter(
            ([name]) => !bad.has(`${category}.${name}`),
          ),
        ),
      ]),
    ),
  };
};

/** `under` with `over` set over it, token by token and condition by condition. */
export const mergeThemeOverrides = (
  under: ThemeOverrides,
  over: ThemeOverrides,
): ThemeOverrides =>
  Object.fromEntries(
    [...new Set([...Object.keys(under), ...Object.keys(over)])].map(
      (category) => {
        const below = under[category] ?? {};
        const above = over[category] ?? {};
        return [
          category,
          {
            ...below,
            ...Object.fromEntries(
              Object.entries(above).map(([name, value]) => {
                const beneath = below[name];
                return [
                  name,
                  beneath === undefined ? value : merged(beneath, value),
                ];
              }),
            ),
          },
        ];
      },
    ),
  );

/** The `<style>` the overrides are in on `document`, made the first time. */
const overridesSheet = (document: Document): CSSStyleSheet => {
  const found = document.head.querySelector(`style[${SHEET_MARK}]`);
  const element =
    found instanceof HTMLStyleElement ? found : newSheetElement(document);
  if (element.sheet === null) {
    throw new Error("the theme overrides' <style> has no sheet");
  } else {
    return element.sheet;
  }
};

const newSheetElement = (document: Document): HTMLStyleElement => {
  const element = document.createElement("style");
  element.setAttribute(SHEET_MARK, "");
  document.head.append(element);
  return element;
};

/** Each override, by its token's path. */
const entriesOf = (
  overrides: ThemeOverrides,
): { path: string; value: ThemeValue }[] =>
  Object.entries(overrides).flatMap(([category, tokens]) =>
    Object.entries(tokens).map(([name, value]) => ({
      path: `${category}.${name}`,
      value,
    })),
  );

/** What is wrong with overriding `path` with `value`, if anything. */
const tokenProblem = <Path extends string>(
  shellToken: TokenVars<Path>,
  path: string,
  value: ThemeValue,
): string | undefined => {
  if (overriddenProperty(shellToken, path) === undefined) {
    return "no such token";
  } else {
    return Object.values(conditionsOf(value)).every(
      (raw) => resolvedValue(shellToken, raw) !== undefined,
    )
      ? undefined
      : `${JSON.stringify(value)} names no token`;
  }
};

/** The custom property behind the token at `path`, if there is one. */
const overriddenProperty = <Path extends string>(
  shellToken: TokenVars<Path>,
  path: string,
): string | undefined =>
  // The lookup answers `undefined` for a path that is no token.
  /^var\((?<property>--[\w-]+)\)$/u.exec(shellToken.var(path as Path) ?? "")
    ?.groups?.property;

/** `raw` with each token reference as the token's `var(…)`, if all exist. */
const resolvedValue = <Path extends string>(
  shellToken: TokenVars<Path>,
  raw: string,
): string | undefined => {
  const paths = [...raw.matchAll(REFERENCE)].map(
    (match) => match.groups?.path ?? "",
  );
  return paths.every((path) => shellToken.var(path as Path) !== undefined)
    ? raw.replaceAll(REFERENCE, (_, path: string) => knownVar(shellToken, path))
    : undefined;
};

/** The `var(…)` of a token `resolvedValue` found. */
const knownVar = <Path extends string>(
  shellToken: TokenVars<Path>,
  path: string,
): string => {
  const reference = shellToken.var(path as Path);
  if (reference === undefined) {
    throw new Error(`${path} is no token`);
  } else {
    return reference;
  }
};

/** `value`'s string for each condition it sets. */
const conditionsOf = (
  value: ThemeValue,
): Partial<Record<Condition, string>> => {
  const { _contrastHigh, _light, base } = expanded(value);
  return Object.fromEntries(
    [
      [Condition.Dark, base],
      [Condition.ContrastHigh, _contrastHigh],
      [Condition.Light, _light?.base],
      [Condition.LightContrastHigh, _light?._contrastHigh],
    ].filter(([, raw]) => raw !== undefined),
  );
};

/** `over` set over `under`, condition by condition; a string sets them all. */
const merged = (under: ThemeValue, over: ThemeValue): ThemeValue => {
  if (typeof over === "string") {
    return over;
  } else {
    const below = expanded(under);
    const above = expanded(over);
    return { ...below, ...above, _light: { ...below._light, ...above._light } };
  }
};

type Expanded = {
  readonly base?: string | undefined;
  readonly _contrastHigh?: string | undefined;
  readonly _light?: {
    readonly base?: string | undefined;
    readonly _contrastHigh?: string | undefined;
  };
};

/**
 * `value` with a string as each theme's `base`, which holds under high
 * contrast too, and a string for the light theme as its `base`.
 */
const expanded = (value: ThemeValue): Expanded => {
  if (typeof value === "string") {
    return { _light: { base: value }, base: value };
  } else {
    const { _light, ...rest } = value;
    return _light === undefined
      ? rest
      : {
          ...rest,
          _light: typeof _light === "string" ? { base: _light } : _light,
        };
  }
};

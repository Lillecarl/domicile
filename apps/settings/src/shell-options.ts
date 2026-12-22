// The options the shell declares, read from its `options.json`. See
// `docs/WRITING-A-SHELL.md#options`.

import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";
import type { Options } from "@domicile-desktop/sdk/options";
import { optionsSchema } from "@domicile-desktop/sdk/options";
import { z } from "zod";

import { parseDocument } from "./config-document";

/** An option as search lists it. */
export type ShellOption = {
  /** The names of the groups it is in. */
  group: string;
  title: string;
};

/** The declaration in `text`, or why it is not one. */
export const readDeclaration = (text: string): Result<Options, string> =>
  parseDocument(text).andThen((document) => {
    const read = optionsSchema.safeParse(document);
    return read.success ? Ok(read.data) : Err(z.prettifyError(read.error));
  });

/** Each option in `options` and its groups. */
export const optionsIn = (
  options: Options,
  path: readonly string[] = [],
): ShellOption[] =>
  Object.entries(options).flatMap(([key, entry]) =>
    entry.kind === "group"
      ? optionsIn(entry.options, [...path, key])
      : [{ group: groupTitle(path), title: entry.label }],
  );

/** A group's keys as a title: `nightLight` is "Night light". */
export const groupTitle = (path: readonly string[]): string =>
  path.map(inWords).join(" › ");

const inWords = (key: string): string => {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};

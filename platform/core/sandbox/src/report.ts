// Report mode: each use a compartment's grants don't cover, said once per
// compartment, as a JSON line in the file `DOMICILE_SANDBOX_REPORT` names,
// for tests and CI, and on stderr. Refuse mode will refuse them instead.

import { appendFileSync } from "node:fs";

import type { Use } from "./grants.ts";

/** One use a compartment's grants don't cover. */
export type Report = Use & {
  /** Whose code: a file of the tree's own packages, or a dependency, by name. */
  readonly who: string;
};

/**
 * `text` on one line: each control character (a newline, which could start
 * a forged report) as its escape. A compartment names what it uses.
 */
const oneLine = (text: string) =>
  text.replace(
    // biome-ignore lint/suspicious/noControlCharactersInRegex: what it escapes
    /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/gu,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

/** Whether `run` ran without throwing. */
const succeeds = (run: () => void) => {
  try {
    run();
    return true;
  } catch {
    return false;
  }
};

/**
 * Says each report once. Made before lockdown, with the host's own stderr.
 * Never throws: a write that fails (stderr closed or full) can't reach the
 * code whose use it reports, which could catch it and try again unreported.
 * The file comes first, and a report neither took is said again next time.
 */
export const makeReporter = (
  file: string | undefined,
  write: (text: string) => void,
  refuses = false,
) => {
  const said = new Set<string>();
  return (report: Report) => {
    const line = JSON.stringify(report);
    if (said.has(line)) {
      return;
    }
    const kept =
      file !== undefined && succeeds(() => appendFileSync(file, `${line}\n`));
    // An environment variable only goes to the file: code reads many it
    // does without (colors, debug switches), and refuse mode reads each
    // one its grants don't name as unset.
    const shown =
      report.kind === "env"
        ? file === undefined
        : succeeds(() =>
            write(
              `domicile-sandbox: ${refuses ? "refused" : "report"}: ${oneLine(report.who)} uses ${report.kind} ${oneLine(report.name)}, which its policy doesn't grant\n`,
            ),
          );
    if (kept || shown) {
      said.add(line);
    }
  };
};

export type Reporter = ReturnType<typeof makeReporter>;

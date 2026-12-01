import type { Finding, Findings } from "./finding";
import { fixFor } from "./rules";

/** The commit status the gate posts, and the job summary that explains it. */
export type Verdict = {
  readonly description: string;
  readonly state: "failure" | "success";
  readonly summary: string;
};

/**
 * The gate's verdict: a refused finding fails it whatever is signed; held ones
 * pass with a signed approval.
 */
export const verdict = (
  { held, refused }: Findings,
  approved: boolean,
): Verdict => ({
  description: describe(held.length, refused.length, approved),
  state:
    refused.length === 0 && (held.length === 0 || approved)
      ? "success"
      : "failure",
  summary: summarize({ held, refused }, approved),
});

const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

const describe = (held: number, refused: number, approved: boolean): string => {
  if (refused > 0) {
    return `${plural(refused, "problem")} to fix: no signature passes ${refused === 1 ? "it" : "them"}`;
  } else if (held === 0) {
    return "Nothing needs approval";
  } else {
    return approved
      ? `Approved: ${plural(held, "finding")}`
      : `${plural(held, "finding")} need${held === 1 ? "s" : ""} a signed approval`;
  }
};

// A finding's rule, path and why, as table cells.
const cells = (f: Finding): string[] => [
  `\`${f.rule}\``,
  `\`${f.path}\``,
  f.why,
];

const row = (values: readonly string[]): string => `| ${values.join(" | ")} |`;

const summarize = ({ held, refused }: Findings, approved: boolean): string =>
  held.length === 0 && refused.length === 0
    ? "## Security gate\n\nNothing needs approval.\n"
    : [
        "## Security gate",
        "",
        ...(refused.length === 0
          ? []
          : [
              "### To fix",
              "",
              "The code does what its package's policy does not allow, or what no policy may. A signature does not pass these.",
              "",
              row(["Rule", "Path", "Why", "Fix"]),
              "|---|---|---|---|",
              ...refused.map((f) => row([...cells(f), fixFor(f.rule)])),
              "",
            ]),
        ...(held.length === 0
          ? []
          : [
              "### Needs a signature",
              "",
              approved
                ? "Approved by a signature of this head."
                : "Needs a signed approval of this head: `nix run github:cprussin/domicile#approve -- <pull request>`.",
              "",
              row(["Rule", "Path", "Why"]),
              "|---|---|---|",
              ...held.map((f) => row(cells(f))),
              "",
            ]),
      ].join("\n");

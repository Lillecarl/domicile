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

/**
 * Fails a pull request into any branch but the default one, before its
 * findings. A status belongs to a commit, so a head that passed against
 * another base would pass into the default branch too: the findings are only
 * ever judged against it. The other branch's name, the pull request's own
 * text, stays out of the verdict.
 */
export const intoDefaultBranch = (
  target: string,
  defaultBranch: string,
): Verdict | undefined =>
  target === defaultBranch
    ? undefined
    : {
        description: `Not into ${defaultBranch}: only pull requests into ${defaultBranch} can pass`,
        state: "failure",
        summary: `## Security gate\n\nThis pull request is into another branch than \`${defaultBranch}\`. The gate judges changes only against \`${defaultBranch}\`, so it passes no other.\n`,
      };

/**
 * The verdict on a pull request that doesn't merge cleanly into
 * `defaultBranch`: the gate judges what merging it lands, and there is no such
 * thing until its conflicts are fixed.
 */
export const mergesInto = (defaultBranch: string): Verdict => ({
  description: `Does not merge cleanly into ${defaultBranch}: merge ${defaultBranch} into it`,
  state: "failure",
  summary: `## Security gate\n\nThis pull request doesn't merge cleanly into \`${defaultBranch}\`. The gate judges what merging it would land, so merge \`${defaultBranch}\` into it and fix the conflicts.\n`,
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

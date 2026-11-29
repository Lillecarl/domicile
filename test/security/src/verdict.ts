import type { Finding } from "./finding";

/** The commit status the gate posts, and the job summary that explains it. */
export type Verdict = {
  readonly description: string;
  readonly state: "failure" | "success";
  readonly summary: string;
};

export const verdict = (
  findings: readonly Finding[],
  approved: boolean,
): Verdict => ({
  description: describeFindings(findings.length, approved),
  state: findings.length === 0 || approved ? "success" : "failure",
  summary: summarize(findings, approved),
});

const describeFindings = (count: number, approved: boolean): string => {
  const findings = `${count} finding${count === 1 ? "" : "s"}`;
  if (count === 0) {
    return "Nothing needs approval";
  } else {
    return approved
      ? `Approved: ${findings}`
      : `${findings} need${count === 1 ? "s" : ""} a signed approval`;
  }
};

const summarize = (findings: readonly Finding[], approved: boolean): string =>
  findings.length === 0
    ? "## Security gate\n\nNothing needs approval.\n"
    : [
        "## Security gate",
        "",
        approved
          ? "Approved by a signature of this head."
          : "Needs a signed approval of this head: `nix run github:cprussin/domicile#approve -- <pull request>`.",
        "",
        "| Rule | Path | Why |",
        "|---|---|---|",
        ...findings.map((f) => `| \`${f.rule}\` | \`${f.path}\` | ${f.why} |`),
        "",
      ].join("\n");

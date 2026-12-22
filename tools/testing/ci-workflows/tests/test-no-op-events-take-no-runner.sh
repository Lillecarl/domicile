#!/usr/bin/env bash
# Tests that events with nothing to do start no job, so they take none of the
# 20 runners the free plan shares between every pull request:
#
# - Write back after a skipped run: Renovate fixup skips on every pull request
#   but Renovate's and bundles nothing. A canceled or failed run may still have
#   bundled a write-back, so those still run.
# - The security gate on a comment without a signature: the gate reads nothing
#   else from comments (tools/security-gate/src/approval.ts).
set -u

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"

FAILED=0
expect() {
  if [ "$3" = "$2" ]; then
    printf '  ok    %s\n' "$1"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}

# Prints a job's `if`, whitespace folded to single spaces.
job_if() {
  bun -e '
    import { parse } from "yaml";
    import { readFileSync } from "node:fs";
    const [file, job] = process.argv.slice(1);
    const cond = parse(readFileSync(file, "utf8")).jobs?.[job]?.if ?? "";
    console.log(String(cond).replace(/\s+/g, " ").trim());
  ' "$1" "$2"
}

has() { case "$1" in *"$2"*) echo yes ;; *) echo no ;; esac; }

WRITEBACK="$(job_if "$ROOT/.github/workflows/writeback.yml" push)"
expect "write-back passes over a skipped run" yes \
  "$(has "$WRITEBACK" "&& github.event.workflow_run.conclusion != 'skipped'")"
expect "and still runs after a canceled or failed one" no \
  "$(has "$WRITEBACK" "conclusion == 'success'")"

GATE="$(job_if "$ROOT/.github/workflows/security-gate.yml" run)"
expect "the gate runs on a comment only when it holds a signature" yes \
  "$(has "$GATE" "|| (github.event.issue.pull_request && contains(github.event.comment.body, '-----BEGIN PGP SIGNATURE-----'))")"
expect "and on no other comment" no \
  "$(has "$(sed "s/(github.event.issue.pull_request && contains(github.event.comment.body, '-----BEGIN PGP SIGNATURE-----'))//" <<<"$GATE")" "issue")"
expect "nor looks up which pull request a comment is on" "github.event_name == 'workflow_run' &&" \
  "$(job_if "$ROOT/.github/workflows/security-gate.yml" find | cut -d' ' -f1-4)"
expect "the marker is the one approval.ts reads" yes \
  "$(has "$(cat "$ROOT/tools/security-gate/src/approval.ts")" "/-----BEGIN PGP SIGNATURE-----")"

exit "$FAILED"

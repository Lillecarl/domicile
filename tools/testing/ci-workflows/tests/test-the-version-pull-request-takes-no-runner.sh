#!/usr/bin/env bash
# Tests that the "Version packages" pull request (`changeset-release/main`)
# starts none of the checks each push to main runs. changesets.yml pushes it
# again after every merge, and it changes only versions and changelogs.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SKIPS="github.head_ref != 'changeset-release/main'"
FAILED=0

# Prints "<job>\t<if>" for each job a pull request can start by itself: one
# with no `needs`, or whose `if` calls a status function such as `always()`,
# which runs it though what it needs was skipped.
starts() {
  bun -e '
    import { parse } from "yaml";
    import { readFileSync } from "node:fs";
    const { jobs } = parse(readFileSync(process.argv[1], "utf8"));
    for (const [name, job] of Object.entries(jobs)) {
      const condition = String(job.if ?? "");
      if (job.needs === undefined || /\w\(\)/.test(condition)) {
        console.log(`${name}\t${condition.replace(/\s+/g, " ").trim()}`);
      }
    }
  ' "$1"
}

for name in cargo-test distro-packages e2e egress pinned-engine turbo-test; do
  jobs="$(starts "$ROOT/.github/workflows/$name.yml")"
  [ -n "$jobs" ] || {
    printf '  FAIL  %s.yml: no job was read\n' "$name"
    FAILED=1
  }
  while IFS=$'\t' read -r job condition; do
    case "$condition" in
      *"||"*) verdict=FAIL ;;
      *"$SKIPS"*) verdict=ok ;;
      *) verdict=FAIL ;;
    esac
    printf '  %-5s %s.yml: %s skips it\n' "$verdict" "$name" "$job"
    [ "$verdict" = ok ] || FAILED=1
  done <<<"$jobs"
done

exit "$FAILED"

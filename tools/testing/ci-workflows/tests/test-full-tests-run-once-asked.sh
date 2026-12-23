#!/usr/bin/env bash
# Tests that a pull request runs the Nix and VM tests only once it has the
# `full tests` label, and that one without it can't satisfy main's required
# check, `Full tests`: GitHub counts a skipped job as a pass, so a skipped
# run must go by another name.
#
# Evaluates nix-build.yml's own expressions, as JavaScript, on the events
# GitHub sends.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"

bun -e '
  import { parse } from "yaml";
  import { readFileSync } from "node:fs";
  const root = process.argv[1];
  const flow = parse(readFileSync(`${root}/.github/workflows/nix-build.yml`, "utf8"));
  const job = flow.jobs.packages;

  // The labels filter `labels.*.name` is the one form JavaScript lacks.
  const evaluate = (template, github) => {
    const inner = template.replace(/^\$\{\{|\}\}$/g, "");
    const code = inner.replaceAll("github.event.pull_request.labels.*.name", "LABELS");
    const contains = (list, item) => list.includes(item);
    return new Function("github", "contains", "LABELS", `return (${code});`)(
      github, contains, (github.event.pull_request?.labels ?? []).map((l) => l.name));
  };
  const group = flow.concurrency.group.replace(/^nix-build-/, "");
  const pull = (action, labels, label) => ({
    event_name: "pull_request", ref: "refs/pull/7/merge", run_id: 1,
    event: { action, label: { name: label }, pull_request: { labels: labels.map((name) => ({ name })) } },
  });

  let failed = 0;
  const expect = (what, github, runs) => {
    const got = {
      runs: Boolean(evaluate(job.if, github)),
      required: evaluate(job.name, github) === "Full tests",
      // A run that skips must not cancel one that is testing.
      shares: evaluate(group, github) === github.ref,
    };
    const ok = Object.values(got).every((value) => value === runs);
    console.log(`  ${ok ? "ok   " : "FAIL "} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`);
    failed ||= ok ? 0 : 1;
  };

  expect("a push to main runs them", { event_name: "push", ref: "refs/heads/main", run_id: 1, event: {} }, true);
  expect("a pull request does not", pull("opened", []), false);
  expect("nor one with other labels", pull("synchronize", ["pool"]), false);
  expect("one labeled `full tests` does", pull("labeled", ["pool", "full tests"], "full tests"), true);
  expect("and on each push after", pull("synchronize", ["full tests"]), true);
  expect("another label on it starts no second run", pull("labeled", ["full tests", "pool"], "pool"), false);

  const types = flow.on.pull_request?.types ?? [];
  for (const type of ["opened", "synchronize", "reopened", "labeled"]) {
    const ok = types.includes(type);
    console.log(`  ${ok ? "ok   " : "FAIL "} nix-build.yml runs on ${type}`);
    failed ||= ok ? 0 : 1;
  }

  // Renovate merges its own weekly pull request, so it asks for them itself.
  const renovate = JSON.parse(readFileSync(`${root}/renovate.json`, "utf8"));
  const asks = (renovate.addLabels ?? []).includes("full tests");
  console.log(`  ${asks ? "ok   " : "FAIL "} Renovate labels its pull requests`);
  process.exit(failed || (asks ? 0 : 1));
' "$ROOT"

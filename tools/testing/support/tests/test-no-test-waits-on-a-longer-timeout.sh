#!/usr/bin/env bash
# Fails on a test that gives a Testing Library query or `waitFor` its own
# `timeout`. A longer timeout waits on the real clock for a delay the code
# sets, such as a tooltip's or a long press's, and can fail on a slow run.
# Run the delay on fake timers instead: `restOn` from
# `@domicile-desktop/test-support/rest-on` for a tooltip, or
# `jest.useFakeTimers()` and `jest.advanceTimersByTime`.
#
# Reads tracked files only, so untracked files cannot fail the run.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
cd "$ROOT"

FILES="$(git ls-files -- '*.test.ts' '*.test.tsx')"
[ -n "$FILES" ] || {
  echo "SKIP: no tracked test files — not a checkout?"
  exit 77
}

# A `find…By…(` or `waitFor(` call whose arguments, nested up to three
# parentheses deep, hold a `timeout:` key.
HITS="$(printf '%s\n' "$FILES" | xargs perl -0777 -ne '
  while (/\b(?:find(?:All)?By\w+|waitFor)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*?\btimeout\s*:/gs) {
    my $line = 1 + (substr($_, 0, $-[0]) =~ tr/\n//);
    print "$ARGV:$line\n";
  }
')"

if [ -z "$HITS" ]; then
  echo "PASS: no test query waits on its own timeout in $(printf '%s\n' "$FILES" | wc -l) test files"
  exit 0
fi

echo "Tests wait on the real clock with their own timeout. Run the delay on"
echo "fake timers instead (restOn for a tooltip, or jest.useFakeTimers):"
echo
printf '%s\n' "$HITS"
exit 1

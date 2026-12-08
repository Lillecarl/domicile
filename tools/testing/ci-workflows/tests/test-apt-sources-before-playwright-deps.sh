#!/usr/bin/env bash
# Checks that every workflow line installing Playwright's apt packages follows
# `apt-sources.sh`. Some ubuntu-26.04 runners boot with an empty
# `ubuntu.sources`, and without it apt finds none of them
# (actions/runner-images#15501).
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"

# Prints `file:line` for each `--with-deps` or `install-deps` line, outside a
# comment, whose previous line isn't a bare apt-sources.sh call.
unguarded() { # dir
  awk '
    FNR == 1 { previous = "" }
    $0 !~ /^[[:space:]]*#/ && /--with-deps|install-deps/ && previous !~ /^[[:space:]]*\.github\/scripts\/apt-sources\.sh[[:space:]]*$/ {
      print FILENAME ":" FNR
    }
    { previous = $0 }
  ' "$1"/*.yml | sed "s|^$1/||"
}

FAILED=0
expect() { # name wanted got
  if [ "$3" = "$2" ]; then
    printf '  ok    %s\n' "$1"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}

expect "no workflow here installs them without it" "" \
  "$(unguarded "$ROOT/.github/workflows")"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cat >"$WORK/a.yml" <<'YML'
      # `--with-deps` in a comment installs nothing.
      - run: |
          .github/scripts/apt-sources.sh
          playwright install --with-deps chromium
      - run: playwright install --with-deps chromium
      - run: |
          .github/scripts/apt-sources.sh
          bun install
          playwright install-deps chromium
      - run: |
          # .github/scripts/apt-sources.sh
          playwright install --with-deps chromium
      - run: |
          true || .github/scripts/apt-sources.sh
          playwright install --with-deps chromium
YML
expect "it lists each that doesn't follow it" "a.yml:5
a.yml:9
a.yml:12
a.yml:15" "$(unguarded "$WORK")"

exit "$FAILED"

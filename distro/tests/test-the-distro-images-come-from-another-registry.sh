#!/usr/bin/env bash
# Tests that the install check goes to another registry when Docker Hub doesn't
# send a distribution's image, rather than failing before it installs anything.
set -u

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# shellcheck source=tools/testing/runner/src/skip-assertions.sh
. "$ROOT/tools/testing/runner/src/skip-assertions.sh"

# A `docker` with a daemon that only pulls from $WORKING, and runs nothing. It
# says what it was asked.
STUB="$WORK/bin"
mkdir -p "$STUB" "$WORK/repo"
cat >"$STUB/docker" <<'STAND_IN'
#!/bin/sh
case "$1" in
  (info) ;;
  (pull) echo "pull $3" >>"$ASKED"; [ "${3%%/*}" = "$WORKING" ] ;;
  (run) for word; do case "$word" in (*.io/*) echo "run $word" >>"$ASKED" ;; esac; done ;;
esac
STAND_IN
chmod +x "$STUB/docker"

check() { # the registry that works; says what docker was asked and how it ended
  : >"$WORK/asked"
  PATH="$STUB:$PATH" ASKED="$WORK/asked" WORKING="$1" DOMICILE_DISTROS=ubuntu \
    DOMICILE_DISTRO_REPO="$WORK/repo" \
    bash "$ROOT/distro/tests/distro-packages-install.sh" >/dev/null 2>&1
  echo "exit $?" >>"$WORK/asked"
  paste -sd, "$WORK/asked"
}

expect() { # what, wanted, got
  if [ "$2" = "$3" ]; then ok "$1"; else fail "$1" "wanted: $2; got: $3"; fi
}

hub=docker.io/library/ubuntu:24.04
copy=mirror.gcr.io/library/ubuntu:24.04
expect "runs Docker Hub's image, and asks no other registry" \
  "pull $hub,run $hub,exit 0" "$(check docker.io)"
expect "runs Google's copy when Docker Hub fails" \
  "pull $hub,pull $copy,run $copy,exit 0" "$(check mirror.gcr.io)"
expect "fails without running anything when neither has it" \
  "pull $hub,pull $copy,exit 1" "$(check nowhere.test)"

skip_assertions_end

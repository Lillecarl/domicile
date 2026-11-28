#!/usr/bin/env bash
# The engine's C ABI keeps everything the last released engine has.
#
# The compositor and the engine ship separately, and a compositor must work
# with the engine released before it: a released struct, constant, typedef or
# function signature never changes, and `DomicileEngineCallbacks` only grows at
# the end. `domicile-engine-abi-diff` reads both trees' headers with the
# bindgen configuration the compositor builds with, and names each change.
#
# The released engine is the one the base pins: `commit` in
# `packages/domicile-engine/engine-release.nix` at the base, not at HEAD, since
# an engine pull request's own write-back repins HEAD to itself. The base is
# `DOMICILE_PR_BASE_SHA` on a pull request (`cargo-test.yml` sets it), else the
# merge base with `origin/main`, else `HEAD^`. Exits 77 when it cannot be
# fetched.
set -u
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
# shellcheck source=packages/rust-checks/lib/rust-check.sh
. "$ROOT/packages/rust-checks/lib/rust-check.sh"
# bindgen loads libclang, which is wherever the compositor's libraries are.
require_linkable_libraries
cd "$ROOT" || exit 1

SOURCE=packages/domicile-engine/src
PIN=packages/domicile-engine/engine-release.nix
HEADERS=(
  components/domicile/engine/domicile_engine.h
  components/domicile/engine/domicile_engine_spike.h
)

# Whether `git` has the commit `$1`.
have() { git cat-file -e "$1^{commit}" 2>/dev/null; }

# Fetches the commit `$1` unless `git` has it.
fetch() { have "$1" || git fetch -q --depth=1 origin "$1" 2>/dev/null; }

base() {
  if [ -n "${DOMICILE_PR_BASE_SHA:-}" ]; then
    fetch "$DOMICILE_PR_BASE_SHA"
    echo "$DOMICILE_PR_BASE_SHA"
    return
  fi
  local merge_base
  merge_base="$(git merge-base HEAD origin/main 2>/dev/null)"
  if [ -n "$merge_base" ] && [ "$merge_base" != "$(git rev-parse HEAD)" ]; then
    echo "$merge_base"
    return
  fi
  have HEAD^ || git fetch -q --depth=2 origin "$(git rev-parse HEAD)" 2>/dev/null
  git rev-parse -q --verify HEAD^ 2>/dev/null
}

BASE="$(base)"
if [ -z "$BASE" ] || ! have "$BASE"; then
  echo "  SKIP: no base commit to read the released engine's pin from"
  exit "$RUST_SKIPPED_STATUS"
fi

RELEASED="$(git show "$BASE:$PIN" | sed -n 's/^ *commit = "\([0-9a-f]*\)";$/\1/p')"
if [ -z "$RELEASED" ]; then
  echo "  FAIL  $PIN at $BASE names the commit its engine was built from"
  exit 1
fi
fetch "$RELEASED"
if ! have "$RELEASED"; then
  echo "  SKIP: cannot fetch $RELEASED, the commit the released engine was built from"
  exit "$RUST_SKIPPED_STATUS"
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
for header in "${HEADERS[@]}"; do
  mkdir -p "$WORK/$(dirname "$header")"
  # A header the released engine did not have yet adds only new items.
  git show "$RELEASED:$SOURCE/$header" >"$WORK/$header" 2>/dev/null || : >"$WORK/$header"
done

what="the ABI keeps what the engine built from ${RELEASED:0:12} has"
if cargo run -q -p domicile-engine-abi --bin domicile-engine-abi-diff -- "$WORK" "$SOURCE"; then
  printf '  ok    %s\n' "$what"
else
  printf '  FAIL  %s\n' "$what"
  echo "    a newer compositor must work with that engine: leave released items as they are, append callbacks, and add new structs and functions"
  exit 1
fi

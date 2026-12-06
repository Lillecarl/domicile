#!/usr/bin/env bash
# Tests that a nix test is built with the flake's `nixConfig` caches where nix
# accepts a flake's config, as `nix build .#…` would be, and without them
# where it doesn't: the test is built from a file, so nix doesn't add them.
set -u

ROOT="$(cd "$(dirname "$0")/../../../../.." && pwd)"
LIB="$ROOT/tools/testing/harnesses/e2e/lib/nix-test.sh"
[ -f "$LIB" ] || { echo "no $LIB" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# shellcheck source=tools/testing/runner/src/skip-assertions.sh
. "$ROOT/tools/testing/runner/src/skip-assertions.sh"

# A `nix` that accepts flake config as `$ACCEPT` says, reads each setting
# as its name, and records each build's arguments, one a line.
STUB="$WORK/stub-bin"
mkdir -p "$STUB"
cat >"$STUB/nix" <<'STAND_IN'
#!/usr/bin/env bash
case "$1 $2" in
  ("config show") echo "$ACCEPT" ;;
  (eval*) echo "the ${*: -3:1}" ;;
  (build*) printf '%s\n' "$@" >"$CALLS" ;;
esac
STAND_IN
chmod +x "$STUB/nix"

build() { # accept-flake-config
  drive "$LIB" "ACCEPT=$1 CALLS='$WORK/calls' PATH='$STUB:$PATH' nix_test_build /a.nix" >/dev/null
  tr '\n' ' ' <"$WORK/calls"
}

case "$(build true)" in
  (*"--option extra-substituters the nixConfig.extra-substituters --option extra-trusted-public-keys the nixConfig.extra-trusted-public-keys "*)
    ok "builds with the flake's caches where nix accepts its config" ;;
  (*) fail "builds with the flake's caches where nix accepts its config" "it ran: $(build true)" ;;
esac

case "$(build false)" in
  (*--option*) fail "builds without them where it doesn't" "it ran: $(build false)" ;;
  (*) ok "builds without them where it doesn't" ;;
esac

skip_assertions_end

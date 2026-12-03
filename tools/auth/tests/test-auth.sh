#!/usr/bin/env bash
# Tests `lib/auth.sh` against stand-in `gh` and `npm` that record their calls.
set -u

LIB="$(cd "$(dirname "$0")/../lib" && pwd)/auth.sh"
[ -f "$LIB" ] || { echo "no $LIB" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
check() {
  local name="$1"
  shift
  if "$@"; then
    printf '  ok    %s\n' "$name"
  else
    printf '  FAIL  %s\n    %s\n' "$name" "$(cat "$WORK/calls" "$WORK/log" 2>/dev/null)"
    FAILED=$((FAILED + 1))
  fi
}

# The stand-ins append each call to `$WORK/calls`. gh is logged in with
# `$WORK/gh-in`; npm with `$WORK/npm-in`, and `npm login` makes it so.
# An npm write with `$WORK/npm-ended` fails with the code in it (E401 when
# empty) and logs npm out. A write that works prints `wrote <arg>`. A write
# whose code is in `$WORK/expired`, or has none, fails with EOTP; one to the
# package `fail` fails as a registry error. Each write's code goes to
# `$WORK/otps`.
mkdir -p "$WORK/bin"
cat >"$WORK/bin/gh" <<'STANDIN'
#!/usr/bin/env bash
echo "gh $*" >>"$STAND_IN/calls"
case "$1 $2" in
  "auth status") [ -e "$STAND_IN/gh-in" ] ;;
  "auth login") touch "$STAND_IN/gh-in" ;;
esac
STANDIN
cat >"$WORK/bin/npm" <<'STANDIN'
#!/usr/bin/env bash
echo "npm $*" >>"$STAND_IN/calls"
case "$1" in
  whoami) [ -e "$STAND_IN/npm-in" ] || { echo "npm error code E401" >&2; exit 1; }; exit 0 ;;
  login) echo "Login at: https://npm.test/login"; touch "$STAND_IN/npm-in"; exit 0 ;;
esac
[ -t 0 ] && { echo "stand-in npm: stdin is a terminal" >&2; exit 1; }
[ -e "$STAND_IN/npm-in" ] || { echo "npm error code ENEEDAUTH" >&2; exit 1; }
if [ -e "$STAND_IN/npm-ended" ]; then
  code="$(cat "$STAND_IN/npm-ended")"
  rm "$STAND_IN/npm-ended" "$STAND_IN/npm-in"
  echo "npm error code ${code:-E401}" >&2
  exit 1
fi
otp="${NPM_CONFIG_OTP:-}"
echo "${otp:-none}" >>"$STAND_IN/otps"
if [ -z "$otp" ] || grep -qxF "$otp" "$STAND_IN/expired" 2>/dev/null; then
  # As npm does with --json.
  echo '{"error":{"code":"EOTP"}}'
  echo "npm error code EOTP" >&2
  exit 1
fi
[ "$2" != fail ] || { echo "npm error code E500" >&2; exit 1; }
echo "wrote $2"
STANDIN
chmod +x "$WORK/bin/gh" "$WORK/bin/npm"
export STAND_IN="$WORK" PATH="$WORK/bin:$PATH"
unset NPM_CONFIG_OTP npm_config_otp GH_TOKEN GITHUB_TOKEN

reset() {
  rm -f "$WORK/gh-in" "$WORK/npm-ended" "$WORK/expired" "$WORK/out"
  touch "$WORK/npm-in"
  : >"$WORK/calls"
  : >"$WORK/otps"
}
# run <stdin> <commands>: runs <commands> in a shell that sourced the library.
run() {
  bash -c "set -euo pipefail; source '$LIB'; $2" <<<"$1" >"$WORK/log" 2>&1
}
# shellcheck disable=SC2329 # called through check
called() { grep -qxF "$1" "$WORK/calls"; }
# otps-are <code...>: the writes used exactly these codes, in this order.
# shellcheck disable=SC2329 # called through check
otps-are() { [ "$(tr '\n' ' ' <"$WORK/otps")" = "$* " ]; }
# shellcheck disable=SC2329 # called through check
prompts() { [ "$(grep -o 'npm one-time code:' "$WORK/log" | wc -l)" -eq "$1" ]; }

# gh
reset
run "" gh_login
check "logs in to GitHub when gh isn't" called "gh auth login --hostname github.com --git-protocol https --web"

reset
touch "$WORK/gh-in"
run "" gh_login
check "doesn't log in to GitHub again" bash -c "! grep -q 'auth login' '$WORK/calls'"

reset
GH_TOKEN=bad run "" gh_login && st=0 || st=$?
check "fails on a token GitHub refuses, naming it, rather than log in" \
  bash -c "[ $st -ne 0 ] && grep -q GH_TOKEN '$WORK/log' && ! grep -q 'auth login' '$WORK/calls'"

# npm
reset
rm "$WORK/npm-in"
run "" npm_login
check "logs in to npm when npm isn't" called "npm login"

reset
run "" npm_login
check "doesn't log in to npm again" bash -c "! grep -qx 'npm login' '$WORK/calls'"

reset
run 111111 "npm_write publish a; npm_write publish b"
check "asks for a code once and uses it while npm takes it" otps-are 111111 111111
check "asks on stderr, naming the service" prompts 1

reset
run $'111111\n222222' "npm_write publish a; echo 111111 >'$WORK/expired'; npm_write publish b"
check "asks for a fresh code when npm turns one down, and retries" otps-are 111111 111111 222222

reset
run $'111111\n111111\n222222' "npm_write publish a; echo 111111 >'$WORK/expired'; npm_write publish b"
check "asks again when given the code just turned down" \
  bash -c "$(declare -f otps-are prompts); WORK='$WORK'; otps-are 111111 111111 222222 && prompts 3 && grep -q 'just turned down' '$WORK/log'"

reset
run $'\n111111' "npm_write publish a"
check "asks again on an empty line" otps-are 111111

reset
run "" "npm_write publish a" && st=0 || st=$?
check "fails when no code comes, writing nothing" bash -c "[ $st -ne 0 ] && [ ! -s '$WORK/otps' ]"

reset
touch "$WORK/npm-ended"
run 111111 "npm_write publish a"
check "logs in again when npm's login ends, and retries" \
  bash -c "grep -qx 'npm login' '$WORK/calls' && $(declare -f otps-are); WORK='$WORK'; otps-are 111111"

reset
echo E404 >"$WORK/npm-ended"
run 111111 "npm_write publish a"
check "logs in again when npm's login ends and the registry answers E404" grep -qx 'npm login' "$WORK/calls"

reset
echo E404 >"$WORK/npm-ended"
run $'111111\n222222' "npm_write publish a >'$WORK/out'; echo 111111 >'$WORK/expired'; npm_write publish b >>'$WORK/out'"
check "writes only the output of the calls that worked to stdout" \
  test "$(cat "$WORK/out")" = $'wrote a\nwrote b'

reset
rm "$WORK/npm-in"
# A login that doesn't take.
run 111111 "npm() { [ \"\$1\" = login ] || command npm \"\$@\"; }; npm_write publish a" && st=0 || st=$?
check "logs in again only once" bash -c "[ $st -ne 0 ] && [ \"\$(grep -c 'publish a' '$WORK/calls')\" -eq 2 ]"

reset
run 111111 "npm_write publish fail" && st=0 || st=$?
check "fails on any other npm error, without asking again" bash -c "[ $st -ne 0 ] && $(declare -f prompts); WORK='$WORK'; prompts 1"

exit "$FAILED"

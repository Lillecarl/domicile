#!/usr/bin/env bash
# Tests `bin/npm-claim.sh` and `npm-claim-cleanup.sh`, which claim
# new npm packages for trusted publishing and then remove the placeholders,
# against a stand-in `npm` that records its calls.
set -u

BIN="$(cd "$(dirname "$0")/../bin" && pwd)"
CLAIM="$BIN/npm-claim.sh"
CLEANUP="$BIN/npm-claim-cleanup.sh"
for script in "$CLAIM" "$CLEANUP"; do
  [ -x "$script" ] || { echo "no $script" >&2; exit 1; }
done

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
ok() { printf '  ok    %s\n' "$1"; }
fail() {
  printf '  FAIL  %s\n    %s\n' "$1" "$2"
  FAILED=$((FAILED + 1))
}
# check <name> <command...>: ok if the command succeeds, else fail with the calls.
check() {
  local name="$1"
  shift
  if "$@"; then
    ok "$name"
  else
    fail "$name" "$(cat "$WORK/calls" "$WORK/log" 2>/dev/null)"
  fi
}

PKG=@domicile-desktop/example
OTHER=@domicile-desktop/other

# The stand-in registry: `$WORK/registry/<pkg>/versions` lists a package's
# versions, `$WORK/registry/<pkg>/tag-<name>` holds a dist-tag, with `/` in
# `<pkg>` as `_`. Every call is appended to `$WORK/calls`, and every write's
# OTP to `$WORK/otps`; a `publish` also records the manifest it packed.
# A write fails with EOTP without an OTP, or once its OTP has been used for
# `$WORK/otp-lifetime` writes. A write to the package in `$WORK/fail-at`
# fails as a registry error.
mkdir -p "$WORK/bin"
cat >"$WORK/bin/npm" <<'EOF'
#!/usr/bin/env bash
echo "$*" >>"$NPM_STAND_IN/calls"
case "$1" in
  whoami) [ -e "$NPM_STAND_IN/logged-in" ] || { echo "npm error code ENEEDAUTH" >&2; exit 1; }; echo cprussin; exit 0 ;;
  login) touch "$NPM_STAND_IN/logged-in"; exit 0 ;;
esac
# npm asks for an OTP itself when it has a terminal; the scripts must not let it.
[ -t 0 ] && { echo "stand-in npm: stdin is a terminal" >&2; exit 1; }
# name <spec>: the package <spec> (`<pkg>` or `<pkg>@<version>`) names.
name() {
  local unscoped="${1#@}"
  case "$unscoped" in
    *@*) echo "@${unscoped%@*}" ;;
    *) echo "$1" ;;
  esac
}
case "$1" in
  view) pkg="$2" ;;
  trust) pkg="$3" ;;
  publish) pkg="$(jq -r .name "$2/package.json")" ;;
  dist-tag) pkg="$(name "$3")" ;;
  unpublish) pkg="$(name "$2")" ;;
esac
if [ "$1" != view ]; then
  [ -e "$NPM_STAND_IN/logged-in" ] || { echo "npm error code ENEEDAUTH" >&2; exit 1; }
  otp="${NPM_CONFIG_OTP:-}"
  echo "$1 ${otp:-none}" >>"$NPM_STAND_IN/otps"
  uses="$NPM_STAND_IN/uses-${otp:-none}"
  echo >>"$uses"
  if [ -z "$otp" ] || { [ -e "$NPM_STAND_IN/otp-lifetime" ] && [ "$(wc -l <"$uses")" -gt "$(cat "$NPM_STAND_IN/otp-lifetime")" ]; }; then
    echo "npm error code EOTP" >&2
    echo "npm error This operation requires a one-time password from your authenticator." >&2
    exit 1
  fi
  if [ "$pkg" = "$(cat "$NPM_STAND_IN/fail-at" 2>/dev/null)" ]; then
    echo "npm error code E500" >&2
    exit 1
  fi
fi
REG="$NPM_STAND_IN/registry/${pkg//\//_}"
mkdir -p "$REG"
touch "$REG/versions"
case "$1" in
  view)
    [ -s "$REG/versions" ] || { echo "E404" >&2; exit 1; }
    case "$3" in
      versions) jq -R . "$REG/versions" | jq -s . ;;
      dist-tags.*) cat "$REG/tag-${3#dist-tags.}" 2>/dev/null ;;
      *) tail -1 "$REG/versions" ;;
    esac
    ;;
  publish)
    cp "$2/package.json" "$NPM_STAND_IN/published-${pkg//\//_}.json"
    jq -r .version "$2/package.json" >>"$REG/versions"
    ;;
  dist-tag)
    case "$2" in
      add) echo "${3##*@}" >"$REG/tag-$4" ;;
      rm) rm -f "$REG/tag-$4" ;;
    esac
    ;;
  unpublish) grep -vxF "${2##*@}" "$REG/versions" >"$REG/v" ; mv "$REG/v" "$REG/versions" ;;
esac
EOF
chmod +x "$WORK/bin/npm"
export NPM_STAND_IN="$WORK"
export PATH="$WORK/bin:$PATH"
unset NPM_CONFIG_OTP npm_config_otp

reset() {
  rm -rf "$WORK/registry" "$WORK"/uses-* "$WORK"/published-*.json "$WORK/otp-lifetime" "$WORK/fail-at"
  mkdir -p "$WORK/registry"
  : >"$WORK/calls"
  : >"$WORK/otps"
  touch "$WORK/logged-in"
}
# reg <pkg>: the stand-in registry directory for <pkg>.
reg() {
  mkdir -p "$WORK/registry/${1//\//_}"
  echo "$WORK/registry/${1//\//_}"
}
# alpha <pkg>: <pkg> as npm-claim leaves it once CI has published an alpha.
alpha() {
  local r
  r="$(reg "$1")"
  printf '0.0.0-stage\n0.0.0-0\n0.0.0-alpha-abc\n' >"$r/versions"
  echo 0.0.0-0 >"$r/tag-latest"
  echo 0.0.0-0 >"$r/tag-placeholder"
  echo 0.0.0-alpha-abc >"$r/tag-next"
}
claimed() { [ "$(jq -r '"\(.name) \(.version)"' "$WORK/published-${1//\//_}.json" 2>/dev/null)" = "$1 0.0.0-0" ]; }
cleaned() { [ "$(cat "$(reg "$1")/versions")" = 0.0.0-alpha-abc ]; }
# otps-are <otp...>: the writes used exactly these OTPs, in this order, each
# for a run of writes.
otps-are() { [ "$(cut -d' ' -f2 "$WORK/otps" | uniq | tr '\n' ' ')" = "$* " ]; }

# claim
reset
"$CLAIM" "$PKG" <<<111111 >"$WORK/log" 2>&1
check "claims a package npm does not have, with the OTP it asks for" claimed "$PKG"
check "publishes it public, under the placeholder dist-tag" grep -qE '^publish [^ ]+ --access public --tag placeholder$' "$WORK/calls"
check "names publish-packages.yml its trusted publisher" grep -qx "trust github $PKG --repo cprussin/domicile --file publish-packages.yml --env publish --allow-publish --yes" "$WORK/calls"
check "asks for the OTP" grep -q "npm one-time code: " "$WORK/log"

reset
echo 3 >"$WORK/otp-lifetime"
"$CLAIM" "$PKG" "$OTHER" <<<$'111111\n222222' >"$WORK/log" 2>&1
check "claims several packages in one run" bash -c "$(declare -f claimed); WORK='$WORK'; claimed $PKG && claimed $OTHER"
check "keeps an OTP while npm takes it, and asks again when npm turns it down" otps-are 111111 222222

reset
"$CLAIM" "$PKG" </dev/null >"$WORK/log" 2>&1 && st=0 || st=$?
check "stops when no OTP comes" test "$st" -ne 0
check "writes nothing without an OTP" bash -c "! grep -qv ' none$' '$WORK/otps'"

reset
echo 0.0.0-alpha-abc >"$(reg "$OTHER")/versions"
"$CLAIM" "$PKG" "$OTHER" <<<111111 >"$WORK/log" 2>&1 && st=0 || st=$?
check "refuses a package npm already has, before claiming any" bash -c "[ $st -ne 0 ] && ! grep -q '^publish' '$WORK/calls'"

reset
"$CLAIM" "$PKG" example <<<111111 >"$WORK/log" 2>&1 && st=0 || st=$?
check "refuses a name outside @domicile-desktop, before claiming any" bash -c "[ $st -ne 0 ] && ! grep -q '^publish' '$WORK/calls'"

reset
"$CLAIM" </dev/null >"$WORK/log" 2>&1 && st=0 || st=$?
check "refuses to run without a package" bash -c "[ $st -ne 0 ] && grep -q usage '$WORK/log'"

reset
echo "$OTHER" >"$WORK/fail-at"
"$CLAIM" "$PKG" "$OTHER" <<<111111 >"$WORK/log" 2>&1 && st=0 || st=$?
check "stops on any other npm failure, naming what is left" bash -c "[ $st -ne 0 ] && grep -q 'not claimed: $OTHER\$' '$WORK/log'"
check "stops at the publish that failed" bash -c "! grep -q '^trust github $OTHER' '$WORK/calls'"

for script in "$CLAIM" "$CLEANUP"; do
  reset
  [ "$script" = "$CLEANUP" ] && alpha "$PKG"
  rm "$WORK/logged-in"
  "$script" "$PKG" <<<111111 >"$WORK/log" 2>&1 && st=0 || st=$?
  check "$(basename "$script") logs in to npm when it is not" bash -c "[ $st -eq 0 ] && grep -qx login '$WORK/calls'"
  reset
  [ "$script" = "$CLEANUP" ] && alpha "$PKG"
  "$script" "$PKG" <<<111111 >"$WORK/log" 2>&1
  check "$(basename "$script") does not log in again" bash -c "! grep -qx login '$WORK/calls'"
done

# cleanup
reset
alpha "$PKG"
"$CLEANUP" "$PKG" <<<111111 >"$WORK/log" 2>&1
check "points latest at the alpha on next, as the other packages have" test "$(cat "$(reg "$PKG")/tag-latest")" = 0.0.0-alpha-abc
check "removes the placeholder dist-tag" test ! -e "$(reg "$PKG")/tag-placeholder"
check "unpublishes the placeholder and the 0.0.0-stage npm made with it" cleaned "$PKG"
: >"$WORK/calls"
"$CLEANUP" "$PKG" <<<111111 >"$WORK/log" 2>&1 && st=0 || st=$?
check "runs again without touching what is already gone" bash -c "[ $st -eq 0 ] && ! grep -qE '^(unpublish|dist-tag rm)' '$WORK/calls'"

reset
alpha "$PKG"
echo 1.2.0 >>"$(reg "$PKG")/versions"
echo 1.2.0 >"$(reg "$PKG")/tag-latest"
"$CLEANUP" "$PKG" <<<111111 >"$WORK/log" 2>&1
check "leaves latest on a release" test "$(cat "$(reg "$PKG")/tag-latest")" = 1.2.0
check "still removes a released package's placeholders" bash -c "[ ! -e '$(reg "$PKG")/tag-placeholder' ] && [ \"\$(cat '$(reg "$PKG")/versions')\" = \$'0.0.0-alpha-abc\\n1.2.0' ]"

reset
alpha "$PKG"
alpha "$OTHER"
echo 3 >"$WORK/otp-lifetime"
"$CLEANUP" "$PKG" "$OTHER" <<<$'111111\n222222\n333333' >"$WORK/log" 2>&1
check "cleans up several packages in one run" bash -c "$(declare -f reg cleaned); WORK='$WORK'; cleaned $PKG && cleaned $OTHER"
check "keeps an OTP while npm takes it, and asks again when npm turns it down" otps-are 111111 222222 333333

reset
alpha "$PKG"
r="$(reg "$OTHER")"
echo 0.0.0-0 >"$r/versions"
echo 0.0.0-0 >"$r/tag-placeholder"
"$CLEANUP" "$PKG" "$OTHER" <<<111111 >"$WORK/log" 2>&1 && st=0 || st=$?
check "refuses to clean up before an alpha, which would delete the package, before cleaning any" bash -c "[ $st -ne 0 ] && [ ! -s '$WORK/otps' ]"

reset
alpha "$PKG"
alpha "$OTHER"
echo "$OTHER" >"$WORK/fail-at"
"$CLEANUP" "$PKG" "$OTHER" <<<111111 >"$WORK/log" 2>&1 && st=0 || st=$?
check "stops on any other npm failure, naming what is left" bash -c "[ $st -ne 0 ] && grep -q 'not cleaned up: $OTHER\$' '$WORK/log'"
check "stops at the dist-tag that failed" bash -c "! grep -qE '^(dist-tag rm|unpublish) $OTHER' '$WORK/calls'"

[ "$FAILED" -eq 0 ] || { echo "$FAILED failed" >&2; exit 1; }
echo "all passed"

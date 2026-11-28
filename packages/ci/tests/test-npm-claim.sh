#!/usr/bin/env bash
# Tests `.github/scripts/npm-claim.sh` and `npm-claim-cleanup.sh`, which claim
# a new npm package for trusted publishing and then remove the placeholder,
# against a stand-in `npm` that records its calls.
set -u

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
CLAIM="$ROOT/.github/scripts/npm-claim.sh"
CLEANUP="$ROOT/.github/scripts/npm-claim-cleanup.sh"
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

PKG=@domicile-desktop/example
OTHER=@domicile-desktop/other

# The stand-in registry: `$WORK/registry/<pkg>/versions` lists a package's
# versions, `$WORK/registry/<pkg>/tag-<name>` holds a dist-tag, with `/` in
# `<pkg>` as `_`. Every call is appended to `$WORK/calls`, and the OTP it ran
# with to `$WORK/otps`; a `publish` also records the manifest it packed. A
# write to the package named in `$WORK/expire-at` fails as npm does once the
# OTP has expired.
mkdir -p "$WORK/bin"
cat >"$WORK/bin/npm" <<'EOF'
#!/usr/bin/env bash
echo "$*" >>"$NPM_STAND_IN/calls"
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
  publish) pkg="$(jq -r .name package.json)" ;;
  dist-tag) pkg="$(name "$3")" ;;
  unpublish) pkg="$(name "$2")" ;;
esac
[ "$1" = view ] || echo "$1 ${NPM_CONFIG_OTP:-none}" >>"$NPM_STAND_IN/otps"
if [ "$1" != view ] && [ "$pkg" = "$(cat "$NPM_STAND_IN/expire-at" 2>/dev/null)" ]; then
  echo "npm error code EOTP" >&2
  exit 1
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
    cp package.json "$NPM_STAND_IN/published-${pkg//\//_}.json"
    jq -r .version package.json >>"$REG/versions"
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
  rm -rf "$WORK/registry" "$WORK/calls" "$WORK/otps" "$WORK"/published-*.json "$WORK/expire-at"
  mkdir -p "$WORK/registry"
  : >"$WORK/calls"
  : >"$WORK/otps"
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

# claim
reset
if "$CLAIM" "$PKG" >"$WORK/log" 2>&1; then
  ok "claims a package npm does not have"
else
  fail "claims a package npm does not have" "$(tail -5 "$WORK/log")"
fi
[ "$(jq -r '"\(.name) \(.version)"' "$WORK/published-${PKG//\//_}.json" 2>/dev/null)" = "$PKG 0.0.0-0" ] &&
  ok "publishes the placeholder $PKG@0.0.0-0" ||
  fail "publishes the placeholder $PKG@0.0.0-0" "$(cat "$WORK"/published-*.json 2>/dev/null)"
grep -qx 'publish --access public --tag placeholder' "$WORK/calls" &&
  ok "publishes it public, under the placeholder dist-tag" ||
  fail "publishes it public, under the placeholder dist-tag" "$(cat "$WORK/calls")"
grep -qx "trust github $PKG --repo cprussin/domicile --file publish-packages.yml --allow-publish --yes" "$WORK/calls" &&
  ok "names publish-packages.yml its trusted publisher" ||
  fail "names publish-packages.yml its trusted publisher" "$(cat "$WORK/calls")"

reset
if "$CLAIM" --otp 123456 "$PKG" "$OTHER" >"$WORK/log" 2>&1; then
  [ -s "$WORK/published-${PKG//\//_}.json" ] && [ -s "$WORK/published-${OTHER//\//_}.json" ] &&
    ok "claims several packages in one run" ||
    fail "claims several packages in one run" "$(cat "$WORK/calls")"
else
  fail "claims several packages in one run" "$(tail -5 "$WORK/log")"
fi
[ -s "$WORK/otps" ] && ! grep -qv ' 123456$' "$WORK/otps" &&
  ok "claims every package with the one --otp" ||
  fail "claims every package with the one --otp" "$(cat "$WORK/otps")"

reset
echo 0.0.0-alpha-abc >"$(reg "$OTHER")/versions"
if "$CLAIM" "$PKG" "$OTHER" >"$WORK/log" 2>&1; then
  fail "refuses a package npm already has" "it succeeded"
else
  ! grep -q '^publish' "$WORK/calls" &&
    ok "refuses a package npm already has, before claiming any" ||
    fail "refuses a package npm already has, before claiming any" "$(cat "$WORK/calls")"
fi

reset
if "$CLAIM" "$PKG" example >"$WORK/log" 2>&1; then
  fail "refuses a name outside @domicile-desktop" "it succeeded"
else
  ! grep -q '^publish' "$WORK/calls" &&
    ok "refuses a name outside @domicile-desktop, before claiming any" ||
    fail "refuses a name outside @domicile-desktop, before claiming any" "$(cat "$WORK/calls")"
fi

reset
if "$CLAIM" >"$WORK/log" 2>&1; then
  fail "refuses to run without a package" "it succeeded"
else
  grep -q usage "$WORK/log" &&
    ok "refuses to run without a package" ||
    fail "refuses to run without a package" "$(cat "$WORK/log")"
fi

reset
echo "$OTHER" >"$WORK/expire-at"
if "$CLAIM" --otp 123456 "$PKG" "$OTHER" >"$WORK/log" 2>&1; then
  fail "stops when the OTP expires, naming what is left" "it succeeded"
else
  grep -q "not claimed: $OTHER" "$WORK/log" && ! grep -q "not claimed:.*$PKG" "$WORK/log" &&
    ok "stops when the OTP expires, naming what is left" ||
    fail "stops when the OTP expires, naming what is left" "$(cat "$WORK/log")"
fi
! grep -q "^trust github $OTHER" "$WORK/calls" &&
  ok "stops at the publish that failed" ||
  fail "stops at the publish that failed" "$(cat "$WORK/calls")"

# cleanup
reset
alpha "$PKG"
if "$CLEANUP" "$PKG" >"$WORK/log" 2>&1; then
  ok "cleans up once CI has published an alpha"
else
  fail "cleans up once CI has published an alpha" "$(tail -5 "$WORK/log")"
fi
[ "$(cat "$(reg "$PKG")/tag-latest")" = 0.0.0-alpha-abc ] &&
  ok "points latest at the alpha on next, as the other packages have" ||
  fail "points latest at the alpha on next, as the other packages have" "$(cat "$(reg "$PKG")/tag-latest")"
[ ! -e "$(reg "$PKG")/tag-placeholder" ] &&
  ok "removes the placeholder dist-tag" ||
  fail "removes the placeholder dist-tag" "$(cat "$WORK/calls")"
[ "$(cat "$(reg "$PKG")/versions")" = 0.0.0-alpha-abc ] &&
  ok "unpublishes the placeholder and the 0.0.0-stage npm made with it" ||
  fail "unpublishes the placeholder and the 0.0.0-stage npm made with it" "$(cat "$(reg "$PKG")/versions")"
: >"$WORK/calls"
if "$CLEANUP" "$PKG" >"$WORK/log" 2>&1; then
  ! grep -qE '^(unpublish|dist-tag rm)' "$WORK/calls" &&
    ok "runs again without touching what is already gone" ||
    fail "runs again without touching what is already gone" "$(cat "$WORK/calls")"
else
  fail "runs again without touching what is already gone" "$(tail -5 "$WORK/log")"
fi

reset
alpha "$PKG"
alpha "$OTHER"
if NPM_CONFIG_OTP=654321 "$CLEANUP" "$PKG" "$OTHER" >"$WORK/log" 2>&1; then
  [ "$(cat "$(reg "$PKG")/versions") $(cat "$(reg "$OTHER")/versions")" = "0.0.0-alpha-abc 0.0.0-alpha-abc" ] &&
    ok "cleans up several packages in one run" ||
    fail "cleans up several packages in one run" "$(cat "$WORK/calls")"
else
  fail "cleans up several packages in one run" "$(tail -5 "$WORK/log")"
fi
[ -s "$WORK/otps" ] && ! grep -qv ' 654321$' "$WORK/otps" &&
  ok "cleans up every package with the one NPM_CONFIG_OTP" ||
  fail "cleans up every package with the one NPM_CONFIG_OTP" "$(cat "$WORK/otps")"

reset
alpha "$PKG"
r="$(reg "$OTHER")"
echo 0.0.0-0 >"$r/versions"
echo 0.0.0-0 >"$r/tag-latest"
echo 0.0.0-0 >"$r/tag-placeholder"
if "$CLEANUP" "$PKG" "$OTHER" >"$WORK/log" 2>&1; then
  fail "refuses to clean up before an alpha, which would delete the package" "it succeeded"
else
  ! grep -qE '^(unpublish|dist-tag)' "$WORK/calls" &&
    ok "refuses to clean up before an alpha, which would delete the package, before cleaning any" ||
    fail "refuses to clean up before an alpha, which would delete the package, before cleaning any" "$(cat "$WORK/calls")"
fi

reset
alpha "$PKG"
alpha "$OTHER"
echo "$OTHER" >"$WORK/expire-at"
if "$CLEANUP" --otp 123456 "$PKG" "$OTHER" >"$WORK/log" 2>&1; then
  fail "stops when the OTP expires, naming what is left" "it succeeded"
else
  grep -q "not cleaned up: $OTHER" "$WORK/log" && ! grep -q "not cleaned up:.*$PKG" "$WORK/log" &&
    ok "stops when the OTP expires, naming what is left" ||
    fail "stops when the OTP expires, naming what is left" "$(cat "$WORK/log")"
fi
! grep -qE "^(dist-tag rm|unpublish) $OTHER" "$WORK/calls" &&
  ok "stops at the dist-tag that failed" ||
  fail "stops at the dist-tag that failed" "$(cat "$WORK/calls")"

[ "$FAILED" -eq 0 ] || { echo "$FAILED failed" >&2; exit 1; }
echo "all passed"

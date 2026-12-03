#!/usr/bin/env bash
# Tests `bin/npm-trust-env.sh`, which makes publish-packages.yml in the
# `publish` environment each package's only npm trusted publisher, against a
# stand-in `npm` that records its calls.
set -u

SCRIPT="$(cd "$(dirname "$0")/../bin" && pwd)/npm-trust-env.sh"
[ -x "$SCRIPT" ] || { echo "no $SCRIPT" >&2; exit 1; }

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

PKG=@domicile-desktop/example
OTHER=@domicile-desktop/other

# The stand-in registry: `$WORK/trust/<pkg>` holds a package's trusted
# publishers as JSON lines, with `/` in `<pkg>` as `_`. Every call is appended
# to `$WORK/calls`, and each call's OTP to `$WORK/otps`. A call fails with
# EOTP without an OTP, or with one in `$WORK/expired`. With `$WORK/deaf`,
# adding a trusted publisher does nothing.
mkdir -p "$WORK/bin"
cat >"$WORK/bin/npm" <<'EOF'
#!/usr/bin/env bash
echo "$*" >>"$NPM_STAND_IN/calls"
case "$1" in
  whoami) echo cprussin; exit 0 ;;
esac
[ -t 0 ] && { echo "stand-in npm: stdin is a terminal" >&2; exit 1; }
otp="${NPM_CONFIG_OTP:-}"
echo "${otp:-none}" >>"$NPM_STAND_IN/otps"
if [ -z "$otp" ] || grep -qxF "$otp" "$NPM_STAND_IN/expired" 2>/dev/null; then
  echo "npm error code EOTP" >&2
  exit 1
fi
[ "$1" = trust ] || exit 1
file="$NPM_STAND_IN/trust/${3//\//_}"
touch "$file"
case "$2" in
  list) cat "$file" ;;
  revoke) id="${4#--id=}"; jq -c --arg id "$id" 'select(.id != $id)' "$file" >"$file.new"; mv "$file.new" "$file" ;;
  github)
    [ -e "$NPM_STAND_IN/deaf" ] && exit 0
    shift 3
    env=
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --repo) repo="$2"; shift ;;
        --file) wf="$2"; shift ;;
        --env) env="$2"; shift ;;
      esac
      shift
    done
    jq -nc --arg id "new-$RANDOM" --arg repo "$repo" --arg file "$wf" --arg env "$env" \
      '{id: $id, type: "github", repository: $repo, file: $file} + (if $env == "" then {} else {environment: $env} end)' >>"$file"
    ;;
esac
EOF
chmod +x "$WORK/bin/npm"
export NPM_STAND_IN="$WORK" PATH="$WORK/bin:$PATH"
unset NPM_CONFIG_OTP npm_config_otp NPM_OTP_COMMAND NPM_TRUST_PACKAGES

reset() {
  rm -rf "$WORK/trust" "$WORK/expired" "$WORK/deaf" "$WORK/codes" "$WORK/next"
  mkdir -p "$WORK/trust"
  : >"$WORK/calls"
  : >"$WORK/otps"
}
trust() { echo "$2" >>"$WORK/trust/${1//\//_}"; }
OLD='{"id":"old","type":"github","repository":"cprussin/domicile","file":"publish-packages.yml"}'
RIGHT='{"id":"right","type":"github","repository":"cprussin/domicile","file":"publish-packages.yml","environment":"publish"}'
# shellcheck disable=SC2329 # called through check
only-right() {
  jq -se 'length == 1 and (.[0] | .environment == "publish" and .file == "publish-packages.yml" and .repository == "cprussin/domicile")' \
    "$WORK/trust/${1//\//_}" >/dev/null
}

reset
trust "$PKG" "$OLD"
"$SCRIPT" "$PKG" <<<111111 >"$WORK/log" 2>&1
check "replaces a trusted publisher without the environment" only-right "$PKG"
check "revokes the old one before adding" bash -c "grep -n '' '$WORK/calls' | grep -E 'revoke|github' | head -1 | grep -q 'revoke $PKG --id=old'"
check "adds publish-packages.yml in publish" grep -qx "trust github $PKG --repo cprussin/domicile --file publish-packages.yml --env publish --allow-publish --yes" "$WORK/calls"

reset
trust "$PKG" "$RIGHT"
"$SCRIPT" "$PKG" <<<111111 >"$WORK/log" 2>&1
check "skips a package already set" bash -c "! grep -qE 'revoke|github' '$WORK/calls' && grep -q 'already' '$WORK/log'"

reset
trust "$PKG" "$RIGHT"
trust "$PKG" "$OLD"
"$SCRIPT" "$PKG" <<<111111 >"$WORK/log" 2>&1
check "leaves only the one, revoking every other" only-right "$PKG"

reset
trust "$PKG" "$OLD"
trust "$OTHER" "$OLD"
printf '111111\n111111\n222222\n' >"$WORK/codes"
export NPM_OTP_COMMAND="code=\$(head -1 '$WORK/codes'); [ \"\$(wc -l <'$WORK/codes')\" -gt 1 ] && sed -i 1d '$WORK/codes'; echo \"\$code\"" NPM_OTP_WAIT=0
# Expire the first code after three calls.
cat >"$WORK/bin/expire" <<EOF
#!/usr/bin/env bash
[ "\$(wc -l <'$WORK/calls')" -ge 4 ] && echo 111111 >'$WORK/expired'
exec "$WORK/bin/npm-real" "\$@"
EOF
mv "$WORK/bin/npm" "$WORK/bin/npm-real"
mv "$WORK/bin/expire" "$WORK/bin/npm"
chmod +x "$WORK/bin/npm"
"$SCRIPT" "$PKG" "$OTHER" </dev/null >"$WORK/log" 2>&1
check "with NPM_OTP_COMMAND, asks nothing" bash -c "! grep -q 'one-time code:' '$WORK/log'"
check "and waits past a turned-down code for the next" bash -c "grep -qx 222222 '$WORK/otps'"
check "doing every package" bash -c "$(declare -f only-right); WORK='$WORK'; only-right $PKG && only-right $OTHER"
mv "$WORK/bin/npm-real" "$WORK/bin/npm"
unset NPM_OTP_COMMAND NPM_OTP_WAIT

reset
trust "$PKG" "$OLD"
touch "$WORK/deaf"
"$SCRIPT" "$PKG" <<<111111 >"$WORK/log" 2>&1 && st=0 || st=$?
check "fails when npm doesn't show the new one after" bash -c "[ $st -ne 0 ] && grep -q 'not done: $PKG' '$WORK/log'"

reset
"$SCRIPT" "$PKG" example <<<111111 >"$WORK/log" 2>&1 && st=0 || st=$?
check "refuses a name outside @domicile-desktop, before changing any" bash -c "[ $st -ne 0 ] && ! grep -q '^trust' '$WORK/calls'"

reset
NPM_TRUST_PACKAGES="$PKG $OTHER" "$SCRIPT" <<<111111 >"$WORK/log" 2>&1
check "with no package given, does those it was built with" bash -c "$(declare -f only-right); WORK='$WORK'; only-right $PKG && only-right $OTHER"

reset
"$SCRIPT" <<<111111 >"$WORK/log" 2>&1
check "or, from the tree, every published package" grep -qx 'trust list @domicile-desktop/sdk --json' "$WORK/calls"

exit "$FAILED"

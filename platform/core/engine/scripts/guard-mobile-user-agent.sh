#!/usr/bin/env bash
# Checks that `--use-mobile-user-agent` tells sites the device is a phone:
# "Mobile" in the User-Agent and `navigator.userAgentData.mobile`, so
# `Sec-CH-UA-Mobile: ?1`.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-mobile-user-agent.sh /build/chromium/src
#
# Chromium reads the switch only on Android and iOS, so a Linux phone gets
# sites' desktop pages. Patch 0321 reads it on Linux too. Its control is in the
# same run: the platform the page sees must still be `Linux`.
#
# Headless, with no compositor or client.
set -u

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=platform/core/engine/scripts/lib-annotate.sh
. "$SCRIPTS/lib-annotate.sh"
# shellcheck source=platform/core/engine/scripts/lib-profile.sh
. "$SCRIPTS/lib-profile.sh"
# shellcheck source=platform/core/engine/scripts/lib-broker.sh
. "$SCRIPTS/lib-broker.sh"

CHROMIUM="${1:-}"
if [ -z "$CHROMIUM" ]; then
  annotate "guard-mobile-user-agent: no path to chromium/src was given"
  exit 1
fi

OUT="${OUT:-out/Domicile}"
# Not any other guard's paths: CI runs the guards in one job.
BROKER="${BROKER:-/tmp/domicile-mobile-user-agent-broker}"
PROFILE="${PROFILE:-/tmp/domicile-mobile-user-agent-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-mobile-user-agent-engine.log}"
FOR_SECONDS="${FOR_SECONDS:-60}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-mobile-user-agent: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}

fresh_broker
rm -rf "$PROFILE"; mkdir -p "$PROFILE"

rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --use-mobile-user-agent \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-mobile-user-agent.js" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

# No early exit when it never comes: the verdict below says why, with the
# engine's log.
for _ in $(seq 1 $((FOR_SECONDS * 4))); do
  grep -qF "GUARD ua " "$ENGINE_LOG" 2>/dev/null && break
  sleep 0.25
done

# The closing quote is Chromium's and keeps each match on the message: see
# guard-windows-state.sh.
MEASURED=$(grep -oE '"GUARD ua [^"]*"' "$ENGINE_LOG" | head -1)

case "$MEASURED" in
'"GUARD ua mobile=true platform=Linux agent=Mobile"')
  FAILURE=""
  ;;
"")
  FAILURE="the shell never ran, or ran and never said so: DomicileShell did not run the module, or the module was refused"
  ;;
*'platform=Linux'*)
  FAILURE="--use-mobile-user-agent does not make the engine a phone ($MEASURED): patch 0321 is missing, so a Linux phone gets sites' desktop pages"
  ;;
*)
  FAILURE="the control failed ($MEASURED): the page does not see the Linux platform"
  ;;
esac

echo "page: $MEASURED"

if [ -n "$FAILURE" ]; then
  annotate_from "guard-mobile-user-agent: $FAILURE" "$ENGINE_LOG"
  echo "guard-mobile-user-agent: $FAILURE" >&2
  echo "the engine said:" >&2
  tail -40 "$ENGINE_LOG" >&2
  exit 1
fi
echo "PASS: --use-mobile-user-agent tells sites the device is a phone, on Linux"

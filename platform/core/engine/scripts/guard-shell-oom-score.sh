#!/usr/bin/env bash
# Under low memory the kernel kills every page before the shell: the shell's
# renderer has the browser's own oom_score_adj, and a page's renderer keeps
# Chrome's 300.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-shell-oom-score.sh /build/chromium/src
#
# Headless. The shell shows one <webview> (guard-shell-oom-score.js), so a
# page's renderer runs beside the shell's. It reads each renderer's
# /proc/<pid>/oom_score_adj, then SIGKILLs the renderer at the browser's score:
# the engine dying with the shell's FATAL line proves that renderer was the
# shell's.
#
# Why: Chrome launches every renderer at 300. The shell's is usually the
# biggest, so the kernel's OOM killer (or earlyoom) picked it first, and a dead
# shell ends the engine. Patch 0346 has SadTabHelper hand each committed page
# to `domicile::KeepTheShellAliveUnderLowMemory`.
#
# Asserted:
#
#   both pages ran              or nothing was set up
#   one renderer                is at the browser's score, every other at 300
#   killing it                  ends the engine with the shell's FATAL line
#
# Control: NEGATIVE=1 kills every renderer at 300 instead. The engine must
# still be running, with no FATAL line, so the score marks the shell's
# renderer and no page's.
set -u

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=platform/core/engine/scripts/lib-annotate.sh
. "$SCRIPTS/lib-annotate.sh"
# shellcheck source=platform/core/engine/scripts/lib-control-budget.sh
. "$SCRIPTS/lib-control-budget.sh"
# shellcheck source=platform/core/engine/scripts/lib-last-words.sh
. "$SCRIPTS/lib-last-words.sh"
# shellcheck source=platform/core/engine/scripts/lib-profile.sh
. "$SCRIPTS/lib-profile.sh"
# shellcheck source=platform/core/engine/scripts/lib-broker.sh
. "$SCRIPTS/lib-broker.sh"

CHROMIUM="${1:-}"
if [ -z "$CHROMIUM" ]; then
  annotate "guard-shell-oom-score: no path to chromium/src was given"
  exit 1
fi

# NEGATIVE=1 kills the pages' renderers. See the header.
NEGATIVE="${NEGATIVE:-0}"
MODE="shell"
[ "$NEGATIVE" = "1" ] && MODE="pages"

OUT="${OUT:-out/Domicile}"
WHICH=""
[ "$NEGATIVE" = "1" ] && WHICH="-negative"
BROKER="${BROKER:-/tmp/domicile-shell-oom-score$WHICH-broker}"
PROFILE="${PROFILE:-/tmp/domicile-shell-oom-score$WHICH-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-shell-oom-score$WHICH-engine.log}"
FOR_SECONDS="${FOR_SECONDS:-90}"

# What Chrome gives every renderer it launches (content::kLowestRendererOomScore).
PAGE_SCORE=300
# The engine's last line for a killed shell. See ShellDeathMessage.
FATAL_LINE="the Domicile shell's renderer died (killed, exit code"
BUG_LINE="This is a bug in Domicile"

ENGINE=""
cleanup() {
  [ -n "$ENGINE" ] && kill "$ENGINE" 2>/dev/null
  remove_profile "$PROFILE"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-shell-oom-score: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}

fresh_broker; rm -rf "$PROFILE"; mkdir -p "$PROFILE"

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -aqF -- "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# $1's parent, from /proc/$1/stat: the field after the name in parentheses.
parent_of() { # $1 pid
  sed 's/.*) //' "/proc/$1/stat" 2>/dev/null | cut -d' ' -f2
}

# Whether $1 runs under the engine, at any depth: renderers are the zygote's
# children.
under_the_engine() { # $1 pid
  local at="$1"
  while [ -n "$at" ] && [ "$at" -gt 1 ]; do
    at="$(parent_of "$at")"
    [ "$at" = "$ENGINE" ] && return 0
  done
  return 1
}

# "<score> <pid>" for each of the engine's renderers.
renderer_scores() {
  local dir pid
  for dir in /proc/[0-9]*; do
    pid="${dir#/proc/}"
    tr '\0' ' ' <"$dir/cmdline" 2>/dev/null | grep -qF -- "--type=renderer" ||
      continue
    under_the_engine "$pid" || continue
    echo "$(cat "$dir/oom_score_adj" 2>/dev/null) $pid"
  done
}

rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --window-size=800,600 \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-shell-oom-score.js" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
ENGINE=$!

TRIES=$((FOR_SECONDS * 4))
SAW_PAGES=0
wait_for_line "$TRIES" "GUARD shell-loaded" "$ENGINE_LOG" &&
  wait_for_line "$TRIES" "GUARD page-loaded" "$ENGINE_LOG" && SAW_PAGES=1

BROWSER_SCORE="$(cat "/proc/$ENGINE/oom_score_adj" 2>/dev/null)"
# The shell never goes below 0, which Chrome's setter refuses.
[ -n "$BROWSER_SCORE" ] && [ "$BROWSER_SCORE" -lt 0 ] && BROWSER_SCORE=0
# The score is written on a pool thread after the shell's page commits, and a
# renderer the zygote just forked has the browser's score until Chrome writes
# 300. So read until one renderer has the browser's score and a second read,
# half a second later, finds the same.
SHIELDED=""
SCORES=""
LAST=""
LOOPS="$((FOR_SECONDS * 2))"
# Nothing to wait for when nothing ran or the browser is at a page's score:
# the verdict below says which.
{ [ "$SAW_PAGES" = 1 ] && [ "$BROWSER_SCORE" != "$PAGE_SCORE" ]; } || LOOPS=1
for _ in $(seq 1 "$LOOPS"); do
  SCORES="$(renderer_scores | sort)"
  SHIELDED="$(awk -v s="$BROWSER_SCORE" '$1 == s { print $2 }' <<<"$SCORES")"
  [ "$(wc -w <<<"$SHIELDED")" = "1" ] && [ "$SCORES" = "$LAST" ] && break
  LAST="$SCORES"
  sleep 0.5
done
echo "browser at $BROWSER_SCORE; renderers (score pid):"
echo "$SCORES"

# One renderer at the browser's score, and every other at a page's.
ONE_SHIELDED=0
[ -n "$BROWSER_SCORE" ] && [ "$BROWSER_SCORE" != "$PAGE_SCORE" ] &&
  [ "$(wc -w <<<"$SHIELDED")" = "1" ] && ONE_SHIELDED=1
PAGES="$(awk -v s="$PAGE_SCORE" '$1 == s { print $2 }' <<<"$SCORES")"
OTHERS_AT_300=0
[ -n "$PAGES" ] &&
  [ "$(awk -v a="$BROWSER_SCORE" -v b="$PAGE_SCORE" '$1 != a && $1 != b' <<<"$SCORES" | wc -l)" = "0" ] &&
  OTHERS_AT_300=1

if [ "$MODE" = "shell" ]; then
  # Nothing to kill fails below; waiting for a death would only take longer.
  LOOKS=0
  [ "$ONE_SHIELDED" = "1" ] && kill -9 "$SHIELDED" && LOOKS="$FOR_SECONDS"
else
  # shellcheck disable=SC2086 # one pid per word
  [ -n "$PAGES" ] && kill -9 $PAGES
  # The control waits for a death that must not come. See
  # lib-control-budget.sh.
  LOOKS="$(budget_for shell-oom-score "$FOR_SECONDS")"
fi

# Whether the engine is gone, polled each second.
WAITED=0
for _ in $(seq 1 "$LOOKS"); do
  kill -0 "$ENGINE" 2>/dev/null || break
  sleep 1
  WAITED=$((WAITED + 1))
done

DIED=0
STATUS="running"
if ! kill -0 "$ENGINE" 2>/dev/null; then
  wait "$ENGINE"
  STATUS=$?
  ENGINE=""
  [ "$STATUS" -ne 0 ] && DIED=1
fi
FATAL=0
grep -aF -- "$FATAL_LINE" "$ENGINE_LOG" 2>/dev/null | grep -aqF -- "$BUG_LINE" &&
  FATAL=1

if [ "$MODE" = "shell" ] && [ "$DIED" = "1" ]; then
  budget_note shell-oom-score "$WAITED"
fi

MEASURED="$MODE $SAW_PAGES $ONE_SHIELDED $OTHERS_AT_300 $DIED $FATAL"
echo
echo "measured: $MEASURED (engine $STATUS)"
echo "  (mode pages one-at-browser's-score others-at-300 died fatal)"

FAILURE=""
PASSED=""
case "$MEASURED" in
"shell 1 1 1 1 1")
  PASSED="the shell's renderer had the browser's score ($BROWSER_SCORE), \
every page's had $PAGE_SCORE, and killing the one at the browser's score \
ended the engine with the shell's FATAL line"
  ;;
"pages 1 1 1 0 0")
  PASSED="the control is sharp: killing every renderer at $PAGE_SCORE left \
the engine running with no FATAL line, so the browser's score marks the \
shell's renderer and no page's"
  ;;
*" 0 "?" "?" "?" "?)
  FAILURE="the shell or its <webview>'s page never ran, so nothing here was \
set up: the module did not load or threw, or the guest never loaded, and the \
engine log has its console"
  ;;
*" 1 0 "?" "?" "?)
  if [ "$BROWSER_SCORE" = "$PAGE_SCORE" ]; then
    FAILURE="the engine itself runs at $PAGE_SCORE, a page's score, so this \
guard cannot tell the shell's renderer from a page's: run it from a shell \
below $PAGE_SCORE"
  else
    FAILURE="NO RENDERER, OR MORE THAN ONE, HAD THE BROWSER'S SCORE \
($BROWSER_SCORE): SadTabHelper did not hand the shell's page to \
KeepTheShellAliveUnderLowMemory (patch 0346), or the write failed (the \
engine log says why), or a page's renderer was raised too"
  fi
  ;;
*" 1 1 0 "?" "?)
  FAILURE="a renderer had neither the browser's score nor a page's \
($PAGE_SCORE), or no page's renderer was found"
  ;;
"shell 1 1 1 0 "?)
  FAILURE="THE RENDERER AT THE BROWSER'S SCORE WAS KILLED AND THE ENGINE KEPT \
RUNNING: it was not the shell's, so the score went to a page"
  ;;
"shell 1 1 1 1 0")
  FAILURE="the engine died, but not with the shell's FATAL line: it died of \
something else, or ShellDeathMessage no longer says what this guard reads \
($FATAL_LINE ... $BUG_LINE)"
  ;;
"pages 1 1 1 1 "?)
  FAILURE="the engine died when only pages' renderers were killed (status \
$STATUS), so a page had the shell's renderer, or this guard cannot tell \
the shell's death from any other"
  ;;
*)
  FAILURE="there is no measurement here this guard can place ($MEASURED)"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate_from "guard-shell-oom-score: $FAILURE" "$ENGINE_LOG"
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
exit 1

#!/usr/bin/env bash
# A machine-wide lock for timed guards, so they measure the engine and not
# other jobs.
#
#   .github/scripts/engine-render-node-lock.sh take <owner>
#   .github/scripts/engine-render-node-lock.sh quiet <owner>
#   .github/scripts/engine-render-node-lock.sh noisy <owner> -- <command...>
#   .github/scripts/engine-render-node-lock.sh drop <owner>
#   .github/scripts/engine-render-node-lock.sh wanted <owner>
#
# `quiet` is `take` for a guard that times something. `noisy` wraps a compile
# or guard that loads the machine.
#
# `crux` runs two CI jobs at once. A Chromium compile on one runner skews
# `guard-latency.sh` on the other even without touching the GPU, so the lock
# covers the whole machine. It is taken only around timed steps and
# `pinned-engine.yml`'s guard; pixel comparisons do not need it.
#
# Unlike engine-tree-lock.sh, this waits instead of failing: the holder runs on
# another runner, so it can always finish. A canceled run does not leak it: the
# lock is a flock (crux-lock-lib.sh), freed when its holder's job ends.
#
# The pull request runners run as a user of their own, and share the lock and
# its notes with the trusted ones through crux-lock-lib.sh: each user writes
# only in its own directory and reads the other's as untrusted text.
set -u

usage() {
  echo "usage: $(basename "$0") <take|quiet|drop|who|wanted> <owner>" >&2
  echo "       $(basename "$0") noisy <owner> -- <command...>" >&2
  exit 2
}

action="${1:-}"
owner="${2:-}"
[ -n "$action" ] || usage

# A file root made, shared by both CI users (see crux-lock-lib.sh). Override
# for tests.
LOCK="${DOMICILE_RENDER_NODE_LOCK:-/build/locks/render-node}"
# shellcheck source=crux-lock-lib.sh
. "$(cd "$(dirname "$0")" && pwd)/crux-lock-lib.sh"

# How long to wait for the lock. The longest guarded step takes about 65s.
MAX_WAIT="${DOMICILE_RENDER_NODE_MAX_WAIT:-1200}"

# `noisy` registers a file in its writer's notes and `quiet` waits until no
# writer has a live one. Each registration refreshes its mtime every
# NOISE_BEAT seconds and is dead after NOISE_STALE without one. Not a pid,
# because the runner units do not see each other's processes. A user clears
# only its own dead registrations; another user's are just not counted.
NOISE_BEAT="${DOMICILE_RENDER_NODE_NOISE_BEAT:-10}"
NOISE_STALE="${DOMICILE_RENDER_NODE_NOISE_STALE:-120}"

# How long a measurement waits for quiet before skipping.
QUIET_WAIT="${DOMICILE_RENDER_NODE_QUIET_WAIT:-1800}"
POLL="${DOMICILE_RENDER_NODE_POLL:-5}"

# Each waiting measurement refreshes a note every poll, so a pausable build
# (engine-yielding-build.sh) can check `wanted`. Notes older than FRESH seconds
# are ignored, since a killed waiter cannot remove its note.
FRESH="${DOMICILE_RENDER_NODE_FRESH:-60}"

now() { date +%s; }

# A waiter's note, named by a hash because an owner name is free text.
note() { echo "$MINE/$LOCK_NAME.waiting.$(key "$1")"; }

# Print the owner of each fresh note other than <owner>'s, in yield_dirs.
waiters() {
  local dir waiter
  while IFS= read -r dir; do
    fresh_notes "$dir" "$LOCK_NAME.waiting" "$FRESH" |
      while IFS= read -r waiter; do
        [ "$waiter" = "$(note "$1")" ] || note_read "$waiter" 1
      done
  done < <(yield_dirs)
}

# Print who is registered as noisy, one per line, every user's. A
# registration is a file, <lock>.noise.<id>, holding its owner, and is alive
# while its heartbeat keeps its mtime within NOISE_STALE. Dead ones of this
# writer's are cleared; another's, dead or dated in the future, are only left
# out.
live_noise() {
  local dir reg who
  while IFS= read -r reg; do
    who="$(note_read "$reg" 1)"
    echo "::warning::'${who:-someone}' registered noise and has not said it is alive for ${NOISE_STALE}s or more; clearing $reg" >&2
    rm -f "$reg"
  done < <(find "$MINE" -maxdepth 1 -type f -name "$LOCK_NAME.noise.*" ! -newermt "-$NOISE_STALE seconds" 2>/dev/null)
  while IFS= read -r dir; do
    while IFS= read -r reg; do
      who="$(note_read "$reg" 1)"
      printf '%s\n' "${who:-someone who did not write their name down}"
    done < <(fresh_notes "$dir" "$LOCK_NAME.noise" "$NOISE_STALE")
  done < <(note_dirs)
}

case "$action" in
  take)
    [ -n "$owner" ] || usage
    lock_ready || exit 1
    waited=0
    while :; do
      if lock_try "$owner"; then
        if [ "$waited" -gt 0 ]; then
          echo "took the render node as '$owner' after ${waited}s"
        else
          echo "took the render node as '$owner'"
        fi
        exit 0
      fi
      if [ "$waited" -ge "$MAX_WAIT" ]; then
        {
          echo "::error::the render node is still held by '$(lock_holder)' after ${waited}s, so this step will not run beside it"
          echo
          echo "It exists because this machine runs several jobs at once and one"
          echo "of the guards times what a keystroke costs to reach a pixel. A"
          echo "second job on the card is indistinguishable from the regression"
          echo "that guard is there to catch."
          echo
          echo "The lock frees itself when its holder's job ends, so its holder"
          echo "is still running."
        } >&2
        exit 1
      fi
      sleep 5
      waited=$((waited + 5))
    done
    ;;
  quiet)
    [ -n "$owner" ] || usage
    lock_ready || exit 1
    waited=0
    said=""
    waiting="$(note "$owner")"
    trap 'rm -f "$waiting"' EXIT
    while :; do
      noise="$(live_noise)"
      if [ -z "$noise" ] && lock_try "$owner"; then
        # A compile may have registered between the look and the claim.
        noise="$(live_noise)"
        if [ -z "$noise" ]; then
          echo "took the render node as '$owner' after ${waited}s, with nothing else compiling or running guards here"
          exit 0
        fi
        lock_release "$owner"
      fi
      what="${noise:-the render node, held by '$(lock_holder)'}"
      echo "$owner" >"$waiting"
      what="$(printf '%s\n' "$what" | paste -sd, - | sed 's/,/, /g')"
      [ "$what" = "$said" ] || {
        echo "waiting up to ${QUIET_WAIT}s for a quiet machine: $what"
        said="$what"
      }
      if [ "$waited" -ge "$QUIET_WAIT" ]; then
        echo "SKIP: the machine was never quiet enough to time anything on (${waited}s): $what"
        {
          echo "::notice::'$owner' timed nothing: after ${waited}s this machine still had $what"
          echo "A measurement taken beside a compile or another run's guards"
          echo "measures the machine, not the pipeline. Re-run this once it is quiet."
        } >&2
        exit 77
      fi
      sleep "$POLL"
      waited=$((waited + POLL))
    done
    ;;
  noisy)
    [ -n "$owner" ] && [ "${3:-}" = "--" ] && [ "$#" -ge 4 ] || usage
    shift 3
    lock_ready || exit 1
    waited=0
    said=""
    while :; do
      if ! lock_held; then
        staged="$(mktemp "$MINE/.new.$LOCK_NAME.noise.XXXXXX")" || exit 1
        printf '%s\n' "$owner" >"$staged"
        reg="$MINE/$LOCK_NAME.noise.${staged##*/.new."$LOCK_NAME".noise.}"
        mv "$staged" "$reg" || exit 1
        # Registered first and looked again, so a measurement that took the
        # card in between is seen.
        lock_held || break
        rm -f "$reg"
      fi
      [ "$(lock_holder)" = "$said" ] || {
        said="$(lock_holder)"
        echo "waiting up to ${MAX_WAIT}s for '$said' to finish with the render node before '$owner' starts"
      }
      if [ "$waited" -ge "$MAX_WAIT" ]; then
        echo "::error::'$owner' will not start beside '$(lock_holder)', which has held the render node for ${waited}s" >&2
        exit 1
      fi
      sleep "$POLL"
      waited=$((waited + POLL))
    done
    me=$$
    # `touch -c`: killing the heartbeat leaves a running touch behind, and one
    # that ran after the cleanup would register noise nothing is making.
    ( while kill -0 "$me" 2>/dev/null && [ -f "$reg" ]; do
        touch -c "$reg"
        sleep "$NOISE_BEAT"
      done
      rm -f "$reg"
    ) </dev/null >/dev/null 2>&1 &
    beat=$!
    trap 'kill "$beat" 2>/dev/null; rm -f "$reg"' EXIT
    trap 'exit 143' TERM
    trap 'exit 130' INT
    "$@"
    exit
    ;;
  wanted)
    [ -n "$owner" ] || usage
    others="$(waiters "$owner")"
    [ -n "$others" ] || { echo "nobody is waiting for a quiet machine"; exit 1; }
    printf '%s\n' "$others" | sed "s/.*/waiting for a quiet machine: '&'/"
    ;;
  drop)
    [ -n "$owner" ] || usage
    if lock_release "$owner"; then
      echo "dropped the render node"
    else
      if [ -e "$LOCK" ] && lock_held; then
        echo "the render node is '$(lock_holder)'s, not '$owner's; leaving it alone"
      else
        echo "the render node was not locked"
      fi
    fi
    ;;
  who)
    if [ -e "$LOCK" ] && lock_held; then
      since="$(lock_since)"
      case "$since" in ('' | *[!0-9]*) age=unknown ;; (*) age=$(($(now) - since)) ;; esac
      echo "$(lock_holder) (${age}s)"
    else
      echo "nobody"
    fi
    ;;
  *) usage ;;
esac

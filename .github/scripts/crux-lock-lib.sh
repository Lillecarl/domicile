# Shared by engine-compile-slot.sh and engine-render-node-lock.sh: a machine
# lock two CI users take, and the notes beside it that each of them leaves.
#
# Two users run jobs on crux: the person, on the trusted runners that build
# main, and `domicile-sandbox`, on the ephemeral `crux-pr` runners that run
# pull requests' code (cprussin/dotfiles: config/machines/crux/domicile-ci.nix).
# Both must share the compile slot and the render node, and neither may be able
# to plant anything the other then writes through or prints. So:
#
# - EXCLUSION IS A flock(1) on a file root made (DOMICILE_LOCKS, /build/locks).
#   Taking a flock needs only read access, so neither user can create, remove
#   or replace it, and the kernel drops it when its holder dies -- so nothing
#   ever has to clear a lock a dead job left, and no user can leave one the
#   other cannot clear. The holder is a background process that keeps the file
#   open; `lock_release` ends it.
# - NOTES -- who holds it, who waits, who is compiling -- go in a directory of
#   the writer's own beside the lock, which the others can read and not write:
#   <locks>/<user>, or DOMICILE_LOCK_NOTES, which crux sets for each sandbox
#   runner to a directory of its own that is emptied every start, so nothing a
#   pull request leaves there outlives its job. A writer never writes, removes
#   or follows anything in another's.
# - ANOTHER'S NOTES COUNT ONLY WHILE PLAUSIBLY ALIVE: a timestamp in the future
#   or one that is not a number is a dead note, never an eternal one.
# - ANOTHER USER'S NOTE IS READ AS DATA from a file that may be hostile: never
#   through a link (the trusted job's log is public, and a link to a secret
#   would print it), capped, and with only printable characters kept.
#
# Sourced, not run. Callers set LOCK to the flock file before sourcing.

: "${LOCK:?set LOCK before sourcing crux-lock-lib.sh}"
NOTES="$(dirname "$LOCK")"
LOCK_NAME="$(basename "$LOCK")"
ME="$(id -un)"
MINE="${DOMICILE_LOCK_NOTES:-$NOTES/$ME}"
MINE="${MINE%/}"
# Only a directory beside the lock is one the others look in.
case "$MINE" in
  "$NOTES"/*/* | "$NOTES"/) echo "::error::DOMICILE_LOCK_NOTES must be a directory directly in $NOTES, not $MINE" >&2; exit 1 ;;
  "$NOTES"/*) ;;
  *) echo "::error::DOMICILE_LOCK_NOTES must be a directory directly in $NOTES, not $MINE" >&2; exit 1 ;;
esac

lock_ready() {
  # A missing lock file on crux means the dotfiles side is not deployed. Made
  # here only where this user may (tests, a person's own machine); on crux
  # /build/locks is root's and this fails loudly instead.
  [ -e "$LOCK" ] || : >>"$LOCK" || {
    echo "::error::$LOCK does not exist and could not be made; on crux it is made by cprussin/dotfiles' domicile-ci.nix" >&2
    return 1
  }
  mkdir -p "$MINE" || {
    echo "::error::$MINE does not exist and could not be made; on crux it is made by cprussin/dotfiles' domicile-ci.nix" >&2
    return 1
  }
}

# A file of another user's, as one line of plain text or nothing. Never
# through a link, and never blocking: the other user can swap a FIFO in
# between the test and the open, and a blocked open would hang this job.
#
# Only letters, digits, spaces and a few marks survive: what is read here is
# printed in a public log, and the runner reads `##[...]` anywhere in a line
# as a workflow command (setting an output, masking text, loading a problem
# matcher). No `#`, `[`, `]` or `:` gets through.
note_read() { # file [lines]
  [ -f "$1" ] && [ ! -L "$1" ] || return 0
  dd if="$1" iflag=nofollow,nonblock bs=512 count=1 status=none 2>/dev/null |
    LC_ALL=C tr -cd '\nA-Za-z0-9 ._,@+=/()-' | head -n "${2:-1}"
}

# The plain files <dir>/<kind>.* touched in the last <seconds> and not in the
# future, which only a hostile or broken writer leaves.
#
# EVERY NOTE IS A FILE DIRECTLY IN ITS WRITER'S DIRECTORY, never in a
# directory of its own below it. The writer's directory sits in one the
# writer cannot change, so its path can't be swapped; a directory inside it
# could be, between the listing and the read, for a link to a file only the
# reader can open -- and the read's O_NOFOLLOW covers only the last part of a
# path.
#
# Only names of plain characters: one line per name is what callers read, and
# a newline in a name would make them read a file named by its second line.
fresh_notes() { # dir kind seconds
  find "$1" -maxdepth 1 -type f -name "$2.*" ! -name '*.tmp' \
    ! -name '*[!A-Za-z0-9._-]*' \
    -newermt "-$3 seconds" ! -newermt "+5 seconds"
}

# Every user's notes directory: this one's and the others'. Links are skipped.
note_dirs() {
  local dir
  for dir in "$NOTES"/*/; do
    dir="${dir%/}"
    [ -d "$dir" ] && [ ! -L "$dir" ] && printf '%s\n' "$dir"
  done
}

# The notes directories whose waiters this writer steps aside for: its own
# user's, and on a sandbox runner (CRUX_SANDBOX=true) everyone's. A trusted
# job never yields to a pull request's notes: a pull request could keep a
# waiting note fresh forever and never take what it asked for, and the
# trusted build would sit idle until its timeout. Pull requests wait for
# main instead. DOMICILE_LOCK_UID stands in for this user's uid in tests.
yield_dirs() {
  local dir uid
  uid="${DOMICILE_LOCK_UID:-$(id -u)}"
  while IFS= read -r dir; do
    if [ "${CRUX_SANDBOX:-}" = true ] || [ "$(stat -c %u "$dir")" = "$uid" ]; then
      printf '%s\n' "$dir"
    fi
  done < <(note_dirs)
}

key() { printf '%s' "$1" | sha256sum | cut -d' ' -f1; }

held_file() { echo "$MINE/$LOCK_NAME.held.$(key "$1")"; }

# Whether anybody holds the lock. Asked by taking it for an instant, which a
# claimer polling beside it does not notice.
lock_held() {
  ! flock -n "$LOCK" true 2>/dev/null
}

# Takes the lock for `owner` without waiting. On success a background process
# holds it until `lock_release owner` or until it is killed: the runner ends
# a job's processes when the job ends, and an ephemeral runner's unit ends
# with them.
#
# The flock is held a moment before the holder note is written, so a taker
# counts as having it only once both are there (see `yield` in
# engine-compile-slot.sh).
lock_try() { # owner
  local held pid
  held="$(held_file "$1")"
  rm -f "$held.ok"
  (
    exec 9<"$LOCK" || exit 1
    flock -n 9 || exit 1
    : >"$held.ok"
    exec sleep 2147483647
  ) </dev/null >/dev/null 2>&1 &
  pid=$!
  while kill -0 "$pid" 2>/dev/null && [ ! -e "$held.ok" ]; do sleep 0.05; done
  if [ -e "$held.ok" ]; then
    rm -f "$held.ok"
    echo "$pid" >"$held"
    {
      printf '%s\n' "$1"
      date +%s
      echo "${RUNNER_NAME:-}"
      date -Is
    } >"$MINE/$LOCK_NAME.holder"
    return 0
  fi
  wait "$pid" 2>/dev/null
  return 1
}

# Whether `owner` holds the lock from here.
lock_mine() { # owner
  local pid
  pid="$(cat "$(held_file "$1")" 2>/dev/null)" || return 1
  case "$pid" in ('' | *[!0-9]*) return 1 ;; esac
  kill -0 "$pid" 2>/dev/null && lock_held
}

lock_release() { # owner
  local held pid
  held="$(held_file "$1")"
  pid="$(cat "$held" 2>/dev/null)" || return 1
  rm -f "$held" "$MINE/$LOCK_NAME.holder"
  case "$pid" in ('' | *[!0-9]*) return 1 ;; esac
  kill "$pid" 2>/dev/null || return 1
  # Gone before returning, so a `take` right after sees the lock free.
  while kill -0 "$pid" 2>/dev/null; do sleep 0.05; done
  return 0
}

# The newest holder note of any user: who, then since (epoch), then the human
# time. Only meaningful while lock_held.
lock_holder_note() {
  local dir file best="" best_since=-1 since
  while IFS= read -r dir; do
    file="$dir/$LOCK_NAME.holder"
    since="$(note_read "$file" 2 | sed -n 2p)"
    case "$since" in ('' | *[!0-9]*) continue ;; esac
    # Dated in the future is dead, as in fresh_notes: it must not name itself
    # the holder of a lock someone else holds.
    [ "$since" -le $(($(date +%s) + 5)) ] || continue
    [ "$since" -gt "$best_since" ] || continue
    best_since="$since"
    best="$file"
  done < <(note_dirs)
  [ -n "$best" ] || return 1
  note_read "$best" 1
  echo "$best_since"
  note_read "$best" 4 | sed -n 4p
}

lock_holder() {
  lock_holder_note | sed -n 1p | grep . || echo "someone who did not write their name down"
}

lock_since() {
  lock_holder_note | sed -n 2p
}

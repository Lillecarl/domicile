#!/usr/bin/env bash
# Tests `promote-stable.sh`, which moves `stable` to the newest main commit
# that runs the official engine.
#
# The official engine (PGO, ThinLTO, no DCHECKs) builds nightly, so after a
# fork change main runs the checked engine until that night's pin. `stable`
# moves only to commits whose official pin matches the checked pin's series.
#
# Uses real `git` against a local remote.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
PROMOTE="$ROOT/.github/scripts/promote-stable.sh"
PINNED="$ROOT/.github/scripts/engine-official-pinned.sh"
for f in "$PROMOTE" "$PINNED"; do
  [ -x "$f" ] || { echo "no $f" >&2; exit 1; }
done

command -v git >/dev/null 2>&1 || { echo "  SKIP: no git"; exit 77; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
expect() {
  local what="$1" want="$2" got="$3"
  if [ "$got" = "$want" ]; then
    printf '  ok    %s\n' "$what"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$what" "$want" "$got"
    FAILED=$((FAILED + 1))
  fi
}
contains() {
  local what="$1" needle="$2" hay="$3"
  case "$hay" in
    (*"$needle"*) printf '  ok    %s\n' "$what" ;;
    (*) printf '  FAIL  %s\n    expected to mention: %s\n    said: %s\n' \
          "$what" "$needle" "$hay"; FAILED=$((FAILED + 1)) ;;
  esac
}

CHECKED=platform/core/engine/engine-release.nix
OFFICIAL=platform/core/engine/engine-official.nix

# A repository with a bare remote and nothing on main yet.
setup() {
  rm -rf "$WORK/remote" "$WORK/repo"
  git init -q --bare "$WORK/remote"
  git init -q -b main "$WORK/repo"
  git -C "$WORK/repo" config user.email ci@domicile.invalid
  git -C "$WORK/repo" config user.name "domicile CI"
  git -C "$WORK/repo" config push.negotiate false
  git -C "$WORK/repo" remote add origin "$WORK/remote"
  mkdir -p "$WORK/repo/.github/scripts" "$WORK/repo/platform/core/engine"
  cp "$PROMOTE" "$PINNED" "$WORK/repo/.github/scripts/"
  # The tree's own series is whatever SERIES says, so a case can set it apart
  # from the pins.
  printf '#!/usr/bin/env bash\ncat platform/core/engine/SERIES\n' \
    >"$WORK/repo/.github/scripts/engine-series-stamp.sh"
  chmod +x "$WORK/repo/.github/scripts/engine-series-stamp.sh"
}

# A series: its letter, 64 times.
series() { printf "%0.s$1" $(seq 64); }

# The digest each official release's publish job uploaded, read from
# $WORK/releases instead of GitHub. Its hash is the one official_pin pins.
release() { # series, [sha256], [series its body names]
  local s="$1"
  local dir="$WORK/releases/cprussin/domicile-builds/releases/download/engine-official-s${s:0:12}"
  mkdir -p "$dir"
  printf '%s  domicile-engine-s%s-linux-x64.tar.zst\n' "${2:-$(printf '%0.s0' $(seq 64))}" "${s:0:12}" \
    >"$dir/domicile-engine-s${s:0:12}-linux-x64.tar.zst.sha256"
  # The release as GitHub's API answers, its body naming its full series.
  local api="$WORK/api/repos/cprussin/domicile-builds/releases/tags"
  mkdir -p "$api"
  printf '{\n  "tag_name": "engine-official-s%s",\n  "body": "- series identity: `%s`\\n"\n}\n' "${s:0:12}" "${3:-$s}" \
    >"$api/engine-official-s${s:0:12}"
}
for letter in a b c; do release "$(series "$letter")"; done

# engine-official.nix as update-engine-release.sh writes it, for a series,
# fetching `url` (by default the official release of that series).
official_pin() { # series, [url]
  local s="$1"
  local url="${2:-https://github.com/cprussin/domicile-builds/releases/download/engine-official-s${s:0:12}/domicile-engine-s${s:0:12}-linux-x64.tar.zst}"
  printf '# GENERATED\n{\n  identity = "%s";\n  commit = "%s";\n  url = "%s";\n  hash = "sha256-%s=";\n}\n' \
    "$s" "$(printf '%0.s1' $(seq 40))" "$url" "$(printf '%0.sA' $(seq 43))"
}

# Pushes a commit on main pinning these two series (letters; see `series`),
# then detaches the checkout as `actions/checkout` does. The tree's series is
# the checked pin's unless a third letter says otherwise; an official pin of
# `-` is the file on stdin instead.
merge() { # checked series, official series, [tree series]
  git -C "$WORK/repo" checkout -q main 2>/dev/null || true
  series "${3:-$1}" >"$WORK/repo/platform/core/engine/SERIES"
  if [ "${CHECKED_PIN:-}" != "" ]; then
    printf '%s' "$CHECKED_PIN" >"$WORK/repo/$CHECKED"
  else
    official_pin "$(series "$1")" "https://github.com/cprussin/domicile-builds/releases/download/engine-s$1/x.tar.zst" >"$WORK/repo/$CHECKED"
  fi
  if [ "$2" = - ]; then
    cat >"$WORK/repo/$OFFICIAL"
  else
    official_pin "$(series "$2")" >"$WORK/repo/$OFFICIAL"
  fi
  git -C "$WORK/repo" add -A
  git -C "$WORK/repo" commit -qm "checked $1, official $2" --allow-empty
  git -C "$WORK/repo" push -q origin main
  git -C "$WORK/repo" checkout -q --detach
  git -C "$WORK/repo" rev-parse HEAD
}

# `$WORK/output` is the step's `GITHUB_OUTPUT`, fresh for each run.
promote() {
  local out
  : >"$WORK/output"
  if out="$(cd "$WORK/repo" && GITHUB_OUTPUT="$WORK/output" \
      DOMICILE_RELEASES_BASE="file://$WORK/releases" DOMICILE_GITHUB_API="file://$WORK/api" \
      bash .github/scripts/promote-stable.sh 2>&1)"; then
    printf 'ok\n%s\n' "$out"
  else
    printf 'refused\n%s\n' "$out"
  fi
}
status() { printf '%s\n' "$1" | head -1; }
stable() { git -C "$WORK/remote" rev-parse -q --verify refs/heads/stable 2>/dev/null || echo missing; }
promoted() { sed -n 's/^promoted=//p' "$WORK/output"; }

echo "== a main that runs the official engine is stable =="

setup
tip="$(merge a a)"
out="$(promote)"
expect "the promotion succeeds" ok "$(status "$out")"
expect "and stable is made, at main" "$tip" "$(stable)"
expect "and the step says which commit it promoted" "$tip" "$(promoted)"

tip="$(merge a a)"
out="$(promote)"
expect "a later main of the same series succeeds" ok "$(status "$out")"
expect "and moves stable forward to it" "$tip" "$(stable)"

echo "== a main still running the checked engine is not =="

before="$(stable)"
merge b a >/dev/null
out="$(promote)"
expect "the promotion succeeds" ok "$(status "$out")"
contains "and says why it did nothing" "series bbbbbbbbbbbb" "$out"
expect "and leaves stable where it was" "$before" "$(stable)"
expect "and the step says it promoted nothing" "" "$(promoted)"

echo "== the night's pin brings stable up to main =="

tip="$(merge b b)"
out="$(promote)"
expect "the promotion succeeds" ok "$(status "$out")"
expect "and stable is main again" "$tip" "$(stable)"

echo "== an official pin that is not engine-release.yml's release is not =="

before="$(stable)"
official_pin "$(series b)" "https://github.com/cprussin/domicile-builds/releases/download/engine-sbbbbbbbbbbbb/domicile-engine-sbbbbbbbbbbbb-linux-x64.tar.zst" |
  merge b - >/dev/null
out="$(promote)"
expect "a pin of the checked release: the promotion succeeds" ok "$(status "$out")"
contains "and says why it did nothing" "not https://github.com/cprussin/domicile-builds/releases/download/engine-official-sbbbbbbbbbbbb/" "$out"
expect "and leaves stable where it was" "$before" "$(stable)"

{ official_pin "$(series b)"; echo '// { url = "https://example.invalid/x.tar.zst"; }'; } | merge b - >/dev/null
out="$(promote)"
contains "a pin overridden after its attributes: says why it did nothing" "is not the official pin" "$out"
expect "and leaves stable where it was" "$before" "$(stable)"

official_pin "$(series b)" | sed 's/^{/let x = 1; in {/' | merge b - >/dev/null
out="$(promote)"
contains "a pin wrapped in more Nix: says why it did nothing" "is not the official pin" "$out"
expect "and leaves stable where it was" "$before" "$(stable)"

merge c c b >/dev/null
out="$(promote)"
contains "pins of a series the tree is not: says why it did nothing" "not a pin of this tree's series bbbbbbbbbbbb" "$out"
expect "and leaves stable where it was" "$before" "$(stable)"

# Nix compares the identities it evaluates: a `let` naming the series above
# a checked pin of another must not read as this series' pin.
CHECKED_PIN="let identity = \"$(series b)\"; in
$(official_pin "$(series c)")" merge b b >/dev/null
out="$(promote)"
contains "a checked pin whose let names the series: says why it did nothing" "engine-release.nix is not a pin of this tree's series" "$out"
expect "and leaves stable where it was" "$before" "$(stable)"

# A series ground to share an older release's twelve characters names that
# release's tag: its body's full series must be this tree's.
release "$(series b)" "" "$(series b | sed 's/b$/c/')"
merge b b >/dev/null
out="$(promote)"
contains "a release of another series under this tag: says why it did nothing" "release is of series bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbc" "$out"
expect "and leaves stable where it was" "$before" "$(stable)"

# Nix ends a comment at a carriage return, so `# x<CR>// {...}` reads as a
# comment line here and as an override to Nix.
release "$(series b)"
{ official_pin "$(series b)"; printf '# x\r// { url = "https://example.invalid/x"; }\n'; } | merge b - >/dev/null
out="$(promote)"
contains "a pin with a carriage return: says why it did nothing" "holds a carriage return" "$out"
expect "and leaves stable where it was" "$before" "$(stable)"

release "$(series b)" "$(printf '%0.s1' $(seq 64))"
merge b b >/dev/null
out="$(promote)"
contains "a pin whose hash is not the release's: says why it did nothing" "not the release's sha256 1111" "$out"
expect "and leaves stable where it was" "$before" "$(stable)"
release "$(series b)"

echo "== a run behind a newer one leaves stable alone =="

newer="$(merge b b)"
promote >/dev/null
git -C "$WORK/repo" checkout -q --detach "$tip"
out="$(promote)"
expect "the promotion succeeds" ok "$(status "$out")"
expect "and does not take stable back" "$newer" "$(stable)"
expect "and the step says it promoted nothing" "" "$(promoted)"

echo "== a stable that is not main's is refused, not overwritten =="

setup
merge a a >/dev/null
git -C "$WORK/repo" checkout -q --orphan elsewhere
git -C "$WORK/repo" commit -qm elsewhere --allow-empty
git -C "$WORK/repo" push -q origin elsewhere:stable
foreign="$(stable)"
git -C "$WORK/repo" checkout -q --detach main
out="$(promote)"
expect "the promotion is refused" refused "$(status "$out")"
contains "saying why" "not overwriting it" "$out"
expect "and stable is untouched" "$foreign" "$(stable)"

if [ "$FAILED" -gt 0 ]; then
  echo "$FAILED failed"
  exit 1
fi
echo "all ok"

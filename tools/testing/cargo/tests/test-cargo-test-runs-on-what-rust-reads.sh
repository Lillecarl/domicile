#!/usr/bin/env bash
# Asserts which paths start `cargo-test.yml`.
#
# The job takes ~7 hosted runner-minutes, and most pull requests touch no Rust,
# so it runs only on a change its checks can read. Too narrow is the failure
# that matters: a change the Rust tests read reaches main untested, and nothing
# goes red. So every path the tests are known to read is checked here:
#
#   - every workspace member's whole directory, from the root `Cargo.toml`, so
#     a new crate that the filter misses fails here;
#   - every path outside its own crate that a Rust source names with `../`,
#     such as the docs `docs/CLI.md` is compared against;
#   - the engine headers `build.rs` generates the ABI from.
#
# Too wide only costs minutes, and a few unrelated paths are checked to stay
# out. Pushes to main stay unfiltered, the backstop for what no filter sees.
#
# Lives with the checks whose inputs it lists; `turbo.json` names what it
# reads outside the package (every `.rs`, the root `Cargo.toml`), so turbo's
# cache cannot replay a pass after a new crate or a new read.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
CARGO_TEST="$ROOT/.github/workflows/cargo-test.yml"
[ -f "$CARGO_TEST" ] || { echo "no $CARGO_TEST" >&2; exit 1; }

FAILED=0
ok() { printf '  ok    %s\n' "$1"; }
fail() {
  printf '  FAIL  %s\n    %s\n' "$1" "$2"
  FAILED=$((FAILED + 1))
}

# shellcheck source=tools/testing/ci-workflows/lib/path-filter.sh
. "$ROOT/tools/testing/ci-workflows/lib/path-filter.sh"

pr_paths="$(paths_for "$CARGO_TEST" pull_request)"

if [ -z "$pr_paths" ]; then
  fail "the pull_request filter was read at all" \
    "on.pull_request.paths in cargo-test.yml is empty or unparsed; nothing below asserted anything"
  echo "$FAILED failed"
  exit 1
fi
ok "the pull_request filter was read at all"

if [ -z "$(paths_for "$CARGO_TEST" push)" ] &&
  grep -qE '^  push:$' "$CARGO_TEST"; then
  ok "every push to main runs the checks, unfiltered"
else
  fail "every push to main runs the checks, unfiltered" \
    "main's push has a paths filter or none at all; it is the backstop for a toolchain change or a pull request over 300 files"
fi

patterns=()
while IFS= read -r pattern; do
  patterns+=("$pattern")
done <<EOF
$pr_paths
EOF

missed=()
covers() { # path
  included "$1" "${patterns[@]}" || missed+=("$1")
}

# --- every workspace member, whole -------------------------------------------

members="$(sed -n '/^members = \[/,/^\]/p' "$ROOT/Cargo.toml" | grep -oE '"[^"]+"' | tr -d '"' | sort -u)"
count=0
while IFS= read -r member; do
  [ -n "$member" ] || continue
  count=$((count + 1))
  covers "$member/Cargo.toml"
  # Not a source or a manifest, so only the member's directory pattern can
  # cover it: a fixture, a schema or the `package.json` policy.
  covers "$member/a-fixture.json"
done <<EOF
$members
EOF
if [ "$count" -gt 0 ]; then
  ok "read $count workspace members from Cargo.toml"
else
  fail "read the workspace members from Cargo.toml" "found none; nothing below about members asserted anything"
fi

# --- what a Rust source reads outside its own crate --------------------------

# A string literal starting `../` in a member's source, resolved from the
# source's directory (`include_str!`) and from the crate's (`CARGO_MANIFEST_DIR`).
# Only resolutions that exist count: tests also hold made-up paths such as
# `"../evil"`.
reads=0
while IFS= read -r member; do
  [ -n "$member" ] || continue
  while IFS=: read -r file literal; do
    [ -n "$literal" ] || continue
    literal="${literal#\"}"
    literal="${literal%\"}"
    literal="${literal#/}"
    for base in "$member" "$(dirname "$file")"; do
      resolved="$(cd "$ROOT" && realpath -m --relative-to=. "$base/$literal")"
      case "$resolved" in (..*|/*) continue ;; esac
      [ -e "$ROOT/$resolved" ] || continue
      reads=$((reads + 1))
      if [ -d "$ROOT/$resolved" ]; then
        # The root or a directory holding members is the workspace itself,
        # read through the members' manifests, which are checked above.
        holds_members=0
        while IFS= read -r other; do
          case "$other/" in ("$resolved"/*) holds_members=1 ;; esac
        done <<<"$members"
        [ "$resolved" = . ] && holds_members=1
        [ "$holds_members" = 1 ] || covers "$resolved/a-file-it-reads"
      else
        covers "$resolved"
      fi
    done
  done < <(cd "$ROOT" && grep -roE '"/?\.\./[^"]*"' --include='*.rs' "$member" 2>/dev/null)
done <<EOF
$members
EOF
if [ "$reads" -gt 0 ]; then
  ok "found $reads paths Rust sources read through ../"
else
  fail "found the paths Rust sources read through ../" "found none, so the scan is broken"
fi

# --- the engine headers the compositor's ABI is generated from ---------------

abi="$ROOT/platform/core/engine-abi/src/lib.rs"
source_dir="$(sed -n 's/^pub const SOURCE: &str = "\(.*\)";$/\1/p' "$abi")"
headers="$(sed -n '/^pub const HEADERS/,/^];/p' "$abi" | grep -oE '"[^"]+\.h"' | tr -d '"')"
if [ -n "$source_dir" ] && [ -n "$headers" ]; then
  while IFS= read -r header; do
    covers "$source_dir/$header"
  done <<EOF
$headers
EOF
  ok "read the ABI's headers from engine-abi"
else
  fail "read the ABI's headers from engine-abi" "SOURCE or HEADERS moved; the headers are unchecked"
fi

# --- sources and the runner --------------------------------------------------

covers "examples/a-new-crate/src/lib.rs"
covers "Cargo.lock"
covers "tools/testing/cargo/tests/rust-test.sh"
covers "tools/testing/runner/bin/test-runner.sh"
covers ".github/workflows/cargo-test.yml"
covers ".github/scripts/apt-install.sh"
covers ".github/scripts/apt-sources.sh"

if [ "${#missed[@]}" -eq 0 ]; then
  ok "every path the Rust checks read starts cargo-test.yml"
else
  for path in "${missed[@]}"; do
    fail "$path starts cargo-test.yml" \
      "the Rust checks read it, but it matches no pattern in cargo-test.yml's paths, so a change to it would go untested"
  done
fi

# --- and what they do not read -----------------------------------------------

for path in \
  site/package.json \
  shells/manganese/shell/package.json \
  tools/security-gate/package.json \
  platform/core/engine/CHROMIUM_PIN; do
  [ -e "$ROOT/$path" ] || { fail "$path is in the tree" "the assertion about it proves nothing"; continue; }
  if included "$path" "${patterns[@]}"; then
    fail "$path does not start cargo-test.yml" "it is included, so a change no Rust check reads takes a runner"
  else
    ok "$path does not start cargo-test.yml"
  fi
done

if [ "$FAILED" -gt 0 ]; then
  echo "$FAILED failed"
  exit 1
fi
echo "all ok"

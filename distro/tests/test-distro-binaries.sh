#!/usr/bin/env bash
# Tests that `distro/binaries.sh` installs the programs it just built, against
# a stand-in `cargo` that writes them where Cargo would.
set -u

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# A checkout whose target directory holds an older build.
mkdir -p "$WORK/checkout/distro" "$WORK/checkout/target/release" "$WORK/bin"
cp "$ROOT/distro/binaries.sh" "$ROOT/distro/programs" "$WORK/checkout/distro/"
mapfile -t PROGRAMS < <(grep -v '^#' "$ROOT/distro/programs")
for program in "${PROGRAMS[@]}"; do
  echo old >"$WORK/checkout/target/release/$program"
done

cat >"$WORK/bin/cargo" <<'STUB'
#!/usr/bin/env bash
target="${CARGO_TARGET_DIR:-target}"
programs=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --target-dir) target="$2"; shift ;;
    --bin) programs+=("$2"); shift ;;
  esac
  shift
done
mkdir -p "$target/release"
for program in "${programs[@]}"; do
  echo new >"$target/release/$program"
done
STUB
chmod +x "$WORK/bin/cargo"

if ! CARGO_TARGET_DIR="$WORK/elsewhere" PATH="$WORK/bin:$PATH" \
  "$WORK/checkout/distro/binaries.sh" "$WORK/out"; then
  echo "  FAIL  binaries.sh did not run" >&2
  exit 1
fi
stale="$(cd "$WORK/out" && grep -L new "${PROGRAMS[@]}")"
if [ -n "$stale" ]; then
  printf '  FAIL  installed from an older build: %s\n' "${stale//$'\n'/ }"
  exit 1
fi
echo "  ok    installs what it built, wherever Cargo's configuration builds"

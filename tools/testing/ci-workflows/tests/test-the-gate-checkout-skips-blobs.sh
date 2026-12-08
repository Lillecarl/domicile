#!/usr/bin/env bash
# Tests that the security gate's checkout fetches main's whole history without
# its file contents. The history finds the pull request's merge base; the
# contents, 4 GB of them, are fetched as the gate reads them. A full clone took
# 1-18 min on a runner, and the blobless one about 10 s.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GATE="$ROOT/.github/workflows/security-gate.yml"
[ -f "$GATE" ] || { echo "no $GATE" >&2; exit 1; }

FAILED=0
ok() { printf '  ok    %s\n' "$1"; }
fail() {
  printf '  FAIL  %s\n    %s\n' "$1" "$2"
  FAILED=$((FAILED + 1))
}

# Prints the `with:` keys of each actions/checkout step, one per line, each
# checkout's followed by a line holding only `--`. Comments are dropped.
checkouts() {
  awk '
    /^[[:space:]]*#/ { next }
    /^      - / { if (in_checkout) print "--"; in_checkout = ($0 ~ /uses: actions\/checkout@/); in_with = 0; next }
    in_checkout && /^        with:/ { in_with = 1; next }
    in_checkout && /^        [^[:space:]]/ { in_with = 0 }
    in_with && /^          [^[:space:]]/ { sub(/^ +/, ""); sub(/[[:space:]]*$/, ""); print }
    /^  [^[:space:]]/ { if (in_checkout) print "--"; in_checkout = 0; in_with = 0 }
    END { if (in_checkout) print "--" }
  ' "$GATE"
}

echo "the gate's checkout skips blobs"

CHECKOUTS="$(checkouts)"
count="$(grep -cx -- '--' <<<"$CHECKOUTS")"
if [ "$count" -ge 1 ]; then
  ok "security-gate.yml checks out main"
else
  fail "security-gate.yml checks out main" "no actions/checkout step in it"
fi

# Each checkout, as one line of its keys.
while IFS= read -r keys; do
  [ -n "$keys" ] || continue
  # A checkout of a few named files (`recheck`'s script) reads no history.
  case " $keys " in
    *" sparse-checkout: "*) continue ;;
  esac
  case " $keys " in
    *" fetch-depth: 0 "*) ok "a checkout keeps the whole history" ;;
    *) fail "a checkout keeps the whole history" "its keys: $keys" ;;
  esac
  case " $keys " in
    *" filter: blob:none "*) ok "and leaves the contents to be fetched as read" ;;
    *) fail "and leaves the contents to be fetched as read" "its keys: $keys" ;;
  esac
done <<<"$(awk '$0 == "--" { print line; line = ""; next } { line = line " " $0 }' <<<"$CHECKOUTS")"

exit $((FAILED > 0))

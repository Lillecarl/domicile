#!/usr/bin/env bash
# Checks that `flake.nix` trusts one key of Domicile's Nix cache, so a key it
# no longer signs with vouches for nothing. A key rotation adds the new one
# here until the cache holds nothing current signed by the old one.
set -euo pipefail

cd "$(dirname "$0")/../.."

# No key at all fails the count below, not `grep`.
keys="$(grep -oE 'packages\.domicile-desktop\.com-[0-9]+:' flake.nix || true)"
[ "$(grep -c . <<<"$keys")" -eq 1 ] || {
  echo "  FAIL: flake.nix trusts not one key but: ${keys//$'\n'/ }"
  exit 1
}
echo "  PASS: flake.nix trusts one key, ${keys%:}"

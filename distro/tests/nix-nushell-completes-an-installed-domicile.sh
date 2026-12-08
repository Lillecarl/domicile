#!/usr/bin/env bash
# Checks nushell completes `domicile` from the script the flake installs in
# `share/nushell/vendor/autoload`, found through `XDG_DATA_DIRS`.
#
# Nushell warns on every start about a completer that takes its input the old
# way (positional `spans`), so the script must load without a warning. It sets
# the one external completer, so a completer set before it must still answer
# for every other command.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
. "$ROOT/distro/lib/nix-check.sh"
require_nix
cd "$ROOT"

out="$(nix build --no-link --print-out-paths .#domicile)"
nu="$(nix build --no-link --print-out-paths --inputs-from . nixpkgs#nushell)/bin/nu"

home="$(mktemp -d)"
trap 'rm -rf "$home"' EXIT
# The completer a user set in their own config, which runs before the vendor
# autoload directories.
cat >"$home/config.nu" <<'EOF'
$env.config.completions.external.completer = {|place|
  [$"before: ($place.command | str join ' ')"]
}
EOF

# Completes `$1` in an interactive nushell and prints the values, one a line.
complete_in_nu() {
  HOME="$home" XDG_CONFIG_HOME="$home" XDG_DATA_DIRS="$out/share" \
    PATH="$out/bin:$PATH" "$nu" --config "$home/config.nu" --env-config /dev/null \
    -e "\"$1\" | commandline complete | str join (char nl) | print; exit" </dev/null
}

said="$(complete_in_nu "domicile help list-w" 2>&1)"
[ "$said" = "list-windows" ] || {
  echo "nushell did not complete \`domicile help list-w\` to list-windows, or warned. It said:" >&2
  echo "$said" >&2
  exit 1
}

said="$(complete_in_nu "git co" 2>&1)"
[ "$said" = "before: git co" ] || {
  echo "the completer set before domicile's did not complete \`git co\`. Nushell said:" >&2
  echo "$said" >&2
  exit 1
}
echo "nushell completes domicile without a warning, and keeps the completer set before it"

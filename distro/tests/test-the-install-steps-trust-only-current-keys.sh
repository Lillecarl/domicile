#!/usr/bin/env bash
# Checks what the install steps make a computer trust: one Nix cache key, which
# `flake.nix` trusts too, and an Arch repository whose package list must be
# signed too. Checks that 1.4.0's notes remove the package key it replaces after
# the update, which that key may still sign. apt replaces the key by itself.
set -u

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" || exit 1

FAILED=0
ok() { printf '  ok    %s\n' "$1"; }
fail() {
  printf '  FAIL  %s\n    %s\n' "$1" "$2"
  FAILED=$((FAILED + 1))
}
expect() { # what, want, got
  if [ "$3" = "$2" ]; then
    ok "$1"
  else
    fail "$1" "wanted: $(printf '%q' "$2")  got: $(printf '%q' "$3")"
  fi
}

# Every Domicile cache key <file> names, one per line.
cache_keys() { # file
  grep -oE 'packages\.domicile-desktop\.com-[0-9]+:[A-Za-z0-9+/]+=*' "$1" | sort -u
}

echo "the Nix cache"
key="$(cache_keys docs/INSTALL.md)"
expect "docs/INSTALL.md trusts one key" 1 "$(grep -c . <<<"$key")"
expect "flake.nix trusts it too" "$key" "$(cache_keys flake.nix | grep -xF -- "$key")"
for file in docs/use/INSTALL.md docs/RUNNING-A-DESKTOP.md \
  docs/use/RELEASE-NOTES.md examples/nixos/configuration.nix; do
  expect "$file names only that key" "$key" "$(cache_keys "$file")"
done

echo "the Arch repository"
for file in docs/INSTALL.md docs/use/INSTALL.md docs/RUNNING-A-DESKTOP.md \
  distro/tests/distro-packages-install.sh; do
  expect "$file requires a signed package list" 1 \
    "$(grep -cF '[domicile]\nSigLevel = Required\nServer = ' "$file")"
done

echo "the package key 1.4.0 replaces"
OLD=8345E644B941AB344CF8A291562DB04A9124BF64
short="$(tail -c 9 <<<"$OLD" | tr A-F a-f)"
# 1.4.0's notes under <heading>.
notes() { # heading
  awk -v heading="### $1" '
    /^## / { release = $2 }
    /^###? / { shown = release == "1.4.0" && $0 == heading; next }
    shown
  ' docs/use/RELEASE-NOTES.md
}
has() { # what, text, in
  case "$3" in
    *"$2"*) ok "$1" ;;
    *) fail "$1" "wanted: $2  in: $3" ;;
  esac
}
after_update="$(notes "After you update")"
has "Fedora and openSUSE remove it after the update" \
  "- Fedora and openSUSE: \`sudo rpm -e \"\$(rpm -qa gpg-pubkey | grep $short)\"\`" "$after_update"
has "Arch removes it after the update" "- Arch: \`sudo pacman-key --delete $OLD\`" "$after_update"
# pacman's cache holds 1.3.1 with the old key's signature, which
# `pacman -U` would check in place of the repository's.
has "going back on Arch fetches 1.3.1 signed with the new key" \
  "| Arch | \`sudo rm -f /var/cache/pacman/pkg/domicile-1.3.1-* && sudo pacman -U https://" \
  "$(cat docs/use/INSTALL.md)"
expect "nothing removes it before the update" "" \
  "$(notes "Before you update" | grep -iE "$short|$OLD")"

[ "$FAILED" -eq 0 ]

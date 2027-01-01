#!/usr/bin/env bash
# Tests that the openSUSE install check goes to another mirror when a refresh
# fails, rather than asking the same one again, and doesn't need the codec
# server.
set -u

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# shellcheck source=tools/testing/runner/src/skip-assertions.sh
. "$ROOT/tools/testing/runner/src/skip-assertions.sh"

# shellcheck source=distro/tests/lib/opensuse-refresh.sh
. "$ROOT/distro/tests/lib/opensuse-refresh.sh"

# A `zypper` that says which address it refreshed from, and fails unless that
# is $WORKING and no repository is on the codec server, which is down. `sleep`
# returns at once.
STUB="$WORK/bin"
mkdir -p "$STUB" "$WORK/repos.d"
cat >"$STUB/zypper" <<'STAND_IN'
#!/bin/sh
address="$(sed -n 's/^baseurl=//p' "$REPOS/oss.repo")"
echo "$address" >>"$ASKED"
[ "$address" = "$WORKING/tumbleweed/repo/oss/" ] && ! grep -q codecs.opensuse.org "$REPOS"/*.repo
STAND_IN
printf '#!/bin/sh\n' >"$STUB/sleep"
chmod +x "$STUB/zypper" "$STUB/sleep"

refresh() { # the mirror that works; says whether the refresh did
  : >"$WORK/asked"
  printf '[domicile]\nbaseurl=file:///repo/rpm/opensuse\n' >"$WORK/repos.d/domicile.repo"
  printf '[oss]\nbaseurl=http://download.opensuse.org/tumbleweed/repo/oss/\n' >"$WORK/repos.d/oss.repo"
  printf '[codec]\nbaseurl=http://codecs.opensuse.org/openh264/openSUSE_Tumbleweed\n' >"$WORK/repos.d/codec.repo"
  if PATH="$STUB:$PATH" REPOS="$WORK/repos.d" ASKED="$WORK/asked" WORKING="$1" \
    sh -c "${ZYPPER_REFRESH//\/etc\/zypp\/repos.d/$WORK/repos.d} && true" >/dev/null 2>&1; then
    echo refreshed
  else
    echo failed
  fi
}

expect() { # what, wanted, got
  if [ "$2" = "$3" ]; then ok "$1"; else fail "$1" "wanted: $2; got: $3"; fi
}

expect "refreshes from openSUSE's own address" refreshed "$(refresh http://download.opensuse.org)"
expect "and asks no other" 1 "$(sort -u "$WORK/asked" | wc -l)"

read -r -a mirrors <<<"$OPENSUSE_MIRRORS"
for mirror in "${mirrors[@]:1}"; do
  expect "refreshes from $mirror when those before it fail" refreshed "$(refresh "$mirror")"
  expect "asking each once" "$(sort -u "$WORK/asked" | wc -l)" "$(wc -l <"$WORK/asked")"
done

expect "fails when no mirror works" failed "$(refresh http://nowhere.test)"
expect "leaves Domicile's own repository alone" "baseurl=file:///repo/rpm/opensuse" \
  "$(grep baseurl "$WORK/repos.d/domicile.repo")"

skip_assertions_end

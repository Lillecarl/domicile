#!/usr/bin/env bash
# Tests `apt-install.sh`, which installs apt packages on a GitHub-hosted runner.
#
# Runs against an `/etc/apt` and `/etc/os-release` under `$WORK`, a `sudo` that
# runs its command, and an `apt-get` that logs its arguments.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
APT_INSTALL="$ROOT/.github/scripts/apt-install.sh"
[ -x "$APT_INSTALL" ] || { echo "no $APT_INSTALL" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
expect() {
  if [ "$3" = "$2" ]; then
    printf '  ok    %s\n' "$1"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}

mkdir -p "$WORK/bin"
cat >"$WORK/bin/sudo" <<'FAKE'
#!/usr/bin/env bash
exec "$@"
FAKE
cat >"$WORK/bin/apt-get" <<'FAKE'
#!/usr/bin/env bash
echo "apt-get $*" >>"$APT_LOG"
FAKE
chmod +x "$WORK/bin/sudo" "$WORK/bin/apt-get"

printf '%s\n' 'ID=ubuntu' 'VERSION_CODENAME=resolute' >"$WORK/os-release"

apt_install() { # ubuntu.sources content
  rm -rf "$WORK/apt" "$WORK/log"
  mkdir -p "$WORK/apt/sources.list.d"
  printf '%s' "$1" >"$WORK/apt/sources.list.d/ubuntu.sources"
  PATH="$WORK/bin:$PATH" APT_LOG="$WORK/log" \
    DOMICILE_APT_ETC="$WORK/apt" DOMICILE_OS_RELEASE="$WORK/os-release" \
    bash "$APT_INSTALL" grim pipewire >/dev/null 2>&1
  echo "exit=$?"
}

echo "an image whose ubuntu.sources is empty gets the archive behind the mirror list"
expect "installs" "exit=0" "$(apt_install '')"
expect "the source names the image's mirror list for this release" \
  "Types: deb
URIs: mirror+file:/etc/apt/apt-mirrors.txt
Suites: resolute resolute-updates resolute-backports resolute-security
Components: main restricted universe multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg" \
  "$(cat "$WORK/apt/sources.list.d/ubuntu.sources")"
expect "then updates and installs" \
  "apt-get update
apt-get install -y --no-install-recommends grim pipewire" \
  "$(cat "$WORK/log")"

echo "an image with its own ubuntu.sources keeps it"
IMAGE_SOURCES='Types: deb
URIs: mirror+file:/etc/apt/apt-mirrors.txt
Suites: noble noble-updates noble-backports
Components: main universe
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg'
expect "installs" "exit=0" "$(apt_install "$IMAGE_SOURCES")"
expect "the image's source is unchanged" \
  "$IMAGE_SOURCES" "$(cat "$WORK/apt/sources.list.d/ubuntu.sources")"

[ "$FAILED" -eq 0 ] || { echo "$FAILED failed" >&2; exit 1; }

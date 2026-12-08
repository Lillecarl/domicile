#!/usr/bin/env bash
# Write the Ubuntu apt source when the runner's is empty.
#
#   .github/scripts/apt-sources.sh
#
# Some ubuntu-26.04 runners boot with an empty `ubuntu.sources`, so apt sees no
# Ubuntu archive (actions/runner-images#15501). This writes the source the
# image would have: the release's suites from the mirror list. Run it before
# anything that installs from apt, `apt-install.sh` and
# `playwright install --with-deps` alike.
set -euo pipefail

APT_ETC="${DOMICILE_APT_ETC:-/etc/apt}"
OS_RELEASE="${DOMICILE_OS_RELEASE:-/etc/os-release}"

ubuntu_sources="$APT_ETC/sources.list.d/ubuntu.sources"
if [ ! -s "$ubuntu_sources" ]; then
  codename="$(. "$OS_RELEASE" && echo "$VERSION_CODENAME")"
  echo "::warning::$ubuntu_sources names no archive; writing the $codename one" >&2
  sudo tee "$ubuntu_sources" >/dev/null <<SOURCES
Types: deb
URIs: mirror+file:/etc/apt/apt-mirrors.txt
Suites: $codename $codename-updates $codename-backports $codename-security
Components: main restricted universe multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg
SOURCES
fi

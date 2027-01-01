#!/usr/bin/env bash
# Installs each distribution package in its distribution's container and checks
# the result with `distro/lib/distro-installed.sh`.
#
#   DOMICILE_DISTRO_PACKAGES=<dir> distro/tests/distro-packages-install.sh
#   DOMICILE_DISTRO_REPO=<dir> distro/tests/distro-packages-install.sh
#
# <dir> holds `distro/build.sh`'s output, or the repositories `distro/repo.sh`
# made from it, which each package manager installs from, checking the
# signatures. `DOMICILE_DISTROS` picks
# distributions, space separated: debian debian-12 ubuntu ubuntu-22.04 fedora
# opensuse arch (the default is all). Recommended packages are only looked up,
# not installed, so the install proves the hard dependencies are enough. No GPU
# is needed: nothing draws.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
INSTALLED="$ROOT/distro/lib/distro-installed.sh"
[ -f "$INSTALLED" ] || { echo "no $INSTALLED" >&2; exit 1; }
RECOMMENDED="$ROOT/distro/tests/lib/recommended-exist.sh"
[ -f "$RECOMMENDED" ] || { echo "no $RECOMMENDED" >&2; exit 1; }

PACKAGES="${DOMICILE_DISTRO_PACKAGES:-}"
REPO="${DOMICILE_DISTRO_REPO:-}"
if [ -z "$PACKAGES$REPO" ]; then
  echo "  SKIP: DOMICILE_DISTRO_PACKAGES and DOMICILE_DISTRO_REPO are unset; make packages with distro/build.sh"
  exit 77
fi
if ! docker info >/dev/null 2>&1; then
  echo "  SKIP: no docker daemon to run the distributions' containers"
  exit 77
fi
[ -n "$PACKAGES" ] || PACKAGES="$(mktemp -d)"
PACKAGES="$(cd "$PACKAGES" && pwd)"
[ -n "$REPO" ] || REPO="$(mktemp -d)"
REPO="$(cd "$REPO" && pwd)"

# Each distribution's image on Docker Hub, its package, and how it installs a
# local package (`$1`) without recommended ones.
image_of() {
  case "$1" in
    (debian) echo library/debian:trixie ;;
    (debian-12) echo library/debian:bookworm ;;
    (ubuntu) echo library/ubuntu:24.04 ;;
    (ubuntu-22.04) echo library/ubuntu:22.04 ;;
    (fedora) echo library/fedora:44 ;;
    (opensuse) echo opensuse/tumbleweed:latest ;;
    (arch) echo library/archlinux:latest ;;
    (*) return 1 ;;
  esac
}
package_of() {
  case "$1" in
    (debian | ubuntu) echo '*_amd64.deb' ;;
    (debian-12 | ubuntu-22.04) echo '*.noapparmor.deb' ;;
    (fedora) echo '*.fedora.x86_64.rpm' ;;
    (opensuse) echo '*.opensuse.x86_64.rpm' ;;
    (arch) echo '*.pkg.tar.zst' ;;
  esac
}
# shellcheck source=distro/tests/lib/pull-image.sh
. "$ROOT/distro/tests/lib/pull-image.sh"
# shellcheck source=distro/tests/lib/opensuse-refresh.sh
. "$ROOT/distro/tests/lib/opensuse-refresh.sh"
# How dnf reads Fedora's mirrors, any of which can send damaged metadata or
# crawl. Without zchunk it downloads each file whole and goes to another mirror
# for one that fails its checksum; a file pieced together from chunks fails the
# refresh instead. A mirror slower than `minrate` for 30s is dropped, where
# dnf's own floor of 1000 B/s lets one run for hours.
DNF_MIRRORS='--setopt=zchunk=False --setopt=minrate=50k'
# Refreshes Fedora's repositories, up to 5 times from a clean cache.
DNF_REFRESH='for try in $(seq 5); do
    timeout -k 10 300 dnf makecache '"$DNF_MIRRORS"' && break
    [ "$try" -lt 5 ] || exit 1
    echo "dnf makecache failed (try $try of 5); retrying in 30s"
    dnf clean all
    sleep 30
  done'
DNF_INSTALL="timeout -k 10 900 dnf install -y $DNF_MIRRORS --setopt=install_weak_deps=False"
# Points every Ubuntu pocket at azure.archive.ubuntu.com, the mirror GitHub's
# runners use. archive.ubuntu.com's and security.ubuntu.com's servers disagree
# for hours after a publish: an index from one names a package another lacks,
# so installs 404 at random.
ONE_UBUNTU_MIRROR='sed -i -E "s#//(archive|security)\.ubuntu\.com/#//azure.archive.ubuntu.com/#g" $(ls /etc/apt/sources.list /etc/apt/sources.list.d/*.sources 2>/dev/null)'
APT_INSTALL='apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "$1"'
# How each installs `domicile` from the signed repositories at `/repo`. These
# are the steps a user takes, with `/repo` as the address.
install_from_repo_of() {
  case "$1" in
    (debian) apt_from_repo current ;;
    (ubuntu) echo "$ONE_UBUNTU_MIRROR && $(apt_from_repo current)" ;;
    (debian-12) apt_from_repo legacy ;;
    (ubuntu-22.04) echo "$ONE_UBUNTU_MIRROR && $(apt_from_repo legacy)" ;;
    (fedora)
      echo 'rpm --import /repo/domicile.asc &&
        printf "[domicile]\nname=Domicile\nbaseurl=file:///repo/rpm/fedora\ngpgcheck=1\nrepo_gpgcheck=1\ngpgkey=file:///repo/domicile.asc\n" >/etc/yum.repos.d/domicile.repo &&
        '"$DNF_REFRESH && $DNF_INSTALL"' domicile' ;;
    (opensuse)
      echo 'rpm --import /repo/domicile.asc &&
        zypper --non-interactive addrepo --gpgcheck file:///repo/rpm/opensuse domicile &&
        '"$ZYPPER_REFRESH"' &&
        zypper --non-interactive --no-refresh install --no-recommends domicile' ;;
    (arch)
      echo 'pacman-key --init && pacman-key --add /repo/domicile.asc &&
        pacman-key --lsign-key "$(gpg --show-keys --with-colons /repo/domicile.asc | awk -F: "/^fpr/ {print \$10; exit}")" &&
        printf "[domicile]\nSigLevel = Required\nServer = file:///repo/arch/\$arch\n" >>/etc/pacman.conf &&
        pacman -Syu --noconfirm domicile' ;;
  esac
}
apt_from_repo() { # suite
  echo 'echo "deb [signed-by=/repo/domicile.asc] file:/repo/apt '"$1"' main" >/etc/apt/sources.list.d/domicile.list &&
    apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends domicile'
}
install_of() {
  case "$1" in
    (debian | debian-12)
      echo "$APT_INSTALL" ;;
    (ubuntu | ubuntu-22.04)
      echo "$ONE_UBUNTU_MIRROR && $APT_INSTALL" ;;
    (fedora) echo "$DNF_REFRESH && $DNF_INSTALL"' --nogpgcheck "$1"' ;;
    (opensuse) echo "$ZYPPER_REFRESH"' && zypper --non-interactive --no-refresh install --no-recommends --allow-unsigned-rpm "$1"' ;;
    (arch) echo 'pacman -Syu --noconfirm && pacman -U --noconfirm "$1"' ;;
  esac
}

FAILED=0
for distro in ${DOMICILE_DISTROS:-debian debian-12 ubuntu ubuntu-22.04 fedora opensuse arch}; do
  image="$(image_of "$distro")" || {
    echo "no distribution named $distro" >&2
    exit 1
  }
  if [ -n "${DOMICILE_DISTRO_REPO:-}" ]; then
    install="$(install_from_repo_of "$distro")"
    package=/repo
  else
    install="$(install_of "$distro")"
    set -- $(cd "$PACKAGES" && ls $(package_of "$distro") 2>/dev/null)
    if [ "$#" -ne 1 ]; then
      echo "FAIL: $distro: wanted one $(package_of "$distro") in $PACKAGES, found $#"
      FAILED=$((FAILED + 1))
      continue
    fi
    package="/packages/$1"
  fi
  echo "== $distro ($image): $package =="
  pull_image "$image" || {
    echo "FAIL: $distro: no registry sent $image, so nothing was installed"
    FAILED=$((FAILED + 1))
    continue
  }
  # One `sh -c`, so the install and the checks share the container.
  if timeout -k 30 1800 docker run --rm \
      -v "$PACKAGES:/packages:ro" \
      -v "$REPO:/repo:ro" \
      -v "$INSTALLED:/distro-installed.sh:ro" \
      -v "$RECOMMENDED:/recommended-exist.sh:ro" \
      "$IMAGE" sh -c "$install && sh /distro-installed.sh && sh /recommended-exist.sh" \
      sh "$package" 2>&1 | sed "s/^PASS: /PASS: $distro: /"; then
    echo "$distro: ok"
  # `timeout`'s status, or that of the kill it falls back to.
  elif case "${PIPESTATUS[0]}" in (124 | 137) ;; (*) false ;; esac; then
    echo "FAIL: $distro: timed out; the last line above is how far it got"
    FAILED=$((FAILED + 1))
  else
    echo "FAIL: $distro: the install or a check failed"
    FAILED=$((FAILED + 1))
  fi
done

[ "$FAILED" -eq 0 ]

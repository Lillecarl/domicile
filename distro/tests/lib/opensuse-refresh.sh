# shellcheck shell=bash
# How the openSUSE install check refreshes its repositories. Sourced by
# `distro/tests/distro-packages-install.sh`, which runs `ZYPPER_REFRESH` in the
# container.

# Where openSUSE's packages come from, in the order tried.
# download.opensuse.org redirects each file to a mirror, some of which lag a
# Tumbleweed snapshot: the refresh then fails on a file its mirror lacks, and
# goes to the same mirror when asked again. The others serve every file
# themselves. zypper checks the signature on what any of them sends.
OPENSUSE_MIRRORS="http://download.opensuse.org http://ftp.gwdg.de/pub/opensuse http://mirror.umd.edu/opensuse"
# Refreshes openSUSE's repositories from the first of those that has them
# whole. The install fails if none does. The H.264 codec's repository goes
# first: one server alone has it, and Domicile needs nothing from it.
# shellcheck disable=SC2016,SC2034 # The container expands it; the sourcing script uses it.
ZYPPER_REFRESH='rm -f $(grep -l "//codecs\.opensuse\.org/" /etc/zypp/repos.d/*.repo)
  from=http://download.opensuse.org
  for mirror in '"$OPENSUSE_MIRRORS"' none; do
    [ "$mirror" != none ] || exit 1
    sed -i "s#$from/#$mirror/#" /etc/zypp/repos.d/*.repo
    from="$mirror"
    zypper --non-interactive refresh && break
    echo "zypper refresh failed from $mirror"
  done'

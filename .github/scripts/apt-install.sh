#!/usr/bin/env bash
# Install apt packages on a GitHub-hosted runner, with retries.
#
#   .github/scripts/apt-install.sh libxkbcommon-dev libwayland-dev
#
# - Retries: `apt-get update` against Azure's mirrors often fails or hangs.
# - A `timeout` on each attempt: a stuck mirror otherwise holds the job until
#   GitHub kills it.
# - Failed attempts before the last are warnings, so a run that succeeds on a
#   retry stays green.
# - Retries skip Azure's mirror: it sometimes serves at tens of kB/s for a
#   whole job, so every attempt against it times out. The runner's sources use
#   `mirror+file:/etc/apt/apt-mirrors.txt`, which lists Azure first and
#   archive.ubuntu.com next; deleting the Azure line makes apt use the next
#   one. Packages fetched before the switch stay in apt's cache.
# - Each attempt first finishes what the last one's timeout cut short: apt
#   refuses to run while dpkg is interrupted. `dpkg --configure -a` fails on a
#   package whose dependencies are not there yet, which `--fix-broken` then
#   installs.
# - `--no-install-recommends`: recommends pull in large packages (weston's pull
#   in ffmpeg) that slow mirrors time out on.
# - `declare -f` carries the function into `bash -c`, because `timeout` cannot
#   run a shell function.
# - `apt-sources.sh` first writes the Ubuntu source when the runner's is empty.
set -euo pipefail

[ "$#" -gt 0 ] || {
  echo "usage: apt-install.sh <package>..." >&2
  exit 2
}

"$(dirname "$0")/apt-sources.sh"

install() {
  sudo dpkg --configure -a || echo "dpkg left packages for apt to fix" >&2
  sudo apt-get update && sudo apt-get install -y --fix-broken --no-install-recommends "$@"
}

for attempt in 1 2 3; do
  if [ "$attempt" -gt 1 ]; then
    sudo sed -i '/azure\.archive\.ubuntu\.com/d' "${DOMICILE_APT_ETC:-/etc/apt}/apt-mirrors.txt"
  fi
  if timeout --kill-after=10 300 \
       bash -c "$(declare -f install); install $*"; then
    exit 0
  fi
  echo "::warning::apt attempt $attempt failed or timed out" >&2
  if [ "$attempt" -lt 3 ]; then
    sleep $((attempt * 5))
  fi
done
echo "::error::apt did not succeed in three attempts" >&2
exit 1

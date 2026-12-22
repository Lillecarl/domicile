#!/usr/bin/env bash
# Runs a command with no way out but a proxy to the hosts given, and fails,
# naming them, when it tried any other.
#
#   egress-box.sh <box directory> [<host>...] -- <command> [<argument>...]
#
# The command runs in the box directory's `tree/`, with `home/` as its home
# and `tmp/` as its /tmp. They stay for the next command run in the box.
# Nothing is mounted inside them: bwrap would follow, as root, a link an
# earlier command left there.
#
# - The box has its own network, whose one link leads to a tinyproxy that
#   connects to the hosts given and refuses the rest, and to a dnsmasq that
#   answers no query. nftables refuses every other packet. Each keeps what it
#   refused, which is what this reports.
# - The rest of the machine is read-only, with no home, /tmp or /run (where
#   the sockets of docker, D-Bus and the resolver are), so nothing there can
#   reach out for the command.
# - Directories on PATH under the caller's home are there read-only, beside the
#   box's own home, and so is rustup's, whose cargo runs from there.
#
# Needs bubblewrap, dnsmasq, iproute2, jq, nftables and tinyproxy, and sudo
# without a password when not run as root.
set -euo pipefail
# So a record that can't be read fails the run rather than reads as empty.
shopt -s inherit_errexit

usage() {
  echo "usage: egress-box.sh <box directory> [<host>...] -- <command> [<argument>...]" >&2
  exit 2
}

[ "$#" -gt 0 ] || usage
BOX="$(realpath "$1")"
shift
HOSTS=()
while [ "$#" -gt 0 ] && [ "$1" != -- ]; do
  HOSTS+=("$1")
  shift
done
[ "$#" -gt 1 ] || usage
shift

PATH="$PATH:/usr/sbin:/sbin"
NAME=egress-box
MACHINE4=10.213.77.1 BOX4=10.213.77.2
MACHINE6=fd77:213::1 BOX6=fd77:213::2
PORT=3128

as_root() {
  if [ "$(id -u)" = 0 ]; then "$@"; else sudo -n "$@"; fi
}

RECORDS="$(mktemp -d)"
PROXY=""
cleanup() {
  # Whatever was made goes; what stays makes the next box fail to start.
  set +e
  [ -z "$PROXY" ] || kill "$PROXY"
  [ ! -s "$RECORDS/resolver" ] || as_root kill "$(as_root cat "$RECORDS/resolver")"
  wait
  as_root nft destroy table inet "$NAME"
  # Deleted by name: with the namespace it would go some time later.
  as_root ip link delete "$NAME"
  as_root ip netns delete "$NAME"
  as_root rm -rf "$RECORDS"
}

# Copies, because Ubuntu's AppArmor holds these at the paths it installs them
# to: tinyproxy to its own files under /etc and /var/log, and what bwrap runs
# to no capability, so it couldn't give up root.
trap 'rm -rf "$RECORDS"' EXIT
for tool in bwrap dnsmasq tinyproxy; do
  cp "$(command -v "$tool")" "$RECORDS/run-$tool"
done

as_root ip netns add "$NAME"
trap cleanup EXIT
as_root ip link add "$NAME" type veth peer name out netns "$NAME"
as_root ip address add "$MACHINE4/30" dev "$NAME"
as_root ip link set "$NAME" up
as_root ip -n "$NAME" address add "$BOX4/30" dev out
as_root ip -n "$NAME" link set lo up
as_root ip -n "$NAME" link set out up
as_root ip -n "$NAME" route add default via "$MACHINE4"
# A kernel started without IPv6 sends none.
if [ -e /proc/net/if_inet6 ]; then
  as_root ip address add "$MACHINE6/64" dev "$NAME" nodad
  as_root ip -n "$NAME" address add "$BOX6/64" dev out nodad
  as_root ip -n "$NAME" -6 route add default via "$MACHINE6"
fi

# In `prerouting`, so it sees a packet whether or not the machine forwards.
as_root nft -f - <<RULES
table inet $NAME {
  set tried4 { type ipv4_addr; size 65535; flags dynamic; }
  set tried6 { type ipv6_addr; size 65535; flags dynamic; }
  chain leaving {
    type filter hook prerouting priority raw; policy accept;
    iifname != "$NAME" accept
    ip daddr $MACHINE4 tcp dport $PORT accept
    ip daddr $MACHINE4 udp dport 53 accept
    icmpv6 type { nd-neighbor-solicit, nd-neighbor-advert } accept
    ip6 daddr ff00::/8 drop
    update @tried4 { ip daddr }
    update @tried6 { ip6 daddr }
    reject
  }
}
RULES

# `--user=root`, so it can write its log beside the rest.
as_root "$RECORDS/run-dnsmasq" --keep-in-foreground --conf-file=/dev/null --no-resolv --no-hosts --user=root \
  --listen-address="$MACHINE4" --bind-interfaces --log-queries \
  --log-facility="$RECORDS/queries" --pid-file="$RECORDS/resolver" &
RESOLVER=$!
# It writes this once it listens.
until [ -s "$RECORDS/resolver" ]; do
  [ -d "/proc/$RESOLVER" ] || {
    echo "::error::dnsmasq didn't start" >&2
    exit 1
  }
  sleep 0.1
done

printf '%s\n' "${HOSTS[@]}" >"$RECORDS/hosts"
cat >"$RECORDS/proxy.conf" <<CONF
Listen $MACHINE4
Port $PORT
Allow $BOX4
ConnectPort 443
MaxClients 1000
Timeout 60
LogFile "$RECORDS/proxy"
LogLevel Connect
Filter "$RECORDS/hosts"
FilterType fnmatch
FilterDefaultDeny Yes
CONF
: >"$RECORDS/proxy"
if (: <"/dev/tcp/$MACHINE4/$PORT") 2>/dev/null; then
  echo "::error::something else listens on port $PORT" >&2
  exit 1
fi
"$RECORDS/run-tinyproxy" -d -c "$RECORDS/proxy.conf" >"$RECORDS/proxy-start" 2>&1 &
PROXY=$!

until (: <"/dev/tcp/$MACHINE4/$PORT") 2>/dev/null; do
  kill -0 "$PROXY" 2>/dev/null || {
    echo "::error::tinyproxy didn't start" >&2
    cat "$RECORDS/proxy-start" "$RECORDS/proxy" >&2
    exit 1
  }
  sleep 0.1
done

# With no `search`, names are also looked up in the domain of a machine's
# dotted name, which the command never asked for.
printf 'nameserver %s\nsearch .\n' "$MACHINE4" >"$RECORDS/resolv.conf"
mkdir -p "$BOX/tree" "$BOX/home" "$BOX/tmp"
# `/home` is a fresh one, and each directory made in it is named here, because
# bwrap gives the ones it makes itself to root alone.
IN=/home/box
MOUNTS=(--perms 0755 --dir "$IN")
SEARCHED=""
kept=0
while read -r -d : directory; do
  case "$directory" in
    "$HOME"/*)
      if [ -d "$directory" ]; then
        MOUNTS+=(--ro-bind "$directory" "$IN/path-$kept")
        SEARCHED+="$IN/path-$kept:"
        kept=$((kept + 1))
      fi
      ;;
    *) SEARCHED+="$directory:" ;;
  esac
done <<<"$PATH:"
MOUNTS+=(--ro-bind-try "${RUSTUP_HOME:-$HOME/.rustup}" "$IN/rustup")

RESOLV="$(realpath /etc/resolv.conf)"
case "$RESOLV" in
  /run/*)
    made=/run
    while read -r -d / part; do
      made+="/$part"
      MOUNTS+=(--perms 0755 --dir "$made")
    done <<<"${RESOLV#/run/}"
    ;;
esac
MOUNTS+=(--ro-bind "$RECORDS/resolv.conf" "$RESOLV")

# By its path: root runs it, and a lookup in the box could find one it planted.
SETPRIV="$(command -v setpriv)"

status=0
as_root ip netns exec "$NAME" "$RECORDS/run-bwrap" \
  --unshare-pid --unshare-ipc --unshare-uts --die-with-parent --new-session \
  --cap-drop ALL --cap-add CAP_SETUID --cap-add CAP_SETGID --cap-add CAP_SETPCAP \
  --ro-bind / / --dev /dev --proc /proc \
  --tmpfs /run --tmpfs /home --tmpfs /root --bind "$BOX/tmp" /tmp \
  "${MOUNTS[@]}" --bind "$BOX/home" "$IN/home" --bind "$BOX/tree" "$IN/tree" \
  --remount-ro /home --chdir "$IN/tree" --clearenv --setenv PATH "${SEARCHED%:}" \
  --setenv HOME "$IN/home" --setenv RUSTUP_HOME "$IN/rustup" \
  --setenv http_proxy "http://$MACHINE4:$PORT" --setenv HTTP_PROXY "http://$MACHINE4:$PORT" \
  --setenv https_proxy "http://$MACHINE4:$PORT" --setenv HTTPS_PROXY "http://$MACHINE4:$PORT" \
  --setenv no_proxy localhost,127.0.0.1,::1 --setenv NO_PROXY localhost,127.0.0.1,::1 \
  "$SETPRIV" --reuid "$(id -u)" --regid "$(id -g)" --clear-groups \
  --inh-caps=-all --bounding-set=-all --no-new-privs \
  "$@" </dev/null || status=$?

# What the box asked for is its own text, so all but a host's characters are `?`.
# It can also read like another line, so each pattern starts with the prefix a
# line begins with. A listed host looked up without the proxy is no try at
# another.
tried="$({
  # Every request, not only what the filter refused: the proxy refuses some
  # before it, and cuts long lines short. A plain one is named by its host, and
  # any other by its text, which is no listed host's.
  LC_ALL=C sed -nE '/^[^[]*\[[0-9]*\]: Request \(file descriptor [0-9]*\): /{
    s///
    s/^CONNECT ([A-Za-z0-9.-]+):443 .*/\1/
    s,^[A-Z]+ http://([A-Za-z0-9.-]+)(:[0-9]+)?[ /].*,\1,
    s/^CONNECT ( *[^ ]+) .*/\1/
    p
  }' "$RECORDS/proxy"
  as_root sed -n 's/^[^[]*\[[0-9]*\]: query\[[^]]*\] \(.*\) from .*/\1/p' "$RECORDS/queries"
  for set in tried4 tried6; do
    as_root nft -j list set inet "$NAME" "$set" |
      jq -r '.nftables[].set?.elem // [] | .[] | .elem?.val? // .'
  done
} | tr -c '[:alnum:].:_\n-' '?' | sort -u | awk 'NR == FNR { listed[$0]; next } !($0 in listed)' "$RECORDS/hosts" -)"

if [ -n "$tried" ]; then
  {
    echo "::error::the command tried to reach hosts it isn't allowed"
    sed 's/^/  /' <<<"$tried"
  } >&2
  exit 1
fi
exit "$status"

#!/usr/bin/env bash
# Tests `egress-box.sh`, which runs a command with no way out but a proxy to
# the hosts it is given, and fails when the command tries any other:
#
#   - a command that reaches nothing passes, and its own failure is passed on.
#   - a listed host is reached.
#   - an unlisted host fails the run and is named, though the command passed:
#     through the proxy, by a DNS query, and by address over IPv4 and IPv6. So
#     is a host whose name only starts or ends with a listed one's, and one
#     asked for in text that reads like the records' own.
#   - the box holds nothing of the caller's: no environment, no home, no
#     sockets under /run, no write outside itself, no way to become root.
#   - what a command leaves in its tree and home is there for the next one.
#   - nothing stays behind on the machine.
#
# Needs root, or sudo without a password, for the box's network. Nothing here
# reaches past this machine.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SCRIPT="$ROOT/.github/scripts/egress-box.sh"
[ -x "$SCRIPT" ] || { echo "no $SCRIPT" >&2; exit 1; }

PATH="$PATH:/usr/sbin:/sbin"
for tool in bwrap curl dnsmasq ip jq nft setpriv tinyproxy unshare; do
  command -v "$tool" >/dev/null || {
    echo "SKIP: no $tool"
    exit 77
  }
done
[ "$(id -u)" = 0 ] || sudo -n true 2>/dev/null || {
  echo "SKIP: needs root, or sudo without a password"
  exit 77
}

# In a network of its own: a link made or removed on the machine's fails what
# a browser is loading at the time, such as another package's harness.
if [ -z "${EGRESS_TEST_NETWORK:-}" ]; then
  ENTER=(unshare --net -- sh -c 'ip link set lo up && exec "$@"' sh)
  [ "$(id -u)" = 0 ] || ENTER=(
    sudo -n -- env PATH="$PATH" "${ENTER[@]}"
    setpriv --reuid "$(id -u)" --regid "$(id -g)" --init-groups
  )
  exec "${ENTER[@]}" env EGRESS_TEST_NETWORK=1 HOME="$HOME" PATH="$PATH" bash "$ROOT/tools/testing/ci-workflows/tests/test-egress-box.sh"
fi

WORK="$(mktemp -d)"
SERVER=""
cleanup() {
  [ -z "$SERVER" ] || kill "$SERVER"
  rm -rf "$WORK"
}
trap cleanup EXIT

FAILED=0
ok() { printf '  ok    %s\n' "$1"; }
fail() {
  printf '  FAIL  %s\n    %s\n' "$1" "$2"
  FAILED=$((FAILED + 1))
}
new_box() {
  rm -rf "$WORK/box"
  mkdir -p "$WORK/box/tree"
}
box() { "$SCRIPT" "$WORK/box" "$@" >"$WORK/out" 2>&1; }
passes() { # what, then egress-box.sh's arguments after the box
  local what="$1"
  shift
  if box "$@"; then ok "$what"; else fail "$what" "$(cat "$WORK/out")"; fi
}
names() { # what, the host it must name, then egress-box.sh's arguments
  local what="$1" host="$2"
  shift 2
  if box "$@"; then
    fail "$what" "it passed: $(cat "$WORK/out")"
  elif grep -qxF "  $host" "$WORK/out"; then
    ok "$what"
  else
    fail "$what" "it didn't name $host: $(cat "$WORK/out")"
  fi
}

# Sends the proxy a request line curl wouldn't.
ASK='proxy="${http_proxy#http://}"; exec 3<>"/dev/tcp/${proxy/://}"; printf "%s\r\n\r\n" "$1" >&3; cat <&3'

echo "a command that reaches nothing"
new_box
passes "passes" -- true
box -- bash -c 'exit 7'
STATUS=$?
if [ "$STATUS" = 7 ]; then ok "fails as it failed"; else fail "fails as it failed" "exit $STATUS"; fi

echo "a listed host"
bun -e '
  const server = Bun.serve({ fetch: () => new Response("reached"), hostname: "127.0.0.1", port: 0 });
  await Bun.write(process.argv[1], String(server.port));
' "$WORK/port" &
SERVER=$!
until [ -s "$WORK/port" ]; do
  kill -0 "$SERVER" || { echo "the server didn't start" >&2; exit 1; }
  sleep 0.1
done
PORT="$(cat "$WORK/port")"
passes "is reached" 127.0.0.1 -- bash -c "[ \"\$(curl --noproxy '' -sS http://127.0.0.1:$PORT/)\" = reached ]"
passes "is reached through the proxy, by a long address" 127.0.0.1 -- bash -c "curl --noproxy '' -sS http://127.0.0.1:$PORT/$(printf '%1200s' '' | tr ' ' a) | grep -q reached"
passes "is no failure when only looked up" listed.invalid -- bash -c 'getent hosts listed.invalid || true'

# The resolver looks names up in the domain of a machine's dotted name too.
AS_ROOT=()
[ "$(id -u)" = 0 ] || AS_ROOT=(sudo -n)
if "${AS_ROOT[@]}" unshare --uts bash -c 'hostname machine.search.invalid && exec "$@"' named \
  setpriv --reuid "$(id -u)" --regid "$(id -g)" --init-groups env HOME="$HOME" PATH="$PATH" \
  "$SCRIPT" "$WORK/box" listed.invalid -- bash -c 'getent hosts listed.invalid || true' >"$WORK/out" 2>&1; then
  ok "is no failure when only looked up from a machine with a dotted name"
else
  fail "is no failure when only looked up from a machine with a dotted name" "$(cat "$WORK/out")"
fi

echo "an unlisted host"
names "through the proxy" one.invalid listed.invalid -- bash -c 'curl -sS https://one.invalid || true'
names "through the proxy, over http" one.invalid listed.invalid -- bash -c 'curl -sS http://one.invalid || true'
names "with none listed" one.invalid -- bash -c 'curl -sS https://one.invalid || true'
names "that ends with a listed one" xlisted.invalid listed.invalid -- bash -c 'curl -sS https://xlisted.invalid || true'
names "that starts with a listed one" listed.invalid.two.invalid listed.invalid -- bash -c 'curl -sS https://listed.invalid.two.invalid || true'
names "that a listed one's dot could match" listedxinvalid listed.invalid -- bash -c 'curl -sS https://listedxinvalid || true'
names "through the proxy, by a port it doesn't serve" one.invalid:8443 listed.invalid -- bash -c 'curl -sS https://one.invalid:8443 || true'
names "in a request that reads like the proxy's record of another" one.invalid:8443 listed.invalid -- \
  bash -c "$ASK" ask 'CONNECT one.invalid:8443 HTTP/1.1 Request (file descriptor 1): CONNECT listed.invalid:443 '
names "in a request with a space too many" '?one.invalid:8443' listed.invalid -- bash -c "$ASK" ask 'CONNECT  one.invalid:8443 HTTP/1.1'
names "in a request whose path ends as the served port does" 'one.invalid:8443?:443' listed.invalid -- \
  bash -c "$ASK" ask 'CONNECT one.invalid:8443/:443 HTTP/1.1'
names "in a request with a space too many, to a host named like the protocol" '?HTTP.invalid:8443' listed.invalid -- \
  bash -c "$ASK" ask 'CONNECT  HTTP.invalid:8443 HTTP/1.1'
names "in a request with no protocol" 'CONNECT?one.invalid:443' listed.invalid -- bash -c "$ASK" ask 'CONNECT one.invalid:443'
names "in a request with a protocol the proxy doesn't know" one.invalid listed.invalid -- bash -c "$ASK" ask 'GET http://one.invalid/ HTTP/x'
names "in a request that gives a listed one as its user" 'GET?http:??listed.invalid??one.invalid??HTTP?1.1' listed.invalid -- \
  bash -c "$ASK" ask 'GET http://listed.invalid?@one.invalid/ HTTP/1.1'
names "in a request that gives a listed one and a backslash as its user" 'GET?http:??listed.invalid??one.invalid??HTTP?1.1' listed.invalid -- \
  bash -c "$ASK" ask 'GET http://listed.invalid\@one.invalid/ HTTP/1.1'
names "in a request with a byte that is no character" 'GET?http:???one.invalid??HTTP?1.1' listed.invalid -- \
  bash -c "$ASK" ask $'GET http://\xffone.invalid/ HTTP/1.1'
# The proxy cuts a record at 800 bytes, some of them its prefix.
for pad in {690..715}; do echo "CONNECT $(printf "%${pad}s" '' | tr ' ' a)@one.invalid:4430 HTTP/1.1"; done >"$WORK/box/tree/requests"
box listed.invalid -- bash -c 'while read -r line; do bash -c "$0" ask "$line"; done <requests' "$ASK"
if [ "$(grep -c '^  .*aaa' "$WORK/out")" = 26 ]; then
  ok "in a request whose record is cut short"
else
  fail "in a request whose record is cut short" "$(cat "$WORK/out")"
fi
names "by a DNS query" two.invalid listed.invalid -- bash -c 'getent ahosts two.invalid || true'
# The packet itself, because a C library can refuse to look such a name up.
names "by a DNS query that reads like the record of another" 'two?query?a??listed.invalid' listed.invalid -- bash -c '
  read -r _ resolver </etc/resolv.conf
  exec 3<>"/dev/udp/$resolver/53"
  printf "\0\1\1\0\0\1\0\0\0\0\0\0\23two query[a] listed\7invalid\0\0\1\0\1" >&3
  head -c 1 <&3 >/dev/null'
names "by an IPv4 address" 192.0.2.7 -- bash -c 'curl -sS --noproxy "*" -m 5 https://192.0.2.7 || true'
names "by an IPv4 address, over UDP" 192.0.2.8 -- bash -c 'echo x >/dev/udp/192.0.2.8/53 || true'
[ ! -e /proc/net/if_inet6 ] || names "by an IPv6 address" 2001:db8::7 -- bash -c 'curl -sS --noproxy "*" -m 5 "https://[2001:db8::7]" || true'
names "on the machine itself" 127.0.0.1 -- bash -c "curl --noproxy '' -sS http://127.0.0.1:$PORT/ || true"

echo "what the box holds"
EGRESS_TEST_SECRET=1 passes "none of the caller's environment" -- bash -c '[ -z "${EGRESS_TEST_SECRET+set}" ]'
echo secret >"$WORK/secret"
passes "none of the caller's files in /tmp or its home" -- bash -c "[ ! -e '$WORK/secret' ] && [ ! -e '$HOME/.bashrc' ] && [ ! -e '$ROOT/package.json' ]"
passes "no sockets under /run" -- bash -c '[ -z "$(find /run -type s)" ]'
passes "no write outside itself" -- bash -c '! touch /usr/egress-test 2>/dev/null && ! touch /opt/egress-test 2>/dev/null'
passes "no capabilities, and no way to gain any" -- bash -c 'grep -q "^CapBnd:[[:space:]]*0*$" /proc/self/status && grep -q "^NoNewPrivs:[[:space:]]*1$" /proc/self/status'
# A directory on PATH the machine doesn't have could be the box's to make.
box -- bash -c 'mkdir ~/bin && printf "#!/bin/sh\necho planted\n" >~/bin/setpriv && chmod +x ~/bin/setpriv'
PATH="$HOME/bin:/home/box/home/bin:$PATH" box -- true
if grep -q planted "$WORK/out"; then fail "none of its own programs run as root" "$(cat "$WORK/out")"; else ok "none of its own programs run as root"; fi
passes "no way to change the programs or links of its machine" -- bash -c '! touch /home/box/new 2>/dev/null && ! mv /home/box/home /home/box/old 2>/dev/null'
passes "nothing mounted in what it keeps" -- awk '$5 ~ "^(/home/box/(home|tree)|/tmp)/" { print; found = 1 } END { exit found }' /proc/self/mountinfo
passes "none of the machine's processes" -- bash -c "[ ! -e /proc/$SERVER/fd ] || ! grep -q Bun.serve /proc/$SERVER/cmdline"
box -- bash -c 'echo kept >left && echo kept >~/left && echo kept >/tmp/left'
passes "what an earlier command left in it" -- bash -c '[ "$(cat left ~/left /tmp/left | sort -u)" = kept ]'

echo "a port the proxy needs"
bun -e 'Bun.serve({ fetch: () => new Response("other"), hostname: "0.0.0.0", port: 3128 })' &
OTHER=$!
until (: </dev/tcp/127.0.0.1/3128) 2>/dev/null; do
  kill -0 "$OTHER" || { echo "the other server didn't start" >&2; exit 1; }
  sleep 0.1
done
if box -- true; then fail "in use fails the run" "it passed"; else ok "in use fails the run"; fi
kill "$OTHER"

echo "the machine afterwards"
LEFT="$("${AS_ROOT[@]}" ip netns list; "${AS_ROOT[@]}" nft list tables; ip -o link; pgrep -a 'run-(dnsmasq|tinyproxy)')"
if grep -qE "egress-box|run-" <<<"$LEFT"; then fail "holds nothing of the box's" "$LEFT"; else ok "holds nothing of the box's"; fi

echo
[ "$FAILED" -eq 0 ] || { echo "$FAILED failed" >&2; exit 1; }
echo "all passed"

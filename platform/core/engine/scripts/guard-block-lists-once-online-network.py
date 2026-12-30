#!/usr/bin/env python3
"""The network of guard-block-lists-once-online.sh, made without root.

  enter COMMAND...    runs a command as root of a new user and network
                      namespace, whose one interface, the loopback, is up;
                      Chromium counts no network for it
  as-user COMMAND...  runs a command in that network as a plain user
  link                adds a pair of virtual Ethernet interfaces, joined to
                      each other, brings both up and gives one an address:
                      what Chromium takes for a network coming up. It reaches
                      nothing.

It asks the kernel itself, so the guard needs no `unshare` and no `ip`.
"""

import argparse
import os
import socket
import struct

# linux/netlink.h
NLM_F_REQUEST = 0x1
NLM_F_ACK = 0x4
NLM_F_CREATE = 0x400
NLMSG_ERROR = 2
# linux/rtnetlink.h, linux/if_link.h, linux/if_addr.h, linux/veth.h
RTM_NEWLINK = 16
RTM_NEWADDR = 20
IFLA_IFNAME = 3
IFLA_LINKINFO = 18
IFLA_INFO_KIND = 1
IFLA_INFO_DATA = 2
VETH_INFO_PEER = 1
IFA_ADDRESS = 1
IFA_LOCAL = 2
IFF_UP = 1

NAMES = ("guard0", "guard1")
# One of the addresses kept for examples (RFC 5737).
ADDRESS = "192.0.2.1"


def become(user, namespaces):
    """Moves this process to new namespaces, where it is `user`, of that group."""
    outside = {"uid": os.geteuid(), "gid": os.getegid()}
    os.unshare(os.CLONE_NEWUSER | namespaces)
    # The kernel lets a user without root map a group only after this.
    with open("/proc/self/setgroups", "w") as groups:
        groups.write("deny")
    for kind, number in outside.items():
        with open("/proc/self/%s_map" % kind, "w") as numbers:
            numbers.write("%d %d 1" % (user, number))


def attribute(kind, value):
    size = 4 + len(value)
    return struct.pack("HH", size, kind) + value + bytes(-size % 4)


def link(index, flags):
    """An `ifinfomsg` that sets `flags` on interface `index`."""
    return struct.pack("BxHiII", socket.AF_UNSPEC, 0, index, flags, flags)


def ask(kind, flags, body):
    """Sends the kernel one request and raises the error it answers with."""
    with socket.socket(socket.AF_NETLINK, socket.SOCK_RAW, 0) as kernel:
        kernel.bind((0, 0))
        header = struct.pack(
            "IHHII", 16 + len(body), kind, NLM_F_REQUEST | NLM_F_ACK | flags, 1, 0
        )
        kernel.send(header + body)
        answer = kernel.recv(65536)
    answered = struct.unpack_from("H", answer, 4)[0]
    error = struct.unpack_from("i", answer, 16)[0]
    if answered != NLMSG_ERROR or error != 0:
        raise OSError(-error, "the kernel refused netlink request %d" % kind)


def bring_up(name):
    ask(RTM_NEWLINK, 0, link(socket.if_nametoindex(name), IFF_UP))


def add_link():
    name, peer = (attribute(IFLA_IFNAME, each.encode() + b"\0") for each in NAMES)
    data = attribute(VETH_INFO_PEER, link(0, 0) + peer)
    info = attribute(IFLA_INFO_KIND, b"veth") + attribute(IFLA_INFO_DATA, data)
    ask(RTM_NEWLINK, NLM_F_CREATE, link(0, 0) + name + attribute(IFLA_LINKINFO, info))
    for each in NAMES:
        bring_up(each)
    address = socket.inet_aton(ADDRESS)
    ask(
        RTM_NEWADDR,
        NLM_F_CREATE,
        struct.pack("BBBBi", socket.AF_INET, 24, 0, 0, socket.if_nametoindex(NAMES[0]))
        + attribute(IFA_LOCAL, address)
        + attribute(IFA_ADDRESS, address),
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("what", choices=("enter", "as-user", "link"))
    parser.add_argument("command", nargs=argparse.REMAINDER)
    arguments = parser.parse_args()
    if arguments.what == "link":
        add_link()
        return
    if arguments.what == "enter":
        become(0, os.CLONE_NEWNET)
        bring_up("lo")
    else:
        become(1000, 0)
    os.execvp(arguments.command[0], arguments.command)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""The compositor's end of the control socket, for the guard that asks whether
the engine resolves a chord grabbed by name.

It answers `hello` with a `welcome`, describes a keyboard with `l` on evdev
38 and `XF86AudioPlay` on two keys, a keyboard's and a headset's, and a window, `viewer`, holding a shortcuts inhibitor, then sends `idle`,
which tells the page both have reached it. It prints every line the browser
writes.
"""

import argparse
import json
import os
import socket
import sys
import time

import guard_browser_profiles

SEQUENCE = [
    (
        0.05,
        {
            "type": "shell_config",
            "keys": {"l": [38], "Return": [28], "XF86AudioPlay": [164, 207]},
        },
    ),
    (
        0,
        {
            "type": "app_appeared",
            "app_id": "viewer",
            "title": "Viewer",
            "size": [300, 200],
            "dialog": False,
            "client_frame": False,
            "owner": {"pid": 4343, "uid": 1000, "gid": 1000},
            "toplevel_id": "viewer-listed",
        },
    ),
    (0, {"type": "app_inhibits_shortcuts", "app_id": "viewer", "inhibits": True}),
    (0, {"type": "idle", "idle": True}),
]


def send(connection, message):
    connection.sendall((json.dumps(message) + "\n").encode("utf-8"))
    print("sent: %s" % json.dumps(message), flush=True)


def greet(connection):
    send(connection, {"type": "welcome", "protocol_version": 1})
    send(connection, guard_browser_profiles.message())
    for delay, message in SEQUENCE:
        time.sleep(delay)
        send(connection, message)
    print("sent the sequence", flush=True)


def is_hello(line):
    """Whether `line` is the browser's `hello`.

    The real compositor says nothing before it. The browser drops page-bound
    lines that arrive before the page binds its end of the channel.
    """
    return json.loads(line).get("type") == "hello"


def serve(path):
    if os.path.exists(path):
        os.unlink(path)
    listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    listener.bind(path)
    listener.listen(4)
    print("listening on %s" % path, flush=True)
    while True:
        connection, _ = listener.accept()
        print("a channel connected", flush=True)
        with connection:
            remainder = b""
            while True:
                chunk = connection.recv(65536)
                if not chunk:
                    break
                remainder += chunk
                while b"\n" in remainder:
                    line, remainder = remainder.split(b"\n", 1)
                    print("said: %s" % line.decode("utf-8", "replace"), flush=True)
                    if is_hello(line):
                        greet(connection)
        print("the channel went away", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--socket", required=True, help="path to bind")
    try:
        serve(parser.parse_args().socket)
    except KeyboardInterrupt:
        return 0
    return 0


if __name__ == "__main__":
    sys.exit(main())

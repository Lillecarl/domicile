#!/usr/bin/env python3
"""The compositor's end of the control socket, for the guard that asks whether
an `<app>` routes its own input.

It answers `hello` with a `welcome`, then describes two windows: `term`, whose
surface is 400x200, and `menu`, a popup over it that grabbed the pointer. It
answers every `focus_app` and `focus_chrome` with the `focus_changed` a real
compositor sends, except the second `focus_app`, whose answer never comes,
`lock` and `unlock` with the `locked` it sends, and
prints every line the browser writes -- `said: {...}` -- which is what the
guard reads: the pointer, wheel and key messages the engine sent, in the order
it sent them, in the client's surface coordinates.
"""

import argparse
import json
import os
import socket
import sys
import time

import guard_browser_profiles

SEQUENCE = [
    {
        "type": "app_appeared",
        "app_id": "term",
        "title": "Term",
        "size": [400, 200],
        "dialog": False,
        "client_frame": False,
        "owner": {"pid": 4343, "uid": 1000, "gid": 1000},
        "toplevel_id": "term-listed",
    },
    {
        "type": "popup_placed",
        "app_id": "menu",
        "parent": "term",
        "position": [10, 20],
        "size": [50, 40],
        "grab": True,
    },
]


def send(connection, message):
    connection.sendall((json.dumps(message) + "\n").encode("utf-8"))
    print("sent: %s" % json.dumps(message), flush=True)


def greet(connection, extra):
    send(connection, {"type": "welcome", "protocol_version": 1})
    send(connection, guard_browser_profiles.message())
    for message in SEQUENCE + extra:
        time.sleep(0.05)
        send(connection, message)
    send(connection, {"type": "focus_changed", "app_id": ""})
    print("sent the sequence", flush=True)


def is_hello(line):
    """Whether `line` is the browser's `hello`.

    The real compositor says nothing before it. The browser drops page-bound
    lines that arrive before the page binds its end of the channel.
    """
    return json.loads(line).get("type") == "hello"


def answer(connection, line, asks):
    """What a compositor says back to a line, if anything. `asks` holds each
    `focus_app` before it."""
    message = json.loads(line)
    if message.get("type") == "focus_chrome":
        send(connection, {"type": "focus_changed", "app_id": ""})
    elif message.get("type") == "focus_app":
        asks.append(message)
        # A key is typed while this one's answer is on its way.
        if len(asks) != 2:
            send(connection, {"type": "focus_changed", "app_id": message.get("app_id")})
    elif message.get("type") in ("lock", "unlock"):
        send(connection, {"type": "locked", "locked": message["type"] == "lock"})


def serve(path, extra):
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
            asks = []
            while True:
                chunk = connection.recv(65536)
                if not chunk:
                    break
                remainder += chunk
                while b"\n" in remainder:
                    line, remainder = remainder.split(b"\n", 1)
                    text = line.decode("utf-8", "replace")
                    print("said: %s" % text, flush=True)
                    if is_hello(line):
                        greet(connection, extra)
                    answer(connection, text, asks)
        print("the channel went away", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--socket", required=True, help="path to bind")
    parser.add_argument(
        "--keys",
        action="store_true",
        help="describe a keyboard with `a` on evdev 30, so the shell can grab chords",
    )
    parser.add_argument(
        "--inhibit",
        action="store_true",
        help="`term` holds a shortcuts inhibitor, as a VM viewer does",
    )
    arguments = parser.parse_args()
    extra = []
    if arguments.keys:
        extra.append({"type": "shell_config", "keys": {"a": [30]}})
    if arguments.inhibit:
        extra.append(
            {"type": "app_inhibits_shortcuts", "app_id": "term", "inhibits": True}
        )
    try:
        serve(arguments.socket, extra)
    except KeyboardInterrupt:
        return 0
    return 0


if __name__ == "__main__":
    sys.exit(main())

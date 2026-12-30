#!/usr/bin/env python3
"""The compositor's end of the control socket, for the guard that asks whether
`searchFiles()` settles with its answer.

It answers `hello` with a `welcome`, then answers every search in the order
they came, so `old` is answered before `new`, and prints every line the
browser writes. With `--dies-on <query>` it exits, answering nothing, when that
search comes, as a compositor that crashed over it does.
"""

import argparse
import json
import os
import socket
import sys

import guard_browser_profiles

def answer(ask, dies_on):
    if ask.get("type") == "search_files":
        query = ask["query"]
        if query == dies_on:
            print("died on: %s" % query, flush=True)
            sys.exit(0)
        return {"type": "found_files", "query": query, "files": [query + ".txt"],
                "matched": 1, "indexing": False}
    return None



def send(connection, message):
    connection.sendall((json.dumps(message) + "\n").encode("utf-8"))
    print("sent: %s" % json.dumps(message), flush=True)


def is_hello(line):
    """Whether `line` is the browser's `hello`.

    The real compositor says nothing before it. The browser drops page-bound
    lines that arrive before the page binds its end of the channel.
    """
    return json.loads(line).get("type") == "hello"


def serve(path, dies_on):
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
                        send(connection, {"type": "welcome", "protocol_version": 1})
                        send(connection, guard_browser_profiles.message())
                    reply = answer(json.loads(line), dies_on)
                    if reply is not None:
                        send(connection, reply)
        print("the channel went away", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--socket", required=True, help="path to bind")
    parser.add_argument("--dies-on", help="the search to exit on; none by default")
    arguments = parser.parse_args()
    try:
        serve(arguments.socket, arguments.dies_on)
    except KeyboardInterrupt:
        return 0
    return 0


if __name__ == "__main__":
    sys.exit(main())

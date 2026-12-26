#!/usr/bin/env python3
"""Print the height of each layer of the given widths, from outside the engine.

guard-app-box-keeps-its-size.sh runs it. The layers come from DevTools'
LayerTree domain, down the wire in guard_webview_devtools.py. Prints one
`<width> <height>` line for each width, in order.
"""

import argparse

from guard_webview_devtools import connect, receive, send, shell_target


def heights(connection, widths):
    """Waits for a layer tree that holds every one of `widths`."""
    while True:
        message = receive(connection)
        if message.get("method") != "LayerTree.layerTreeDidChange":
            continue
        found = {
            layer["width"]: layer["height"]
            for layer in message["params"].get("layers", [])
            if layer["width"] in widths
        }
        if len(found) == len(widths):
            return [found[width] for width in widths]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("widths", type=int, nargs="+")
    arguments = parser.parse_args()

    connection = connect(shell_target(arguments.port))
    send(connection, {"id": 1, "method": "LayerTree.enable", "params": {}})
    for width, height in zip(arguments.widths, heights(connection, arguments.widths)):
        print(width, height)
    connection.close()


if __name__ == "__main__":
    main()

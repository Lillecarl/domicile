#!/usr/bin/env python3
"""The https server of the block list guard-block-lists-once-online.sh names,
since the engine fetches a list only over https.

Answers every path with the file at --list, or with a 503 while there is none,
as a server the engine can't reach yet would fail it.
"""

import argparse
import os
import ssl
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class ServesTheList(BaseHTTPRequestHandler):
    """Answers with the server's `list_path`, once it is there."""

    def do_GET(self):  # noqa: N802 - the name is BaseHTTPRequestHandler's
        if not os.path.exists(self.server.list_path):
            self.send_error(503, "the list is not there yet")
            return
        with open(self.server.list_path, "rb") as listed:
            body = listed.read()
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        # To stderr, which the guard keeps.
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--port",
        type=int,
        required=True,
        help="0 for any free one; the serving line names the one taken",
    )
    parser.add_argument("--list", required=True, help="the list to serve")
    parser.add_argument("--cert", required=True, help="a PEM certificate")
    parser.add_argument("--key", required=True, help="the PEM key for --cert")
    arguments = parser.parse_args()

    server = ThreadingHTTPServer(("127.0.0.1", arguments.port), ServesTheList)
    server.list_path = arguments.list
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(arguments.cert, arguments.key)
    server.socket = tls.wrap_socket(server.socket, server_side=True)
    print(
        "serving a block list on 127.0.0.1:%d" % server.server_address[1],
        flush=True,
    )
    server.serve_forever()


if __name__ == "__main__":
    main()

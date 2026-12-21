#!/usr/bin/env python3
"""Serve the page guard-click-activates-tab.sh opens in its browser windows.

A login form: a user field filling the top half and a password field the
bottom half, so a press in either half lands in that field. An agent focuses
one and the person presses the other, so the person's press is a fresh
focusin, as a second click into a login form is.

Prints "serving /page on 127.0.0.1:N" once it listens, which served_port reads.
"""

import argparse
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PATH = "/page"

PAGE = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>a login form</title>
    <style>
      html, body { margin: 0; block-size: 100%; }
      input { display: block; box-sizing: border-box; inline-size: 100%; block-size: 50%; }
    </style>
  </head>
  <body>
    <input id="user" aria-label="user" autocomplete="username" />
    <input id="password" type="password" aria-label="password" autocomplete="current-password" />
  </body>
</html>
"""


class OnePage(BaseHTTPRequestHandler):
    """Answers PATH with the page, and everything else with a 404."""

    def do_GET(self):  # noqa: N802 - the name is BaseHTTPRequestHandler's
        if self.path != PATH:
            self.send_error(404, "this server has one page and it is " + PATH)
            return
        body = PAGE.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True,
                        help="0 for any free one; the serving line names it")
    arguments = parser.parse_args()
    # Loopback only: nothing off this machine should reach a test fixture.
    server = ThreadingHTTPServer(("127.0.0.1", arguments.port), OnePage)
    print("serving %s on 127.0.0.1:%d" % (PATH, server.server_address[1]), flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()

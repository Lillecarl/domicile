#!/usr/bin/env python3
"""Serves the page for guard-agent-load-and-close.sh.

  /slow      starts a page, logs `held`, and finishes it only once /release
             is asked for, so the guard knows the page still loads.
  /release   lets /slow finish.

Logs `serving /slow on 127.0.0.1:<port>` once it listens. Requests are logged to
stderr.
"""

import argparse
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

RELEASED = threading.Event()

HEAD = b"""<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>slow</title></head>
  <body>
    <p>The start of a page that still loads.</p>
"""
TAIL = b"""    <p>Its end.</p>
  </body>
</html>
"""


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/release":
            RELEASED.set()
            self.answer(b"released")
        elif self.path == "/slow":
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(HEAD) + len(TAIL)))
            self.end_headers()
            self.wfile.write(HEAD)
            self.wfile.flush()
            print("held", flush=True)
            RELEASED.wait()
            self.wfile.write(TAIL)
            print("finished", flush=True)
        else:
            self.send_error(404)

    def answer(self, body):
        self.send_response(200)
        self.send_header("Content-Type", "text/plain")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=0)
    port = parser.parse_args().port
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print("serving /slow on 127.0.0.1:%d" % server.server_address[1], flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        sys.exit(0)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Serves the pages guard-extension-events.sh opens.

- `/page` has an icon, `/icon.png`, and `guardPlay()` and `guardStop()`, which
  start and stop a tone.
- `/child` is what `/page` opens. It has no icon.

Prints "serving /page on 127.0.0.1:N" once it listens, which served_port reads.
"""

import argparse
import base64
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# One opaque pixel.
ICON = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9"
    "awAAAABJRU5ErkJggg=="
)

PAGE = b"""<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <link rel="icon" type="image/png" href="/icon.png" />
    <title>a page with an icon and a tone</title>
    <script>
      let context;
      globalThis.guardPlay = () => {
        context = new AudioContext();
        const tone = new OscillatorNode(context, { frequency: 440 });
        tone.connect(context.destination);
        tone.start();
      };
      globalThis.guardStop = () => context.close();
    </script>
  </head>
  <body></body>
</html>
"""

CHILD = b"""<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <link rel="icon" href="data:," />
    <title>a page another opened</title>
  </head>
  <body></body>
</html>
"""

ANSWERS = {
    "/page": ("text/html; charset=utf-8", PAGE),
    "/child": ("text/html; charset=utf-8", CHILD),
    "/icon.png": ("image/png", ICON),
}


class Pages(BaseHTTPRequestHandler):
    """Answers the paths of ANSWERS, and everything else with a 404."""

    def do_GET(self):  # noqa: N802 - the name is BaseHTTPRequestHandler's
        if self.path not in ANSWERS:
            self.send_error(404, "this server has no " + self.path)
            return
        kind, body = ANSWERS[self.path]
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        # So one run is not served from another's HTTP cache.
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        # Logged so a failure shows whether the page and its icon were asked for.
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--port",
        type=int,
        required=True,
        help="0 for any free one; the serving line names the one taken",
    )
    arguments = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", arguments.port), Pages)
    # Flushed before serve_forever: the guard waits on this line.
    print("serving /page on 127.0.0.1:%d" % server.server_address[1], flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()

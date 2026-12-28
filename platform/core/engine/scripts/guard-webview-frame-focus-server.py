#!/usr/bin/env python3
"""Serves the page with fields in frames for guard-webview-frame-focus.sh.

  /page    three fields, each filling a third of the page: its own (`page`),
           one in a frame of its site (`same`) and one in a cross-site frame
           (`cross`)
  /field   a frame's field, named by its query

The page is 127.0.0.1's and the cross-site frame localhost's. Two ports on one
host would be the same site.

Each field logs `GUARD caret <name>=true` when it has the keyboard, and
`=false` when it no longer does.
"""

import argparse
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

PAGE = "/page"
FIELD = "/field"

HEAD = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>fields in frames</title>
    <style>
      html, body { margin: 0; height: 100%; }
      body { display: flex; flex-direction: column; }
      iframe, textarea { flex: 1; border: 0; min-height: 0; }
    </style>
  </head>
  <body>
    <textarea></textarea>
"""

# Read on a timer: a field whose document loses the focus hears nothing when
# another frame's process takes it.
WATCH = """    <script>
      const name = "%s";
      const field = document.querySelector("textarea");
      let had = false;
      setInterval(() => {
        const has = document.hasFocus() && document.activeElement === field;
        if (has !== had) {
          had = has;
          console.log(`GUARD caret ${name}=${has}`);
        }
      }, 50);
%s    </script>
  </body>
</html>
"""

LOADED = """      addEventListener("load", () => {
        console.log("GUARD page-loaded");
      });
"""

FRAMES = """    <iframe src="{field}?same"></iframe>
    <iframe src="http://localhost:{port}{field}?cross"></iframe>
"""


class FieldsInFrames(BaseHTTPRequestHandler):
    """Answers the two paths, and everything else with a 404."""

    def do_GET(self):  # noqa: N802 - the name is BaseHTTPRequestHandler's
        asked = urlsplit(self.path)
        if asked.path == PAGE:
            port = self.server.server_address[1]
            frames = FRAMES.format(field=FIELD, port=port)
            self.answer(HEAD + frames + WATCH % ("page", LOADED))
        elif asked.path == FIELD and asked.query in ("same", "cross"):
            self.answer(HEAD + WATCH % (asked.query, ""))
        else:
            self.send_error(404, "this server has two paths and that is neither")

    def answer(self, page):
        encoded = page.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(encoded)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(encoded)

    def log_message(self, fmt, *args):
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

    # Loopback only: nothing outside this machine should reach the fixture.
    server = ThreadingHTTPServer(("127.0.0.1", arguments.port), FieldsInFrames)
    # Flushed before serve_forever, since the guard waits for this line.
    print("serving %s on 127.0.0.1:%d" % (PAGE, server.server_address[1]), flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()

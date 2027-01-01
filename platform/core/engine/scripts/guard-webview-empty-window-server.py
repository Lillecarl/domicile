#!/usr/bin/env python3
"""Serves the pages guard-webview-empty-window.sh clicks through.

  /opener    two target="_blank" links, each filling half of the page: /file
             on top, and a `domicile-guard:` link below. Logs
             `GUARD opener-loaded`.
  /control   the same page, whose top link is /then-file.
  /then-file a page that loads, logs `GUARD page-loaded`, and goes to /file
             4 s later, so its window has something to show.
  /file      a few bytes as an attachment, sent at once.
"""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

FILE_NAME = "guard-empty-window.txt"

OPENER_PAGE = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>links that load no page</title>
    <style>
      a { display: block; position: fixed; inset-inline: 0; height: 50%%; }
      #top { inset-block-start: 0; background: #204060; }
      #bottom { inset-block-end: 0; background: #402060; }
    </style>
  </head>
  <body>
    <a id="top" href="%s" target="_blank">a file</a>
    <a id="bottom" href="domicile-guard:hello" target="_blank">an app</a>
    <script>console.log("GUARD opener-loaded");</script>
  </body>
</html>
"""

THEN_FILE_PAGE = """<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>a page, then a file</title></head>
  <body>
    <script>
      console.log("GUARD page-loaded");
      // Well after the shell drew the window, so the question is heard
      // whether or not the engine holds an early one.
      setTimeout(() => {
        location.href = "/file";
      }, 4000);
    </script>
  </body>
</html>
"""


class Pages(BaseHTTPRequestHandler):
    """Answers the paths above, and everything else with a 404."""

    def do_GET(self):  # noqa: N802 - the name is BaseHTTPRequestHandler's
        """Serves the path asked for."""
        pages = {
            "/opener": OPENER_PAGE % "/file",
            "/control": OPENER_PAGE % "/then-file",
            "/then-file": THEN_FILE_PAGE,
        }
        if self.path in pages:
            self.answer(pages[self.path], "Content-Type", "text/html; charset=utf-8")
        elif self.path == "/file":
            self.answer(
                "a file", "Content-Disposition", f'attachment; filename="{FILE_NAME}"'
            )
        else:
            self.send_error(404)

    def answer(self, body, header, value):
        """Sends `body` with one header of its own."""
        encoded = body.encode("utf-8")
        self.send_response(200)
        self.send_header(header, value)
        self.send_header("Content-Length", str(len(encoded)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(encoded)


def main():
    """Serves until killed."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True, help="0 for any free one")
    arguments = parser.parse_args()
    # Loopback only: nothing outside this machine should reach the fixture.
    server = ThreadingHTTPServer(("127.0.0.1", arguments.port), Pages)
    # Flushed before serve_forever, since the guard waits for this line.
    print(f"serving /opener on 127.0.0.1:{server.server_address[1]}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()

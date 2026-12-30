#!/usr/bin/env python3
"""Serve the page guard-agent-input-keeps-focus.sh opens in a browser window.

One text field filling the page, so a press anywhere lands in it. The page
logs, as console lines the engine writes to its log:

  GUARD guest-loaded           the page ran
  GUARD guest-mousedown        a press reached the page
  GUARD guest-field-focus      the field took focus, with focus events: the
                               page has page focus of its own
  GUARD guest-input value=…    the field's value, after each input to it
  GUARD guest-has-focus value=…
                               document.hasFocus(), after each change
  GUARD guest-visibility state=…
                               document.visibilityState, at load and after
                               each change

/linked is the same page with a picture in a link under the field, for
guard-agent-clipboard.sh: the link is to /opened, and the picture is
/picture.svg.

Prints "serving /page on 127.0.0.1:N" once it listens, which served_port reads.
"""

import argparse
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PATH = "/page"
LINKED = "/linked"
PICTURE = "/picture.svg"

PAGE = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>an agent's browser window</title>
    <style>
      html, body { margin: 0; block-size: 100%; }
      input { box-sizing: border-box; inline-size: 100%; block-size: 100%; }
    </style>
  </head>
  <body>
    <input id="field" aria-label="the agent's field" />
    <script>
      const say = (what) => {
        console.log(`GUARD ${what}`);
      };
      const field = document.getElementById("field");
      addEventListener("mousedown", () => {
        say("guest-mousedown");
      });
      field.addEventListener("focus", () => {
        say("guest-field-focus");
      });
      field.addEventListener("input", () => {
        say(`guest-input value=${field.value}`);
      });
      const hasFocus = () => {
        say(`guest-has-focus value=${document.hasFocus()}`);
      };
      addEventListener("focus", hasFocus);
      addEventListener("blur", hasFocus);
      const visibility = () => {
        say(`guest-visibility state=${document.visibilityState}`);
      };
      document.addEventListener("visibilitychange", visibility);
      visibility();
      say("guest-loaded");
    </script>
  </body>
</html>
"""

# The field fills the top half, and the picture in its link the bottom one.
LINKED_PAGE = PAGE.replace(
    "    </style>",
    """      input { block-size: 50%; }
      a, img { display: block; inline-size: 100%; }
      a { position: fixed; inset-block: 50% 0; }
      img { block-size: 100%; }
    </style>""",
).replace(
    "    <script>",
    """    <a href="/opened"><img alt="a picture" src="/picture.svg" /></a>
    <script>""",
)

PICTURE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>'

SERVED = {
    PATH: ("text/html; charset=utf-8", PAGE),
    LINKED: ("text/html; charset=utf-8", LINKED_PAGE),
    PICTURE: ("image/svg+xml", PICTURE_SVG),
}


class FieldPages(BaseHTTPRequestHandler):
    """Answers SERVED's paths, and everything else with a 404."""

    def do_GET(self):  # noqa: N802 - the name is BaseHTTPRequestHandler's
        if self.path not in SERVED:
            self.send_error(404, "this server has " + ", ".join(SERVED))
            return
        content_type, text = SERVED[self.path]
        body = text.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", content_type)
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
    server = ThreadingHTTPServer(("127.0.0.1", arguments.port), FieldPages)
    print("serving %s on 127.0.0.1:%d" % (PATH, server.server_address[1]), flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()

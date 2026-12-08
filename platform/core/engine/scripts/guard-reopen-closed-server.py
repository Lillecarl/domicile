#!/usr/bin/env python3
"""The page guard-reopen-closed.sh shows in a browser window.

At `?step=1` it goes on to `?step=2` once loaded, as a link would, so the
window's back and forward list holds two entries. Each load logs its step and
`history.length` to the console, which the engine writes to its log:

  GUARD page step=N history=H

so the guard tells a window restored at step 2 with its list (history=2) from
one that loaded step 1 again or lost its list.

Served over HTTP for guard-webview-guest-page.py's reason: `crux` reaches no
arbitrary host, and a bundled fixture cannot change under the guard.
"""

import argparse
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

# The only path served. Not "/", so a stray request gets a 404 instead of the
# page under test.
PATH = "/page"

PAGE = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>a page that says which step it is</title>
  </head>
  <body>
    <script>
      const step = new URLSearchParams(location.search).get("step");
      console.log(`GUARD page step=${step} history=${history.length}`);
      if (step === "1") {
        addEventListener("load", () => {
          setTimeout(() => location.assign("?step=2"), 0);
        });
      }
    </script>
  </body>
</html>
"""


class SaysItsStep(BaseHTTPRequestHandler):
    """Answers PATH with the page, and everything else with a 404."""

    def do_GET(self):  # noqa: N802 - the name is BaseHTTPRequestHandler's
        if urlsplit(self.path).path != PATH:
            self.send_error(404, "this server has one page and it is " + PATH)
            return

        body = PAGE.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        # Never from the cache, so a restored entry reaches the page again.
        self.send_header("Cache-Control", "no-store")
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
    arguments = parser.parse_args()

    # 127.0.0.1, not 0.0.0.0: nothing off this machine should reach a guard's
    # fixture.
    server = ThreadingHTTPServer(("127.0.0.1", arguments.port), SaysItsStep)
    print(
        "serving a page that says which step it is on 127.0.0.1:%d"
        % server.server_address[1],
        flush=True,
    )
    server.serve_forever()


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""The page guard-profile-routing.sh shows in a browser window, at two hosts.

The page logs which host it is at and its `document.visibilityState`, on load
and on every `visibilitychange`, so the guard tells the page a window moved to
from the one it left. It logs to the console, which the engine writes to its
log:

  GUARD page-loaded at=HOST          the page ran at HOST
  GUARD state=visible|hidden at=HOST its visibility, then each change

For `/page?as=NAME` each line ends in ` as=NAME load=N`, N counting that
address's pages from 1, so the guard tells a page loaded again from the one
before. Two more paths show no page:

  /file     a download
  /nothing  a 204

Served over HTTP for guard-webview-guest-page.py's reason: `crux` reaches no
arbitrary host, and a bundled fixture cannot change under the guard. The guard
reaches it as 127.0.0.1, which no site names, and as localhost, which the
config's sites put in another profile. At /slow it answers nothing for a minute,
so a navigation there is still on its way when the next one starts.
"""

import argparse
import sys
import time
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

# The page's path. Not "/", so a stray request gets a 404 instead of the page
# under test.
PATH = "/page"
SLOW = "/slow"

PAGE = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>a page that says where it is and whether it is shown</title>
  </head>
  <body>
    <script>
      const as = new URLSearchParams(location.search).get("as");
      const at =
        location.hostname + (as === null ? "" : ` as=${as} load=LOAD`);
      const report = () => {
        console.log(`GUARD state=${document.visibilityState} at=${at}`);
      };
      console.log(`GUARD page-loaded at=${at}`);
      report();
      document.addEventListener("visibilitychange", report);
    </script>
  </body>
</html>
"""


# How many times each address's page was served.
LOADS = Counter()


class SaysWhereItIs(BaseHTTPRequestHandler):
    """Answers PATH with the page, SLOW with nothing in time, /file with a
    download, /nothing with a 204, and everything else with a 404."""

    def do_GET(self):  # noqa: N802 - the name is BaseHTTPRequestHandler's
        path = urlsplit(self.path).path
        if path == SLOW:
            time.sleep(60)
            self.close_connection = True
            return
        if path == "/nothing":
            self.send_response(204)
            self.end_headers()
            return
        if path not in (PATH, "/file"):
            self.send_error(404, "this server has " + PATH + " and " + SLOW)
            return

        self.send_response(200)
        if path == PATH:
            LOADS[self.path] += 1
            body = PAGE.replace("LOAD", str(LOADS[self.path])).encode("utf-8")
            self.send_header("Content-Type", "text/html; charset=utf-8")
        else:
            body = b"a file\n"
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Disposition", 'attachment; filename="file.bin"')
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
    arguments = parser.parse_args()

    # 127.0.0.1, not 0.0.0.0: nothing off this machine should reach a guard's
    # fixture.
    server = ThreadingHTTPServer(("127.0.0.1", arguments.port), SaysWhereItIs)
    print(
        "serving a page that says where it is on 127.0.0.1:%d"
        % server.server_address[1],
        flush=True,
    )
    server.serve_forever()


if __name__ == "__main__":
    main()

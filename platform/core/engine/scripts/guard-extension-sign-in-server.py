#!/usr/bin/env python3
"""Serves the pages guard-extension-sign-in.sh loads.

  /start    a page whose window tells the extension where this site is
  /sign-in  a sign-in page. With `?step=allow` it goes to the address in
            `?back=`, with a code, once the user can see it; with any other
            step it stays
"""

import argparse
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

START = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>the guard's page</title>
  </head>
  <body></body>
</html>
"""

SIGN_IN = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>a sign-in page</title>
  </head>
  <body>
    <script>
      const query = new URLSearchParams(location.search);
      console.log(`GUARD loaded ${query.get("step")}`);
      const allow = () => {
        if (document.visibilityState === "visible") {
          console.log(`GUARD seen ${query.get("step")}`);
          if (query.get("step") === "allow") {
            location.href = `${query.get("back")}?code=guard`;
          }
        } else {
          setTimeout(allow, 100);
        }
      };
      setTimeout(allow, 1000);
    </script>
  </body>
</html>
"""


class Site(BaseHTTPRequestHandler):
    """Answers the paths above, and everything else with a 404."""

    def do_GET(self):  # noqa: N802 - the name is BaseHTTPRequestHandler's
        page = {"/start": START, "/sign-in": SIGN_IN}.get(urlsplit(self.path).path)
        if page is None:
            self.send_error(404, "this server has two pages")
        else:
            encoded = page.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(encoded)))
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
    server = ThreadingHTTPServer(("127.0.0.1", arguments.port), Site)
    # Flushed before serve_forever, since the guard waits for this line.
    print("serving the site on 127.0.0.1:%d" % server.server_address[1], flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Serves the page guard-webview-print.sh prints, and answers for the desktop's
print portal.

  /page     logs `GUARD page-loaded`, then `GUARD page-beforeprint N` and
            `GUARD page-afterprint N` around each print, numbered from 1. After
            the first print ends, it prints itself with `window.print()`, so
            the second print is the page's own. After that one it takes a title
            D-Bus refuses and prints itself once more.

On the session bus it owns org.freedesktop.portal.Desktop. For each dialog the
engine asks it for, it prints `PRINT <title>` and refuses, as a person who
closes the dialog would.

Served over HTTP because `crux` cannot reach arbitrary hosts.
"""

import argparse
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from guard_session_bus import METHOD_CALL, Bus, Reader, Writer

PORTAL = "org.freedesktop.portal.Desktop"
# The print portal's version the stand-in claims, the newest there is.
PORTAL_VERSION = 4

PAGE = "/page"

PAGE_HTML = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>a page to print</title>
  </head>
  <body>
    <p>A page to print.</p>
    <script>
      const say = (what) => {
        console.log(`GUARD ${what}`);
      };

      // Chrome ignores a window.print() within 2 s of the page's last one.
      const BETWEEN_PRINTS_MS = 2500;

      let prints = 0;
      addEventListener("beforeprint", () => {
        prints += 1;
        say(`page-beforeprint ${prints}`);
      });
      // A timeout, so each print starts after the last has returned.
      addEventListener("afterprint", () => {
        say(`page-afterprint ${prints}`);
        if (prints === 2) {
          document.title = "a title with a noncharacter \\uFFFE";
        }
        if (prints < 3) {
          setTimeout(() => {
            window.print();
          }, BETWEEN_PRINTS_MS);
        }
      });

      say("page-loaded");
    </script>
  </body>
</html>
"""


class OnePage(BaseHTTPRequestHandler):
    """Answers the path above, and everything else with a 404."""

    def do_GET(self):  # noqa: N802 - the name is BaseHTTPRequestHandler's
        if self.path != PAGE:
            self.send_error(404, "this server has one page and that is not it")
            return

        encoded = PAGE_HTML.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(encoded)))
        # So a run is never served a cached page from an earlier run.
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(encoded)

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))


def answer_portal(address):
    bus = Bus(address)
    bus.take_name(PORTAL)
    while True:
        call = bus.receive()
        if call["kind"] != METHOD_CALL:
            continue
        member = call.get("member")
        if member == "Get":
            version = Writer()
            version.signature("u")
            version.uint32(PORTAL_VERSION)
            bus.reply(call, "v", bytes(version.data))
        elif member == "PreparePrint":
            read = Reader(call["body"])
            read.take("s")  # The window the dialog is for.
            print(f"PRINT {read.take('s')}", flush=True)
            bus.refuse(call, "org.freedesktop.portal.Error.Failed")
        else:
            bus.refuse(call, "org.freedesktop.DBus.Error.UnknownMethod")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--port",
        type=int,
        required=True,
        help="0 for any free one; the serving line names the one taken",
    )
    arguments = parser.parse_args()

    address = os.environ["DBUS_SESSION_BUS_ADDRESS"]
    threading.Thread(target=answer_portal, args=(address,), daemon=True).start()

    # Loopback only: nothing outside this machine should reach the fixture.
    server = ThreadingHTTPServer(("127.0.0.1", arguments.port), OnePage)
    # Flushed before serve_forever, since the guard waits for this line.
    print("serving %s on 127.0.0.1:%d" % (PAGE, server.server_address[1]), flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()

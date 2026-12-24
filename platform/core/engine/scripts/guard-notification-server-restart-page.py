#!/usr/bin/env python3
"""The page guard-notification-server-restart.sh shows in a browser window.

It shows `from-the-page` with `new Notification` and `from-the-worker` through
its service worker's registration. Once the guard asks for `/again`, it shows
`from-the-worker-again` too. It logs to the console, which the engine writes to
its log:

  GUARD given=<n>   how many getNotifications() gives, on each change
  GUARD closed      `from-the-page` heard `close`
"""

import argparse
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PAGE = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>a page that notifies twice</title>
  </head>
  <body>
    <script type="module">
      new Notification("from-the-page").addEventListener("close", () => {
        console.log("GUARD closed");
      });

      await navigator.serviceWorker.register("/worker.js");
      const registration = await navigator.serviceWorker.ready;
      await registration.showNotification("from-the-worker");

      let given;
      const count = async (asked) => {
        while (!asked()) {
          const { length } = await registration.getNotifications();
          if (length !== given) {
            given = length;
            console.log(`GUARD given=${given}`);
          }
          await new Promise((resolve) => {
            setTimeout(resolve, 250);
          });
        }
      };

      let again = false;
      const counted = count(() => again);
      await fetch("/asked-again");
      again = true;
      // Not while it counts: getNotifications() drops one that is stored and
      // not yet shown.
      await counted;
      await registration.showNotification("from-the-worker-again");
      await count(() => false);
    </script>
  </body>
</html>
"""

# A page needs a worker that is active, not one that does anything.
WORKER = "// Nothing to do: the page notifies through the registration.\n"

AGAIN = threading.Event()


class Page(BaseHTTPRequestHandler):
    """Answers `/`, `/worker.js`, `/again`, and `/asked-again` once `/again`
    was asked for. Everything else is a 404."""

    def do_GET(self):  # noqa: N802 - the name is BaseHTTPRequestHandler's
        if self.path == "/":
            self.answer(PAGE, "text/html; charset=utf-8")
        elif self.path == "/worker.js":
            self.answer(WORKER, "text/javascript")
        elif self.path == "/again":
            AGAIN.set()
            self.answer("", "text/plain")
        elif self.path == "/asked-again":
            AGAIN.wait()
            self.answer("", "text/plain")
        else:
            self.send_error(404, "this server has one page and its worker")

    def answer(self, text, kind):
        body = text.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", kind)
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
    server = ThreadingHTTPServer(("127.0.0.1", arguments.port), Page)
    print(
        "serving a page that notifies on 127.0.0.1:%d" % server.server_address[1],
        flush=True,
    )
    server.serve_forever()


if __name__ == "__main__":
    main()

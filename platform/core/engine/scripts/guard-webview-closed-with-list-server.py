#!/usr/bin/env python3
"""Serves the page guard-webview-closed-with-list.sh opens a list on.

  /page   a <select> over the whole page. Logs `GUARD list-open` once its list
          shows, then closes itself.
  /other  a page of the same site, which shares the first one's renderer.

Served over HTTP because `crux` cannot reach arbitrary hosts.
"""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PAGES = {
    "/page": """<!doctype html>
<title>a page with a list</title>
<style>
  body { margin: 0; }
  select { height: 100vh; width: 100vw; }
</style>
<select>
  <option>one</option>
  <option>two</option>
</select>
<script>
  const list = document.querySelector("select");
  const watch = setInterval(() => {
    if (list.matches(":open")) {
      clearInterval(watch);
      console.log("GUARD list-open");
      // Time for the list to be drawn.
      setTimeout(() => window.close(), 500);
    }
  }, 50);
</script>
""",
    "/other": """<!doctype html>
<title>another page of the site</title>
""",
}


class Pages(BaseHTTPRequestHandler):
    """Answers the paths above, and everything else with a 404."""

    def do_GET(self):
        page = PAGES.get(self.path)
        if page is None:
            self.send_error(404)
        else:
            body = page.encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True, help="0 for any free one")
    server = ThreadingHTTPServer(("127.0.0.1", parser.parse_args().port), Pages)
    # Flushed before serve_forever, since the guard waits for this line.
    print("serving /page on 127.0.0.1:%d" % server.server_address[1], flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()

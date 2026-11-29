#!/usr/bin/env python3
"""The pages guard-popup-blocking.sh shows, at two sites.

`/page?as=ID` is the page a browser window in profile ID opens at 127.0.0.1.
As it loads, with no click, it opens two windows and loads one script, and
logs, to the console the engine writes to its log, what each did:

  GUARD popups as=ID noclick=X listed=X request=Y

each X `opened` when `window.open()` returned a window and `blocked` when it
returned null, and Y `loaded` or `blocked`:

  noclick  127.0.0.1/opened?what=noclick   a window nothing names
  listed   localhost/popad/win             a window the list's `$popup` rule
                                           names
  request  localhost/popad/req.js          a script at an address the same
                                           rule names, which names no request

`/opened?as=ID&what=WHAT` and `/popad/win?as=ID` log, once they load:

  GUARD opened as=ID what=WHAT opener=Z

Z `yes` when the page can reach the one that opened it (`window.opener`) and
`no` when it can't, as one the shell opened after all.

For `as=popunder` and `as=tabunder`, `/page` is instead one button over the
whole page, which the guard clicks. It logs `GUARD under-ready as=ID` once it
loaded. The click opens `127.0.0.1/opened?what=ID-win`, which is let through,
and once that window has loaded the page tries to leave on its own, with the
click spent on the window:

  popunder  for localhost/punder/land, which the list's `$popunder` rule
            names with the window's page as the context
  tabunder  once the shell has hidden it, for localhost/landing, another
            site

Just before it tries, it logs whether its window opened:

  GUARD under as=ID win=X

X as above. Whether it stayed is the shell's to read, once the engine lists
the navigation it stopped (guard-popup-blocking.js's `GUARD stayed`). `/punder/land?as=ID` and
`/landing?as=ID` log, once they load, which the shell's "Go there" does:

  GUARD landed as=ID

This server logs each page and script it is asked for but `/page`, to its
stdout:

  GUARD served as=ID what=WHAT

so a window that was blocked is one whose page the server never served.
Served over HTTP for guard-webview-guest-page.py's reason: `crux` reaches no
arbitrary host, and a bundled fixture cannot change under the guard.
"""

import argparse
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

PAGE = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>a page that opens windows on its own</title>
  </head>
  <body>
    <p>a page that opens windows on its own</p>
    <script>
      const as = new URLSearchParams(location.search).get("as");
      const port = location.port;
      const opened = (url) => (window.open(url) ? "opened" : "blocked");
      const noclick = opened(
        `http://127.0.0.1:${port}/opened?as=${as}&what=noclick`,
      );
      const listed = opened(`http://localhost:${port}/popad/win?as=${as}`);
      new Promise((resolve) => {
        const script = document.createElement("script");
        script.src = `http://localhost:${port}/popad/req.js?as=${as}`;
        script.onload = () => resolve("loaded");
        script.onerror = () => resolve("blocked");
        document.head.append(script);
      }).then((request) => {
        console.log(
          `GUARD popups as=${as} noclick=${noclick} listed=${listed} ` +
            `request=${request}`,
        );
      });
    </script>
  </body>
</html>
"""

UNDER = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>a page that opens a window and leaves behind it</title>
  </head>
  <body>
    <button
      id="go"
      style="position: fixed; inset: 0; inline-size: 100%; block-size: 100%"
    >
      open
    </button>
    <script>
      const as = new URLSearchParams(location.search).get("as");
      const port = location.port;
      const away =
        as === "popunder"
          ? `http://localhost:${port}/punder/land?as=${as}`
          : `http://localhost:${port}/landing?as=${as}`;
      const until = (ready, then) => {
        const tick = () => (ready() ? then() : setTimeout(tick, 100));
        tick();
      };
      let clicked = false;
      document.getElementById("go").addEventListener("click", () => {
        if (clicked) return;
        clicked = true;
        const win = window.open(
          `http://127.0.0.1:${port}/opened?as=${as}&what=${as}-win`,
        );
        const loaded = () => {
          try {
            return (
              win.location.pathname === "/opened" &&
              win.document.readyState === "complete"
            );
          } catch {
            return false;
          }
        };
        // A popunder leaves while it shows; a tab-under once it is hidden,
        // as a tab behind the window it opened.
        const ready =
          as === "popunder"
            ? loaded
            : () => loaded() && document.visibilityState === "hidden";
        until(
          () => win === null || ready(),
          () => {
            console.log(
              `GUARD under as=${as} win=${win ? "opened" : "blocked"}`,
            );
            if (win !== null) location.href = away;
          },
        );
      });
      console.log(`GUARD under-ready as=${as}`);
    </script>
  </body>
</html>
"""

LANDED = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>where a page tried to go</title>
  </head>
  <body>
    <p>where a page tried to go</p>
    <script>
      const as = new URLSearchParams(location.search).get("as");
      console.log(`GUARD landed as=${as}`);
    </script>
  </body>
</html>
"""

OPENED = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>a window a page opened</title>
  </head>
  <body>
    <p>a window a page opened</p>
    <script>
      const query = new URLSearchParams(location.search);
      console.log(
        `GUARD opened as=${query.get("as")} what=${query.get("what")} ` +
          `opener=${window.opener ? "yes" : "no"}`,
      );
    </script>
  </body>
</html>
"""

# A profile id, as the config allows one, and what a window is for. Anything
# else is not logged as-is.
ID = re.compile(r"^[a-z0-9-]+$")


class TwoSites(BaseHTTPRequestHandler):
    """Answers /page, the windows and the script, and the rest with a 404."""

    def do_GET(self):  # noqa: N802 - the name is BaseHTTPRequestHandler's
        url = urlsplit(self.path)
        query = parse_qs(url.query)
        as_ = query.get("as", [""])[0]
        what = query.get("what", ["listed"])[0]
        paths = (
            "/page",
            "/opened",
            "/popad/win",
            "/popad/req.js",
            "/punder/land",
            "/landing",
        )
        if url.path not in paths or not (
            ID.match(as_) and ID.match(what)
        ):
            self.send_error(
                404,
                "this server has /page?as=ID, /opened?as=ID&what=WHAT, "
                "/popad/win?as=ID, /popad/req.js?as=ID, /punder/land?as=ID "
                "and /landing?as=ID",
            )
            return

        if url.path == "/page":
            page = UNDER if as_ in ("popunder", "tabunder") else PAGE
            body = page.encode("utf-8")
            kind = "text/html; charset=utf-8"
        elif url.path in ("/punder/land", "/landing"):
            print("GUARD served as=%s what=landing" % as_, flush=True)
            body = LANDED.encode("utf-8")
            kind = "text/html; charset=utf-8"
        elif url.path == "/popad/req.js":
            print("GUARD served as=%s what=request" % as_, flush=True)
            body = b"// a script that ran\n"
            kind = "text/javascript"
        else:
            print("GUARD served as=%s what=%s" % (as_, what), flush=True)
            body = OPENED.encode("utf-8")
            kind = "text/html; charset=utf-8"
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
    # fixture. localhost reaches it too.
    server = ThreadingHTTPServer(("127.0.0.1", arguments.port), TwoSites)
    print(
        "serving two sites' pages on 127.0.0.1:%d" % server.server_address[1],
        flush=True,
    )
    server.serve_forever()


if __name__ == "__main__":
    main()

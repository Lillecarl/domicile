#!/usr/bin/env python3
"""Serves the page that webview guards show in a window.

Served on loopback because crux cannot reach outside hosts.

The page logs to the console, which the engine writes to its log:

  GUARD guest-loaded             a guest was created, attached and navigated
  GUARD guest-keydown code=…     a key reached the page
  GUARD guest-mousedown x=… y=…  a press reached the page, at these coordinates
                                 (trusted=false when clickMatch() made it)
  GUARD guest-window-focus       the page's window took focus
  GUARD guest-resized width=…    the page's CSS width changed, as on zoom

guest-loaded, guest-mousedown and guest-resized are asserted. guest-keydown
and guest-window-focus are diagnostics only: a headless window may get no key
or focus events. A press is routed by hit test, not focus, so guest-mousedown
arrives either way.

At /grows it serves the same page, which also adds a `<p class="grown">` to
itself five seconds after it loads, for guard-webview-count-matches.sh to hear
a count change.

At /pick it serves the same page with a button at 40,40, 100 by 50, for
guard-webview-pick.sh. The page says `GUARD guest-mousemove x=… y=…` for each
move that reaches it, and a click on the button moves it to 40,240. Beside it,
at 300,40, is a frame of the same process, as big.

At /login it serves a login form, with fields a password manager must leave
alone, that says what each field hears and holds, for guard-webview-login.sh.
At /login-framed it is the same, with a password field in a focused frame that
the button removes. At /login-shadow the username is in a component's shadow
tree and the password beside it, in one form. At
/login-components it is a sign-in form built from web components: the username
in an open shadow root and the password in a closed one inside it.

With --cert and --key it serves https, for the untrusted certificate guard.
"""

import argparse
import ssl
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# Not "/", so a stray request gets a 404.
PATH = "/page"
# The same page, which grows a paragraph a while after it loads.
GROWS = "/grows"
# The same page, with a button that moves when it is clicked.
PICK = "/pick"

# A login form. Its search field, its hidden field and the one below its
# password are not the login's.
LOGIN = "/login"
LOGIN_PAGE = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>a login form</title>
  </head>
  <body>
    <p><input name="search" /></p>
    <p><input name="user" /></p>
    <p hidden><input name="step" /></p>
    <p><input name="secret" type="password" /></p>
    <p><input name="remark" /></p>
    <script>
      for (const field of document.querySelectorAll("input")) {
        for (const type of ["input", "change"]) {
          field.addEventListener(type, () => {
            console.log(`GUARD page-heard ${type} ${field.name}=${field.value}`);
          });
        }
      }
    </script>
  </body>
</html>
"""

# The same form, under a frame of its own form, as a sign-in frame is.
LOGIN_FRAMED = "/login-framed"
LOGIN_FRAMED_PAGE = LOGIN_PAGE.replace(
    "  </body>",
    """    <iframe srcdoc="<input name='framed' type='password' />"></iframe>
    <button>Remove the frame</button>
    <script>
      const frame = document.querySelector("iframe");
      frame.addEventListener("load", () => {
        frame.contentDocument.querySelector("input").focus();
      });
      document.querySelector("button").addEventListener("click", () => {
        frame.remove();
      });
    </script>
  </body>""",
)

# A form whose username alone is in a shadow tree, under a search field that is
# in no form.
LOGIN_SHADOW = "/login-shadow"
LOGIN_SHADOW_PAGE = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>a login form of components</title>
  </head>
  <body>
    <p><input name="search" /></p>
    <form>
      <p id="user"></p>
      <p><input name="secret" type="password" /></p>
    </form>
    <script>
      const shadow = document
        .querySelector("#user")
        .attachShadow({ mode: "open" });
      shadow.innerHTML = '<input name="user" />';
      for (const root of [document, shadow]) {
        for (const field of root.querySelectorAll("input")) {
          field.addEventListener("input", () => {
            console.log(`GUARD page-heard input ${field.name}=${field.value}`);
          });
        }
      }
    </script>
  </body>
</html>
"""

# A sign-in form whose fields are in nested shadow trees, which a selector does
# not cross. Its frame has no other input.
LOGIN_COMPONENTS = "/login-components"
LOGIN_COMPONENTS_PAGE = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>a login form of web components</title>
  </head>
  <body>
    <sign-in></sign-in>
    <script>
      const hear = (field) => {
        for (const type of ["input", "change"]) {
          field.addEventListener(type, () => {
            console.log(`GUARD page-heard ${type} ${field.name}=${field.value}`);
          });
        }
      };
      const field = (name, type) => {
        const input = document.createElement("input");
        input.name = name;
        input.type = type;
        hear(input);
        return input;
      };
      customElements.define("secret-field", class extends HTMLElement {
        constructor() {
          super();
          this.attachShadow({ mode: "closed" })
            .append(field("inner-secret", "password"));
        }
      });
      customElements.define("sign-in", class extends HTMLElement {
        constructor() {
          super();
          const username = document.createElement("p");
          username.append(field("inner-user", "text"));
          this.attachShadow({ mode: "open" })
            .append(username, document.createElement("secret-field"));
        }
      });
    </script>
  </body>
</html>
"""

PAGE = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>a page in a browser window</title>
  </head>
  <body>
    <script>
      const say = (what) => {
        console.log(`GUARD ${what}`);
      };

      // `keydown` on the window, so this hears the key wherever in the page it
      // was delivered. `code` rather than `key`, because the guard drives a
      // physical key and evdev is what the desktop's claims are written in.
      addEventListener("keydown", (event) => {
        say(`guest-keydown code=${event.code} alt=${event.altKey}`);
      });

      // And the press, with where in this page it landed. The coordinates are
      // the reading that says the hit test crossed into the guest rather than
      // stopping at the element: they are this page's, and the guard drove the
      // press at the browser window's.
      addEventListener("mousedown", (event) => {
        say(
          `guest-mousedown x=${event.clientX} y=${event.clientY} trusted=${event.isTrusted}`,
        );
      });

      // Whether the press moved focus INTO this page, asked here because it is
      // the only place that can answer it. The click guard's whole question is
      // what a shell outside is told when that happens; a run where it never
      // happened is asking nothing.
      addEventListener("focus", () => {
        say("guest-window-focus");
      });

      // The page's own width in CSS pixels, whenever it changes. Zooming a page
      // is what changes it with the window standing still, which is how the
      // keyboard guard tells a zoom the page drew from one the element only
      // reported.
      addEventListener("resize", () => {
        say(`guest-resized width=${innerWidth}`);
      });

      // At /grows, a paragraph a while after the load, so a shell that
      // counted none hears the count change. Long enough for the shell to
      // have counted first on a slow machine.
      if (location.pathname === "/grows") {
        addEventListener("load", () => {
          setTimeout(() => {
            const grown = document.createElement("p");
            grown.className = "grown";
            document.body.append(grown);
            say("guest-grew");
          }, 5000);
        });
      }

      // At /pick, a button for the shell to find, and the moves the page hears.
      if (location.pathname === "/pick") {
        const button = document.createElement("button");
        button.id = "buy{now}";
        button.className = "primary";
        button.textContent = "Buy";
        button.style.cssText =
          "position: absolute; left: 40px; top: 40px; width: 100px; height: 50px;";
        button.addEventListener("click", () => {
          button.style.top = "240px";
        });
        const frame = document.createElement("iframe");
        frame.srcdoc = "<p>inside</p>";
        frame.style.cssText =
          "position: absolute; left: 300px; top: 40px; width: 100px; height: 50px; border: 0;";
        document.body.append(button, frame);
        addEventListener("mousemove", (event) => {
          say(`guest-mousemove x=${event.clientX} y=${event.clientY}`);
        });
      }

      say("guest-loaded");
    </script>
  </body>
</html>
"""


class ShowsWhatItWasGiven(BaseHTTPRequestHandler):
    """Answers PATH, GROWS and PICK with the page, LOGIN with the login form,
    LOGIN_FRAMED with it and its frame, LOGIN_SHADOW and LOGIN_COMPONENTS with
    those of components, and everything else with a 404."""

    def do_GET(self):  # noqa: N802 - the name is BaseHTTPRequestHandler's
        served = (
            PATH,
            GROWS,
            PICK,
            LOGIN,
            LOGIN_FRAMED,
            LOGIN_SHADOW,
            LOGIN_COMPONENTS,
        )
        if self.path not in served:
            self.send_error(404, "this server has " + ", ".join(served))
            return

        login_pages = {
            LOGIN: LOGIN_PAGE,
            LOGIN_FRAMED: LOGIN_FRAMED_PAGE,
            LOGIN_SHADOW: LOGIN_SHADOW_PAGE,
            LOGIN_COMPONENTS: LOGIN_COMPONENTS_PAGE,
        }
        body = login_pages.get(self.path, PAGE).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        # So one run is not served from another's HTTP cache.
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        # Logged so a failure shows whether the guest requested the page.
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--port",
        type=int,
        required=True,
        help="0 for any free one; the serving line names the one taken",
    )
    parser.add_argument("--cert", help="a PEM certificate; serves https with it")
    parser.add_argument("--key", help="the PEM private key for --cert")
    arguments = parser.parse_args()

    # Loopback only: nothing off this machine should reach a test fixture.
    server = ThreadingHTTPServer(("127.0.0.1", arguments.port), ShowsWhatItWasGiven)
    if arguments.cert is not None:
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(arguments.cert, arguments.key)
        server.socket = tls.wrap_socket(server.socket, server_side=True)
    # Flushed before serve_forever, because guards wait on this line.
    print("serving %s on 127.0.0.1:%d" % (PATH, server.server_address[1]), flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()

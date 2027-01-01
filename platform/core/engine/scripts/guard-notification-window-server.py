#!/usr/bin/env python3
"""A notification server for guard-notification-window.sh,
guard-notification-site-icon.sh, guard-session-bus-restart.sh and
guard-worker-open-window.sh, and the pages that three of them load.

Two jobs, so each guard starts one helper:

- Takes org.freedesktop.Notifications on the session bus and answers what
  Chrome's notification bridge asks: GetCapabilities, GetServerInformation and
  Notify. For each Notify it prints two lines:
    `NOTIFY <summary> <hints>`, hints as JSON;
    `ICON <summary> <color>`, the color at the center of its application
    icon's file: `red`, `other`, or `none` when it names no PNG file.
  With `--close`, it then closes the notification. With `--click`, it then
  clicks it, as the user would.
- Serves `/notify`, a page that shows a notification named by its `?summary=`
  once it is allowed to: again every half second, `?times=` times in all (1
  when absent). With `?favicon=red` the page's favicon is `/favicon.png`,
  solid red; otherwise the site has no favicon.
- Serves `/app/`, a web app whose service worker shows two notifications and
  answers a click on each with clients.openWindow(): `inside` at `/app/opened`
  and `outside` at `/opened`. Each opened page logs `GUARD opened <path>`, and
  `/app/` logs the worker's answer, `GUARD answer <title> <address or error>`.

The guards seed the profile so the page's origin may notify.
"""

import argparse
import json
import os
import struct
import sys
import threading
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from guard_session_bus import (
    INTERFACE_FIELD,
    MEMBER_FIELD,
    METHOD_CALL,
    PATH_FIELD,
    SIGNAL,
    Bus,
    Reader,
    Writer,
)

NAME = "org.freedesktop.Notifications"
PATH = "/org/freedesktop/Notifications"

# What Chrome's bridge needs to use this server: `body` and `actions`, else it
# falls back to the portal.
CAPABILITIES = ["actions", "body", "persistence"]

PAGE = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>a page that notifies</title>
    {favicon}
  </head>
  <body>
    <script>
      let left = {times};
      const notify = () => {{
        new Notification({summary});
        console.log("GUARD notified");
        left -= 1;
        if (left > 0) {{
          setTimeout(notify, 500);
        }}
      }};
      notify();
    </script>
  </body>
</html>
"""

APP = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>a web app with a worker</title>
  </head>
  <body>
    <script>
      navigator.serviceWorker.addEventListener("message", ({ data }) => {
        console.log(`GUARD answer ${data}`);
      });
      const start = async () => {
        await navigator.serviceWorker.register("worker.js");
        const { active } = await navigator.serviceWorker.ready;
        active.postMessage("notify");
      };
      start().catch((error) => {
        console.log(`GUARD failed ${error.message}`);
      });
    </script>
  </body>
</html>
"""

# One click opens at most one window, so each address has its notification.
APP_WORKER = """
const TARGETS = { inside: "/app/opened", outside: "/opened" };

const answer = async (said) => {
  const pages = await clients.matchAll({ includeUncontrolled: true });
  for (const page of pages) {
    page.postMessage(said);
  }
};

addEventListener("message", (event) => {
  event.waitUntil(
    (async () => {
      for (const title of Object.keys(TARGETS)) {
        await registration.showNotification(title, { tag: title });
      }
    })(),
  );
});

addEventListener("notificationclick", (event) => {
  const { title } = event.notification;
  event.waitUntil(
    clients.openWindow(TARGETS[title]).then(
      (page) => answer(`${title} ${page === null ? "null" : page.url}`),
      (error) => answer(`${title} ${error.message}`),
    ),
  );
});
"""

OPENED = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>a page a worker opened</title>
  </head>
  <body>
    <script>
      console.log(`GUARD opened ${location.pathname}`);
    </script>
  </body>
</html>
"""

# The side of the red favicon, in pixels: a site's usual favicon size.
FAVICON_SIDE = 16

def png(width, height, rgba):
    """An 8-bit RGBA PNG of `width` by `height` pixels all `rgba`."""

    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    rows = b"".join(b"\0" + bytes(rgba) * width for _ in range(height))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(rows))
        + chunk(b"IEND", b"")
    )


def center_of(data):
    """The (r, g, b) at the center of 8-bit, non-interlaced PNG `data`."""
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("not a PNG")
    at = 8
    idat = b""
    while at < len(data):
        (length,) = struct.unpack_from(">I", data, at)
        kind = data[at + 4 : at + 8]
        body = data[at + 8 : at + 8 + length]
        if kind == b"IHDR":
            width, height, depth, color, _, _, interlace = struct.unpack(">IIBBBBB", body)
        elif kind == b"IDAT":
            idat += body
        at += 12 + length
    channels = {2: 3, 6: 4}.get(color)
    if depth != 8 or channels is None or interlace != 0:
        raise ValueError(f"cannot read a PNG of depth {depth}, color {color}, interlace {interlace}")
    raw = zlib.decompress(idat)
    stride = width * channels
    previous = bytearray(stride)
    middle = height // 2
    for y in range(middle + 1):
        start = y * (stride + 1)
        kind = raw[start]
        row = bytearray(raw[start + 1 : start + 1 + stride])
        for x in range(stride):
            left = row[x - channels] if x >= channels else 0
            up = previous[x]
            corner = previous[x - channels] if x >= channels else 0
            if kind == 1:
                row[x] = (row[x] + left) & 0xFF
            elif kind == 2:
                row[x] = (row[x] + up) & 0xFF
            elif kind == 3:
                row[x] = (row[x] + (left + up) // 2) & 0xFF
            elif kind == 4:
                guess = left + up - corner
                near = min(
                    (abs(guess - left), left),
                    (abs(guess - up), up),
                    (abs(guess - corner), corner),
                    key=lambda pair: pair[0],
                )[1]
                row[x] = (row[x] + near) & 0xFF
        previous = row
    pixel = previous[(width // 2) * channels :][:3]
    return tuple(pixel)


def color_of(app_icon):
    """`red`, `other` or `none`: the center of the PNG file `app_icon` names."""
    path = app_icon.removeprefix("file://")
    if not path.startswith("/"):
        return "none"
    try:
        with open(path, "rb") as file:
            red, green, blue = center_of(file.read())
    except (OSError, ValueError):
        return "none"
    return "red" if red > 200 and green < 60 and blue < 60 else "other"


def serve_notifications(address, closes, clicks):
    bus = Bus(address)
    bus.take_name(NAME)
    next_id = 1
    while True:
        message = bus.receive()
        if message["kind"] != METHOD_CALL or message.get("interface") != NAME:
            continue
        member = message.get("member")
        if member == "GetCapabilities":
            body = Writer()
            body.strings(CAPABILITIES)
            bus.reply(message, "as", bytes(body.data))
        elif member == "GetServerInformation":
            body = Writer()
            for value in ("guard", "domicile", "1", "1.2"):
                body.string(value)
            bus.reply(message, "ssss", bytes(body.data))
        elif member == "Notify":
            read = Reader(message["body"])
            read.take("s")
            read.take("u")
            app_icon = read.take("s")
            summary = read.take("s")
            read.take("s")
            read.strings()
            hints = read.hints()
            print(f"NOTIFY {summary} {json.dumps(hints, sort_keys=True)}", flush=True)
            print(f"ICON {summary} {color_of(app_icon)}", flush=True)
            body = Writer()
            body.uint32(next_id)
            bus.reply(message, "u", bytes(body.data))
            if clicks:
                clicked = Writer()
                clicked.uint32(next_id)
                clicked.string("default")
                bus.send(
                    SIGNAL,
                    [
                        (PATH_FIELD, "o", PATH),
                        (INTERFACE_FIELD, "s", NAME),
                        (MEMBER_FIELD, "s", "ActionInvoked"),
                    ],
                    "us",
                    bytes(clicked.data),
                )
            if closes:
                closed = Writer()
                closed.uint32(next_id)
                closed.uint32(2)  # Dismissed by the user.
                bus.send(
                    SIGNAL,
                    [
                        (PATH_FIELD, "o", PATH),
                        (INTERFACE_FIELD, "s", NAME),
                        (MEMBER_FIELD, "s", "NotificationClosed"),
                    ],
                    "uu",
                    bytes(closed.data),
                )
            next_id += 1


def handler_for():
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            url = urlsplit(self.path)
            if url.path == "/favicon.png":
                self.send(png(FAVICON_SIDE, FAVICON_SIDE, (255, 0, 0, 255)), "image/png")
                return
            if url.path == "/app/":
                self.send(APP.encode(), "text/html; charset=utf-8")
                return
            if url.path == "/app/worker.js":
                self.send(APP_WORKER.encode(), "text/javascript")
                return
            if url.path in ("/app/opened", "/opened"):
                self.send(OPENED.encode(), "text/html; charset=utf-8")
                return
            if url.path != "/notify":
                self.send_error(404)
                return
            query = parse_qs(url.query)
            summary = query.get("summary", ["guard"])[0]
            times = int(query.get("times", ["1"])[0])
            favicon = (
                '<link rel="icon" href="/favicon.png" />'
                if query.get("favicon", [""])[0] == "red"
                else ""
            )
            page = PAGE.format(summary=json.dumps(summary), times=times, favicon=favicon)
            self.send(page.encode(), "text/html; charset=utf-8")

        def send(self, body, content_type):
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_):
            pass

    return Handler


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--close", action="store_true")
    parser.add_argument("--click", action="store_true")
    args = parser.parse_args()
    address = os.environ.get("DBUS_SESSION_BUS_ADDRESS", "")
    if "unix:path=" not in address:
        print("DBUS_SESSION_BUS_ADDRESS names no unix:path= bus", file=sys.stderr)
        return 1
    threading.Thread(target=serve_notifications, args=(address, args.close, args.click), daemon=True).start()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), handler_for())
    print(f"serving the page on 127.0.0.1:{server.server_address[1]}", flush=True)
    server.serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())

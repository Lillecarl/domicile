#!/usr/bin/env python3
"""Serves the pages guard-extension-hears-tabs.sh opens and presses.

  /page     three bands filling the page, one for each press. The top one opens
            /opened with window.open(). The middle one is a link to /middle.
            The bottom one starts a tone and changes the page's icon from
            /before.png to /after.png, and on the next press stops the tone.
  /opened   an empty page, with no icon.
  /middle   the same.
  /tone.wav one second of a 440 Hz tone, which /page loops.

Served over HTTP on 127.0.0.1, because `crux` cannot reach arbitrary hosts.
Prints "serving /page on 127.0.0.1:N" once it listens, which served_port reads.
"""

import argparse
import io
import math
import struct
import sys
import wave
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PAGE = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>a page to press</title>
    <link id="icon" rel="icon" type="image/png" href="/before.png" />
    <style>
      html, body { margin: 0; block-size: 100%; }
      a, button { display: block; box-sizing: border-box; inline-size: 100%; block-size: calc(100% / 3); }
    </style>
  </head>
  <body>
    <button id="open">open a window</button>
    <a href="/middle">a link</a>
    <button id="sound">sound</button>
    <audio id="tone" src="/tone.wav" loop></audio>
    <script>
      const at = (id) => document.getElementById(id);
      at("open").addEventListener("click", () => {
        window.open("/opened");
      });
      at("sound").addEventListener("click", () => {
        if (at("tone").paused) {
          at("icon").href = "/after.png";
          at("tone").play();
        } else {
          at("tone").pause();
        }
      });
    </script>
  </body>
</html>
"""

EMPTY = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>an empty page</title>
    <link rel="icon" href="data:," />
  </head>
  <body></body>
</html>
"""


def icon(red, green, blue):
    """A 16x16 PNG of one color."""

    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    row = b"\0" + bytes((red, green, blue)) * 16
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", 16, 16, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(row * 16))
        + chunk(b"IEND", b"")
    )


def tone(rate=48000, hertz=440):
    """One second of a tone at half volume, as a mono 16-bit WAV."""
    out = io.BytesIO()
    with wave.open(out, "wb") as sound:
        sound.setnchannels(1)
        sound.setsampwidth(2)
        sound.setframerate(rate)
        sound.writeframes(
            b"".join(
                struct.pack("<h", int(16384 * math.sin(2 * math.pi * hertz * i / rate)))
                for i in range(rate)
            )
        )
    return out.getvalue()


HTML = "text/html; charset=utf-8"
FILES = {
    "/page": (HTML, PAGE.encode("utf-8")),
    "/opened": (HTML, EMPTY.encode("utf-8")),
    "/middle": (HTML, EMPTY.encode("utf-8")),
    "/before.png": ("image/png", icon(200, 30, 30)),
    "/after.png": ("image/png", icon(30, 30, 200)),
    "/tone.wav": ("audio/wav", tone()),
}


class Files(BaseHTTPRequestHandler):
    """Answers FILES, and everything else with a 404."""

    def do_GET(self):  # noqa: N802 - the name is BaseHTTPRequestHandler's
        if self.path not in FILES:
            self.send_error(404, "this server has no such file")
            return
        kind, body = FILES[self.path]
        self.send_response(200)
        self.send_header("Content-Type", kind)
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
    server = ThreadingHTTPServer(("127.0.0.1", arguments.port), Files)
    print("serving /page on 127.0.0.1:%d" % server.server_address[1], flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()

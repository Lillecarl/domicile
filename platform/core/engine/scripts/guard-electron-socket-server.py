#!/usr/bin/env python3
"""The pages guard-electron-socket.sh opens in an Electron app's windows.

  /index.html  guard-electron-socket-app/index.html, whatever its query
  /sound.wav   a second of silence, which Chromium shows in a page of its own
               with a player
  /unfinished  a page titled `unfinished` whose end never comes, so its load
               can be stopped

Served over HTTP because content loads no file: URL in a guest. The sound is
made here, so the repository holds no binary for it.
"""

import argparse
import io
import os
import sys
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

APP = os.path.join(os.path.dirname(os.path.abspath(__file__)), "guard-electron-socket-app")

UNFINISHED = b"<!doctype html><title>unfinished</title><p>A page with no end."


def silence():
    """A second of silence as a WAV file."""
    made = io.BytesIO()
    with wave.open(made, "wb") as sound:
        sound.setnchannels(1)
        sound.setsampwidth(2)
        sound.setframerate(8000)
        sound.writeframes(bytes(2 * 8000))
    return made.getvalue()


class AppPages(BaseHTTPRequestHandler):
    """Answers the pages above, and everything else with a 404."""

    def do_GET(self):  # noqa: N802 - the name is BaseHTTPRequestHandler's
        path = urlsplit(self.path).path
        if path == "/index.html":
            with open(os.path.join(APP, "index.html"), "rb") as page:
                self.answer("text/html; charset=utf-8", page.read())
        elif path == "/sound.wav":
            self.answer("audio/wav", silence())
        elif path == "/unfinished":
            self.never_finish()
        else:
            self.send_error(404, "this server has no " + path)

    def answer(self, kind, body):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def never_finish(self):
        """Sends the start of a page, then waits for the browser to hang up."""
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(UNFINISHED)
        self.wfile.flush()
        self.rfile.read(1)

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
    server = ThreadingHTTPServer(("127.0.0.1", arguments.port), AppPages)
    print(
        "serving an Electron app's pages on 127.0.0.1:%d" % server.server_address[1],
        flush=True,
    )
    server.serve_forever()


if __name__ == "__main__":
    main()

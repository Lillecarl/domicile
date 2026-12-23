#!/usr/bin/env python3
"""The page guard-iframe-renderer-lingers.sh shows, and the watch on its
iframes' renderers.

The page adds one iframe from another site at a time, so each gets a renderer
of its own, and takes it away as `navigated` (to a third site) or `removed`.
The iframe's renderer is the one that was not there before the iframe was
added. Its exit is timed from before the page takes the iframe away, so the
time is never short of the renderer's real stay:

  GUARD exit frame=navigated after_ms=1012

`--kill` is the control: it kills the renderer as the page takes the iframe
away.
"""

import argparse
import os
import select
import signal
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

# Longer than any linger, so a renderer that never exits is reported as one.
EXITS_WITHIN_SECONDS = 30

PAGE = """<!doctype html>
<title>two iframes</title>
<script type="module">
  const tell = (step, frame) => fetch(`/${step}?frame=${frame}`);
  const end = {
    // Waits for the next site's page, so its renderer is up before the next
    // iframe is added, and is not taken for that iframe's.
    navigated: (iframe) => new Promise((resolve) => {
      iframe.onload = resolve;
      iframe.src = `http://next.test:${location.port}/next`;
    }),
    removed: (iframe) => { iframe.remove(); },
  };
  for (const [frame, take] of Object.entries(end)) {
    await tell("adding", frame);
    const iframe = document.createElement("iframe");
    iframe.src = `http://${frame}.test:${location.port}/frame`;
    const loaded = new Promise((resolve) => { iframe.onload = resolve; });
    document.body.append(iframe);
    await loaded;
    await tell("ending", frame);
    await take(iframe);
  }
</script>
"""

FRAME = "<!doctype html><title>a frame</title><p>a frame</p>"


def renderers(profile: str) -> set[int]:
    """The pids of the renderers of the engine whose profile is `profile`."""
    found = set()
    for entry in Path("/proc").iterdir():
        if not entry.name.isdigit():
            continue
        try:
            # The zygote renames its children, with spaces for the NULs.
            arguments = (entry / "cmdline").read_bytes().replace(b"\0", b" ").split()
        except (FileNotFoundError, ProcessLookupError):
            # It exited since the listing.
            continue
        if (
            b"--type=renderer" in arguments
            and b"--user-data-dir=" + profile.encode() in arguments
        ):
            found.add(int(entry.name))
    return found


def report_exit(frame: str, process: int, since: float) -> None:
    """Logs how long after `since` the renderer behind `process` exited."""
    exited, _, _ = select.select([process], [], [], EXITS_WITHIN_SECONDS)
    after = round((time.monotonic() - since) * 1000) if exited else "never"
    print(f"GUARD exit frame={frame} after_ms={after}", flush=True)


class Page(BaseHTTPRequestHandler):
    """Serves the page and its iframes, and watches the iframes' renderers."""

    profile = ""
    kill = False
    before: set[int] = set()

    def do_GET(self):  # noqa: N802 - the name is BaseHTTPRequestHandler's
        url = urlparse(self.path)
        frame = parse_qs(url.query).get("frame", [""])[0]
        match url.path:
            case "/page":
                self.answer(PAGE)
            case "/frame" | "/next":
                self.answer(FRAME)
            case "/adding":
                Page.before = renderers(self.profile)
                self.answer("")
            case "/ending":
                self.watch(frame)
                self.answer("")
            case _:
                self.send_error(404)

    def watch(self, frame: str) -> None:
        new = renderers(self.profile) - Page.before
        if len(new) != 1:
            print(f"GUARD unclear frame={frame} renderers={len(new)}", flush=True)
            return
        process = os.pidfd_open(new.pop())
        since = time.monotonic()
        threading.Thread(target=report_exit, args=(frame, process, since)).start()
        if self.kill:
            signal.pidfd_send_signal(process, signal.SIGKILL)

    def answer(self, text: str) -> None:
        body = text.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        # To stderr, which the guard keeps.
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--profile", required=True, help="the engine's --user-data-dir")
    parser.add_argument("--kill", action="store_true", help="the control")
    arguments = parser.parse_args()
    Page.profile = arguments.profile
    Page.kill = arguments.kill
    server = ThreadingHTTPServer(("127.0.0.1", arguments.port), Page)
    print(f"serving two iframes on 127.0.0.1:{server.server_port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Focus scenarios on a nested headless desk, through the user's seat.

The focus guards drive input over DevTools, which skips the path a person's
keyboard and pointer take (#25). This harness sends `emulate` requests with no
agent, the request `domicile pointer|key|type` send, so the input enters the
user's seat as a device's would. One request carries a whole scenario, waits
included, so the delay between a press and the keys is exact.

Ground truth, per window:

- native: `test-client --trace`, whose stderr has every wl_keyboard and
  wl_pointer event the window got;
- page: a page served here that reports focus, blur, keys and the pointer
  with a synchronous request per event, so the order it reports is the order
  the page saw.

With `--wf-recorder BIN`, each nest records every display to
`video-NAME.mkv` over wlr-screencopy, and `timeline.txt` lists every action
and window event on the video's clock: a moment in the video finds what the
run did and what the windows heard then (#34).

    focus_seat.py --domicile DIR --test-client BIN --shell SHELL.js [SCENARIO...]

Prints one JSON line per case on stdout; exit 1 when any case fails.
"""

from __future__ import annotations

import argparse
import contextlib
import dataclasses
import http.server
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from pathlib import Path
from typing import TYPE_CHECKING, Final

import websocket

if TYPE_CHECKING:
    from collections.abc import Callable, Iterator

DELAYS_MS: Final = (0, 5, 50, 300)
SETTLE_S: Final = 0.4
# manganese's INNER_GAP: its tiles keep this far from the screen's sides.
OUTER_GAP_PX: Final = 20
KEYS_XYZ: Final = [f"{c} {s}" for c in "xyz" for s in ("down", "up")]
# From starting wf-recorder to its first frame, which is its video's zero.
# Measured on a nest: a window that mapped 1.500 s after the start showed at
# 1.470 s in the video.
VIDEO_LAG_S: Final = 0.03
PLACEHOLDER_DISPLAY: Final = "domicile-0"
# Events too frequent to read in a timeline or a verdict's evidence.
NOISE: Final = ("motion(", "frame()", "relative_motion", ".release()")
# CLI commands that only read: left out of the timeline.
READS: Final = frozenset(
    {"list-windows", "list-displays", "devtools", "status", "screenshot"}
)
STARTUP_S: Final = 90.0
# manganese's agent dialog: a radio row per reach, then Allow.
REACH_ROLES: Final = ("button", "checkbox", "radio")
WHOLE_DESK: Final = "Entire desktop"
# Evdev codes on the default (us) keymap, as a native window reports them.
EVDEV_NAMES: Final = {
    125: "Meta",
    2: "1",
    3: "2",
    45: "x",
    21: "y",
    44: "z",
    16: "q",
    42: "Shift",
    54: "Shift",
    18: "e",
    108: "Down",
    1: "Escape",
}
SHIFT_MASK: Final = 1
KEY_LINE: Final = re.compile(r"^wl_keyboard@\d+\.key\(\d+, \d+, (\d+), (\d)\)$")
KEYS_ENTER: Final = re.compile(r"^wl_keyboard@\d+\.enter\(")
KEYS_LEFT: Final = re.compile(r"^wl_keyboard@\d+\.keys_left\(")
MODIFIERS: Final = re.compile(r"^wl_keyboard@\d+\.modifiers\(\d+, (\d+),")
POINTER_SEEN: Final = re.compile(r"^wl_pointer@\d+\.(enter|motion)\(")
NATIVE_BUTTON: Final = re.compile(r"^wl_pointer@\d+\.button\(\d+, \d+, \d+, (\d)\)$")
PAGE_BUTTON: Final = re.compile(r"^pointer(down|up)$")
DIALOG_OPENED: Final = re.compile(r"^xdg_toplevel@\d+\.opened\((wl_surface@\d+)\)$")
DIALOG_CLOSED: Final = re.compile(r"^xdg_toplevel@\d+\.closed$")
KEYS_ENTER_ON: Final = re.compile(r"^wl_keyboard@\d+\.enter\((wl_surface@\d+)\)$")
APP_SOCKET: Final = re.compile(r"^wayland-\d+$")
MENU_OPENED: Final = re.compile(r"\.opened\(")
POPUP_DONE: Final = re.compile(r"\.popup_done\(\)$")
PAGE_KEY: Final = re.compile(r"^key(down|up) (\S+) shift=(true|false)")

PAGE: Final = """<!doctype html>
<title>focus-page</title>
<body style="margin:0;height:100vh;background:#cde">
<input id="field" aria-label="text field" style="position:fixed;left:8px;bottom:8px;font-size:24px;width:12em">
<script>
const send = (what) => {
  const request = new XMLHttpRequest();
  request.open("POST", "/log", false);
  request.send(what);
};
let inside = false;
addEventListener("focus", () => send("focus"));
addEventListener("blur", () => send("blur"));
addEventListener("keydown", (e) => send(`keydown ${e.key} shift=${e.shiftKey} repeat=${e.repeat}`));
addEventListener("keyup", (e) => send(`keyup ${e.key} shift=${e.shiftKey}`));
addEventListener("input", (e) => send(`input ${e.data}`));
addEventListener("pointermove", () => { if (!inside) { inside = true; send("pointer"); } });
document.documentElement.addEventListener("pointerleave", () => { inside = false; send("pointerleave"); });
addEventListener("pointerdown", () => send("pointerdown"));
addEventListener("wheel", () => send("wheel"));
addEventListener("pointerup", () => send("pointerup"));
addEventListener("load", () => send(`load focused=${document.hasFocus()}`));
</script>
"""


def log(message: str) -> None:
    print(f"focus-seat: {message}", file=sys.stderr, flush=True)


def noisy(text: str) -> bool:
    return any(n in text for n in NOISE)


def clock(seconds: float) -> str:
    """`seconds` as a video player shows it: MM:SS.mmm, negative before it."""
    minutes, rest = divmod(abs(seconds), 60)
    return f"{'-' if seconds < 0 else ''}{int(minutes):02d}:{rest:06.3f}"


@dataclasses.dataclass
class Line:
    at: float
    text: str


class Target:
    """Something that can hold the keyboard, and the events it received."""

    def __init__(self, title: str, changed: threading.Condition | None = None) -> None:
        self.title = title
        self.lines: list[Line] = []
        # Shared between targets when a waiter watches several at once.
        self.changed = changed or threading.Condition()

    def heard(self, text: str) -> None:
        with self.changed:
            self.lines.append(Line(time.monotonic(), text))
            self.changed.notify_all()

    def mark(self) -> int:
        with self.changed:
            return len(self.lines)

    def since(self, mark: int, after: float = 0.0) -> list[str]:
        """Lines from `mark` on, only those heard after monotonic time `after`."""
        with self.changed:
            return [line.text for line in self.lines[mark:] if line.at > after]

    def first(self, pattern: re.Pattern[str], mark: int) -> float | None:
        """When the first line from `mark` on matching `pattern` came."""
        with self.changed:
            return next(
                (line.at for line in self.lines[mark:] if pattern.search(line.text)),
                None,
            )

    def wait_for(self, pattern: re.Pattern[str], mark: int, timeout: float) -> bool:
        with self.changed:
            return self.changed.wait_for(
                lambda: any(pattern.search(t.text) for t in self.lines[mark:]), timeout
            )

    def evidence(self, mark: int) -> list[str]:
        return [line for line in self.since(mark) if not noisy(line)]

    # What each kind of window reports, in common terms.
    gained: re.Pattern[str]
    lost: re.Pattern[str]
    pointer_seen: re.Pattern[str]
    scrolled: re.Pattern[str]

    def keys(self, mark: int, after: float = 0.0) -> list[tuple[str, bool]]:
        raise NotImplementedError

    def button_pressed(self, line: str) -> bool | None:
        """Whether `line` is a button press (True), a release (False), or neither."""
        raise NotImplementedError

    def inputs(self, mark: int) -> list[str]:
        """Buttons and keys from `mark` on, in the order the window heard them."""
        keys = iter(self.keys(mark))
        order = []
        for line in self.since(mark):
            pressed = self.button_pressed(line)
            if pressed is not None:
                order.append("press" if pressed else "release")
            elif self.keys_in(line):
                name, down = next(keys)
                order.append(f"{name} {'down' if down else 'up'}")
        return order

    def keys_in(self, line: str) -> bool:
        raise NotImplementedError

    def still_held(self, name: str, mark: int) -> bool:
        """Whether key `name` is down at the end, from `mark` on.

        Losing the keyboard lets go of every key, as wl_keyboard.leave and a
        page's blur do: a release goes where the keys are then.
        """
        keys = iter(self.keys(mark))
        held = False
        for line in self.since(mark):
            if self.lost.search(line):
                held = False
            elif self.keys_in(line):
                key, down = next(keys)
                if key == name:
                    held = down
        return held

    def shift_held_at(self, name: str, mark: int) -> bool | None:
        """Whether Shift counted as held when key `name` went down."""
        raise NotImplementedError

    def release_without_press_ok(self, name: str, mark: int) -> bool:
        raise NotImplementedError


class Native(Target):
    """A `test-client --trace` window."""

    gained = KEYS_ENTER
    lost = KEYS_LEFT
    pointer_seen = POINTER_SEEN
    scrolled = re.compile(r"^wl_pointer@\d+\.axis\w*\(")

    def __init__(
        self,
        title: str,
        process: subprocess.Popen[str],
        changed: threading.Condition | None = None,
    ) -> None:
        super().__init__(title, changed)
        self.process = process
        threading.Thread(target=self.read, daemon=True).start()

    def read(self) -> None:
        if self.process.stderr is None:
            raise RuntimeError("test-client started without a stderr pipe")
        for text in self.process.stderr:
            self.heard(text.rstrip("\n"))

    def keys(self, mark: int, after: float = 0.0) -> list[tuple[str, bool]]:
        found = (KEY_LINE.match(line) for line in self.since(mark, after))
        return [
            # State 2 is wl_keyboard v10's "repeated": a press too.
            (EVDEV_NAMES.get(int(m.group(1)), m.group(1)), m.group(2) != "0")
            for m in found
            if m
        ]

    def button_pressed(self, line: str) -> bool | None:
        m = NATIVE_BUTTON.match(line)
        return None if m is None else m.group(1) == "1"

    def keys_in(self, line: str) -> bool:
        return KEY_LINE.match(line) is not None

    def shift_held_at(self, name: str, mark: int) -> bool | None:
        lines = self.since(mark)
        code = next(c for c, n in EVDEV_NAMES.items() if n == name)
        at = next(
            (
                i
                for i, line in enumerate(lines)
                if line.startswith("wl_keyboard") and f", {code}, 1)" in line
            ),
            None,
        )
        return (
            None
            if at is None
            else bool(depressed(list(reversed(lines[:at]))) & SHIFT_MASK)
        )

    def release_without_press_ok(self, name: str, mark: int) -> bool:
        # Right when the keyboard entered with the key held: enter's keys
        # carry it, and the modifiers event after enter shows it.
        lines = self.since(mark)
        return name == "Shift" and any(
            KEYS_ENTER.search(line) and depressed(lines[i + 1 :]) & SHIFT_MASK
            for i, line in enumerate(lines)
        )


class Page(Target):
    """A browser window showing PAGE."""

    gained = re.compile(r"^focus$")
    lost = re.compile(r"^blur$")
    pointer_seen = re.compile(r"^pointer$")
    scrolled = re.compile(r"^wheel$")

    def keys(self, mark: int, after: float = 0.0) -> list[tuple[str, bool]]:
        found = (PAGE_KEY.match(line) for line in self.since(mark, after))
        return [
            (
                m.group(2).lower() if len(m.group(2)) == 1 else m.group(2),
                m.group(1) == "down",
            )
            for m in found
            if m
        ]

    def button_pressed(self, line: str) -> bool | None:
        m = PAGE_BUTTON.match(line)
        return None if m is None else m.group(1) == "down"

    def keys_in(self, line: str) -> bool:
        return PAGE_KEY.match(line) is not None

    def shift_held_at(self, name: str, mark: int) -> bool | None:
        for line in self.since(mark):
            m = PAGE_KEY.match(line)
            if m and m.group(1) == "down" and m.group(2).lower() == name:
                return m.group(3) == "true"
        return None

    def release_without_press_ok(self, name: str, mark: int) -> bool:
        return False


class PageServer(http.server.ThreadingHTTPServer):
    page: Page | None = None


class PageHandler(http.server.BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        body = PAGE.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:
        said = self.rfile.read(int(self.headers["Content-Length"])).decode()
        page = self.server.page if isinstance(self.server, PageServer) else None
        if page is not None:
            page.heard(said)
        self.send_response(204)
        self.end_headers()

    def log_message(self, format: str, *args: object) -> None:
        pass


class Nest:
    """A headless desk with its own HOME, runtime dir and session bus."""

    def __init__(
        self,
        domicile: Path,
        shell: Path,
        test_client: Path,
        scratch: Path,
        weston: Path | None = None,
        config: str | None = None,
    ) -> None:
        self.domicile = domicile
        self.test_client = test_client
        self.weston = weston
        self.scratch = scratch
        # Sockets live here: keep the path short, under the 108-byte limit.
        self.runtime = Path(
            tempfile.mkdtemp(prefix="fs.", dir=f"/run/user/{os.getuid()}")
        )
        for name in ("home", "config", "cache", "data", "state"):
            (scratch / name).mkdir(parents=True, exist_ok=True)
        # The desk runs a config's Shell only when it is given no shell.
        served = [str(shell)]
        if config is not None:
            (scratch / "config" / "domicile").mkdir(exist_ok=True)
            (scratch / "config" / "domicile" / "domicile.tsx").write_text(config)
            served = []
        dropped = {
            "WAYLAND_DISPLAY",
            "WAYLAND_SOCKET",
            "DISPLAY",
            "DOMICILE_SOCK",
            "DBUS_SESSION_BUS_ADDRESS",
            "LD_LIBRARY_PATH",
            "RUST_LOG",
            "GIO_EXTRA_MODULES",
            "XDG_DOWNLOAD_DIR",
        }
        self.env = {
            key: value for key, value in os.environ.items() if key not in dropped
        } | {
            "HOME": str(scratch / "home"),
            "OZONE": "headless",
            "XDG_RUNTIME_DIR": str(self.runtime),
            "XDG_CONFIG_HOME": str(scratch / "config"),
            "XDG_CACHE_HOME": str(scratch / "cache"),
            "XDG_DATA_HOME": str(scratch / "data"),
            "XDG_STATE_HOME": str(scratch / "state"),
        }
        # The caller's RUST_LOG is dropped above; this one is asked for.
        if rust_log := os.environ.get("FOCUS_SEAT_RUST_LOG"):
            self.env["RUST_LOG"] = rust_log
        # The CLI's devtools is refused while the desk is locked; this port is not.
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            self.cdp_port = probe.getsockname()[1]
        self.env["DOMICILE_ENGINE_ARGS"] = " ".join(
            [
                f"--remote-debugging-port={self.cdp_port}",
                os.environ.get("FOCUS_SEAT_ENGINE_ARGS", ""),
            ]
        ).strip()
        self.desk_log = scratch / "desk.log"
        self.desk = subprocess.Popen(
            ["dbus-run-session", "--", str(domicile / "bin" / "domicile"), *served],
            env=self.env,
            stdin=subprocess.DEVNULL,
            stdout=self.desk_log.open("w"),
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        self.targets: list[Target] = []
        self.natives: list[Native] = []
        self.monitors: list[subprocess.Popen[str]] = []
        # What the run did, for the timeline: requests, commands, notes.
        self.actions: list[Line] = []
        self.recorders: dict[str, subprocess.Popen[str]] = {}
        # The timeline's zero: the first video's first frame, or the start.
        self.zero = time.monotonic()
        self.agent: subprocess.Popen[str] | None = None
        self.session = ""
        self.server = PageServer(("127.0.0.1", 0), PageHandler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.sock = self.wait_for_socket()
        self.wayland = self.wait_for_wayland()

    def wait_for_socket(self) -> Path:
        deadline = time.monotonic() + STARTUP_S
        found = re.compile(r"DOMICILE_SOCK=(\S+)")
        while time.monotonic() < deadline:
            if self.desk.poll() is not None:
                raise RuntimeError(
                    f"the desk exited {self.desk.returncode}; see {self.desk_log}"
                )
            # The desk prints its socket once; there is no event to wait on.
            match = found.search(self.desk_log.read_text(errors="replace"))
            if match and self.answers(Path(match.group(1))):
                return Path(match.group(1))
            time.sleep(0.2)
        raise TimeoutError(f"no control socket after {STARTUP_S}s; see {self.desk_log}")

    def answers(self, sock: Path) -> bool:
        try:
            self.ask_at(sock, {"type": "status"})
        except OSError, ValueError:
            return False
        return True

    def wait_for_wayland(self) -> str:
        deadline = time.monotonic() + STARTUP_S
        while time.monotonic() < deadline:
            # `wayland-N-chrome` beside it is the engine's own: apps get `wayland-N`.
            sockets = [
                p
                for p in self.runtime.glob("wayland-*")
                if APP_SOCKET.match(p.name) and p.is_socket()
            ]
            if sockets:
                return sockets[0].name
            time.sleep(0.2)
        raise TimeoutError("no wayland socket in the nest's runtime dir")

    @staticmethod
    def ask_at(
        sock: Path, request: dict[str, object]
    ) -> dict[str, object]:  # JSON wire messages
        with socket.socket(socket.AF_UNIX) as conn:
            conn.settimeout(10)
            conn.connect(str(sock))
            conn.sendall((json.dumps(request) + "\n").encode())
            reply = conn.makefile().readline()
        answer = json.loads(reply)
        if answer.get("type") == "refused":
            raise RuntimeError(f"refused {request}: {answer}")
        return answer

    def emulate(
        self, *steps: dict[str, object]
    ) -> None:  # EmulatedInput, as the CLI sends it
        self.note(f"emulate {json.dumps(list(steps), separators=(',', ':'))}")
        self.ask_at(self.sock, {"type": "emulate", "input": list(steps)})

    def note(self, text: str) -> None:
        self.actions.append(Line(time.monotonic(), text))

    def since_zero(self, at: float) -> float:
        return round(at - self.zero, 3)

    def record(self, wf_recorder: Path) -> None:
        """Record every display, each to its own video, until the nest closes."""

        # The desk starts on one placeholder output until the engine describes
        # its displays (`Screens::nested`); a recorder asked for it finds none.
        def described() -> bool:
            return all(
                d["name"] != PLACEHOLDER_DISPLAY
                for d in json.loads(self.cli("list-displays", "--json"))
            )

        if not until(described, STARTUP_S):
            raise TimeoutError("the desk never described its displays")
        for display in json.loads(self.cli("list-displays", "--json")):
            name = str(display["name"])
            started = time.monotonic()
            self.recorders[name] = subprocess.Popen(
                [
                    str(wf_recorder),
                    "-o",
                    name,
                    "-y",
                    "-f",
                    str(self.scratch / f"video-{name}.mkv"),
                ],
                env=self.env | {"WAYLAND_DISPLAY": self.wayland},
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=(self.scratch / f"wf-recorder-{name}.log").open("w"),
                text=True,
            )
            if len(self.recorders) == 1:
                self.zero = started + VIDEO_LAG_S
            self.note(
                f"recording {name} from {clock(started + VIDEO_LAG_S - self.zero)}"
            )

    def timeline(self) -> str:
        """Every action and window event, oldest first, on the video's clock."""
        lines = [(line.at, "run", line.text) for line in self.actions]
        for target in self.targets:
            with target.changed:
                lines += [
                    (line.at, target.title, line.text)
                    for line in target.lines
                    if not noisy(line.text)
                ]
        return "".join(
            f"{clock(at - self.zero)}  {source:<16} {text}\n"
            for at, source, text in sorted(lines, key=lambda line: line[0])
        )

    def cli(self, *args: str) -> str:
        if args and args[0] not in READS:
            self.note(f"domicile {' '.join(args)}")
        done = subprocess.run(
            [str(self.domicile / "bin" / "domicile"), *args],
            env=self.env | {"DOMICILE_SOCK": str(self.sock)},
            check=False,
            capture_output=True,
            text=True,
        )
        if done.returncode != 0:
            raise RuntimeError(f"domicile {' '.join(args)}: {done.stderr.strip()}")
        return done.stdout

    def add_monitor(self, name: str, size: str) -> None:
        """A virtual monitor, placed right of the last; it goes with the nest."""
        # Refused for a while after the desk answers, until the engine reports
        # its monitors; nothing announces that, so try again.
        deadline = time.monotonic() + STARTUP_S
        why = ""
        while time.monotonic() < deadline:
            monitor = subprocess.Popen(
                [str(self.domicile / "bin" / "domicile"), "monitor", name, size],
                env=self.env | {"DOMICILE_SOCK": str(self.sock)},
                # The monitor stays while its stdin is open.
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            if monitor.stdout is not None and monitor.stdout.readline():
                self.monitors.append(monitor)
                return
            why = monitor.communicate()[1].strip()
            time.sleep(0.5)
        raise TimeoutError(f"domicile monitor {name} {size} added nothing: {why}")

    def display_at(self, x: float, y: float) -> str:
        """The name of the display that shows desk point x, y."""
        for display in json.loads(self.cli("list-displays", "--json")):
            (left, top), (width, height) = display["position"], display["size"]
            if left <= x < left + width and top <= y < top + height:
                return str(display["name"])
        raise RuntimeError(f"no display shows {x}, {y}")

    def focused(self) -> list[str]:
        return [str(w["title"]) for w in self.windows() if w.get("focused")]

    def open_native(self, title: str, *flags: str) -> Native:
        process = subprocess.Popen(
            [str(self.test_client), "--trace", "--title", title, *flags],
            env=self.env | {"WAYLAND_DISPLAY": self.wayland},
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
        )
        window = Native(title, process)
        self.natives.append(window)
        self.targets.append(window)
        if not window.wait_for(KEYS_ENTER, 0, 10):
            log(f"{title} opened without the keyboard")
        return window

    def open_page(self) -> Page:
        page = Page("focus-page")
        self.server.page = page
        self.targets.append(page)
        self.cli("open", f"http://127.0.0.1:{self.server.server_address[1]}/")
        if not page.wait_for(re.compile(r"^load"), 0, 30):
            raise TimeoutError("the page did not load")
        return page

    def shell_boxes(self, roles: tuple[str, ...]) -> dict[str, list[float]]:
        """The shell's elements of `roles`, by accessible name: their quads."""
        tree = json.loads(
            self.cli(
                "devtools", "--window", "shell", "Accessibility.getFullAXTree", "{}"
            )
        )
        boxes: dict[str, list[float]] = {}
        for node in tree.get("nodes", []):
            if node.get("ignored") or node.get("role", {}).get("value") not in roles:
                continue
            quads = json.loads(
                self.cli(
                    "devtools",
                    "--window",
                    "shell",
                    "DOM.getContentQuads",
                    json.dumps({"backendNodeId": node["backendDOMNodeId"]}),
                )
            ).get("quads")
            if quads:
                boxes[node.get("name", {}).get("value", "")] = quads[0]
        return boxes

    def let_agent_in(self) -> str:
        """An agent session, allowed in the desk's dialog by a seat click."""
        if self.agent is not None:
            return self.session
        # stdin stays open: the agent is in until it ends.
        self.agent = subprocess.Popen(
            [str(self.domicile / "bin" / "domicile"), "agent", "focus-seat"],
            env=self.env | {"DOMICILE_SOCK": str(self.sock)},
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=(self.scratch / "agent.log").open("w"),
            text=True,
        )
        deadline = time.monotonic() + 10
        boxes: dict[str, list[float]] = {}
        while "Allow" not in boxes and time.monotonic() < deadline:
            # The dialog draws in the shell; there is no event to wait on.
            boxes = self.shell_boxes(REACH_ROLES)
            time.sleep(0.2)
        # The whole desk is the dialog's first choice; picking it again hides
        # the per-window rows, so Allow moves: read it again.
        for name in (WHOLE_DESK, "Allow"):
            box = next(
                (quad for label, quad in boxes.items() if label.startswith(name)),
                None,
            )
            if box is None:
                raise TimeoutError(f"no {name!r} to let the agent in: {sorted(boxes)}")
            self.emulate(
                point_to((box[0] + box[2]) / 2, (box[1] + box[5]) / 2),
                button(True),
                button(False),
            )
            time.sleep(0.5)
            boxes = self.shell_boxes(REACH_ROLES)
        if self.agent.stdout is None:
            raise RuntimeError("the agent started without a stdout pipe")
        said = self.agent.stdout.readline()
        if not said:
            raise RuntimeError(
                f"the agent was not let in; see {self.scratch}/agent.log"
            )
        self.session = str(json.loads(said)["session"])
        return self.session

    def shell_eval(self, expression: str) -> object:  # a JSON value
        """`expression`'s value in the shell's page, over the debugging port."""
        with urllib.request.urlopen(f"http://127.0.0.1:{self.cdp_port}/json") as answer:
            targets = json.load(answer)
        shell = next(
            t for t in targets if t.get("url", "").startswith("domicile://shell")
        )
        conn = websocket.create_connection(shell["webSocketDebuggerUrl"], timeout=10)
        try:
            conn.send(
                json.dumps(
                    {
                        "id": 1,
                        "method": "Runtime.evaluate",
                        "params": {"expression": expression, "returnByValue": True},
                    }
                )
            )
            while True:
                message = json.loads(conn.recv())
                if message.get("id") == 1:
                    return message["result"]["result"].get("value")
        finally:
            conn.close()

    def windows(self) -> list[dict[str, object]]:  # list-windows --json entries
        listed = json.loads(self.cli("list-windows", "--json"))
        return listed if isinstance(listed, list) else listed.get("windows", [])

    def close(self) -> None:
        if self.agent is not None:
            self.agent.terminate()
        for name, recorder in self.recorders.items():
            # SIGINT ends the file cleanly; a killed recorder leaves it unplayable.
            recorder.send_signal(signal.SIGINT)
            try:
                recorder.wait(10)
            except subprocess.TimeoutExpired:
                log(f"wf-recorder for {name} did not stop: killed")
                recorder.kill()
        (self.scratch / "timeline.txt").write_text(self.timeline())
        for target in self.targets:
            lines = "".join(f"{line.at:.3f} {line.text}\n" for line in target.lines)
            (self.scratch / f"{target.title}.log").write_text(lines)
        for window in self.natives:
            window.process.terminate()
        for monitor in self.monitors:
            if monitor.stdin is not None:
                monitor.stdin.close()
        self.server.shutdown()
        with contextlib.suppress(ProcessLookupError):
            os.killpg(self.desk.pid, signal.SIGTERM)
        try:
            self.desk.wait(10)
        except subprocess.TimeoutExpired:
            os.killpg(self.desk.pid, signal.SIGKILL)
            self.desk.wait()
        shutil.rmtree(self.runtime, ignore_errors=True)


def point_to(x: float, y: float) -> dict[str, object]:
    return {"kind": "point_to", "x": x, "y": y}


def button(pressed: bool) -> dict[str, object]:
    return {"kind": "button", "button": "left", "pressed": pressed}


def wait(ms: int) -> dict[str, object]:
    return {"kind": "wait", "ms": ms}


def text(typed: str) -> dict[str, object]:
    return {"kind": "text", "text": typed}


def key(name: str, pressed: bool) -> dict[str, object]:
    return {"kind": "key", "key": name, "pressed": pressed}


def depressed(lines: list[str]) -> int:
    """mods_depressed of the first modifiers event in `lines`, or 0."""
    for line in lines:
        match = MODIFIERS.match(line)
        if match:
            return int(match.group(1))
    return 0


def find_points(
    nest: Nest, targets: list[Target], width: int, height: int
) -> dict[str, tuple[int, int]]:
    """A point inside each window, found by moving the pointer over a grid."""
    points: dict[str, tuple[int, int]] = {}
    for y in range(height // 8, height, height // 4):
        for x in range(width // 16, width, width // 8):
            marks = [t.mark() for t in targets]
            nest.emulate(point_to(x, y))
            time.sleep(0.1)
            for target, mark in zip(targets, marks, strict=True):
                if target.title not in points and any(
                    target.pointer_seen.search(line) for line in target.since(mark)
                ):
                    points[target.title] = (x, y)
            if len(points) == len(targets):
                return points
    missing = [t.title for t in targets if t.title not in points]
    raise RuntimeError(f"no point inside {missing}")


def find_chrome(
    nest: Nest, targets: list[Target], width: int, height: int
) -> dict[str, tuple[int, int]]:
    """Points on the shell that no window covers: bar, bar button, gap."""
    boxes = nest.shell_boxes(("button", "group"))
    # The current workspace's button: a press on it changes nothing.
    workspace = boxes.get("1")
    if workspace is None:
        raise RuntimeError("the shell's bar has no button named 1")
    bar_y = round((workspace[1] + workspace[5]) / 2)
    # Past the rightmost item, on the bar's own padding. Spaces inside the bar
    # move: the middle holds the focused page's controls (Back, Reload, the
    # address), which take presses of their own.
    right_end = max(box[2] for box in boxes.values())
    if right_end > width - 2:
        raise RuntimeError(f"the bar's items reach its right edge: {right_end}")
    spots = {
        "button": (round((workspace[0] + workspace[2]) / 2), bar_y),
        "bar": (round((right_end + width) / 2), bar_y),
        # The margin left of the tiles. Not the middle: there manganese draws a
        # resize border between tiled windows, and a press on it selects one.
        "gap": (OUTER_GAP_PX // 2, height // 2),
    }
    for name, spot in spots.items():
        marks = [t.mark() for t in targets]
        nest.emulate(point_to(*spot))
        time.sleep(0.1)
        for target, mark in zip(targets, marks, strict=True):
            if any(target.pointer_seen.search(line) for line in target.since(mark)):
                raise RuntimeError(f"{target.title} covers the {name} spot {spot}")
    return spots


@dataclasses.dataclass
class Case:
    scenario: str
    pair: str
    delay_ms: int
    ok: bool
    why: str
    # Per-window event lines and the desk's focus, for the report.
    evidence: dict[str, list[str]]
    # When the case started, in seconds on the video's and timeline's clock.
    at_s: float = 0.0


@dataclasses.dataclass
class Run:
    """One case being run: the two windows, their marks, and the verdict."""

    nest: Nest
    scenario: str
    pair: str
    a: Target
    b: Target
    points: dict[str, tuple[int, int]]
    delay: int
    marks: dict[str, int] = dataclasses.field(default_factory=dict)
    # A's log before the press that gave it the keys: that press opens a menu.
    started: int = 0
    began: float = 0.0

    def start(self) -> None:
        """Give A the keyboard, then mark both logs."""
        self.began = time.monotonic()
        self.nest.note(f"case {self.scenario} {self.pair} {self.delay}ms")
        mark = self.started = self.a.mark()
        self.nest.emulate(
            point_to(*self.points[self.a.title]), button(True), button(False)
        )
        if not self.a.wait_for(self.a.gained, mark, 3) and self.nest.focused() != [
            self.a.title
        ]:
            raise RuntimeError(
                f"a click did not give {self.a.title} the keyboard: {self.nest.focused()}"
            )
        time.sleep(SETTLE_S)
        self.marks = {t.title: t.mark() for t in (self.a, self.b)}

    def at(self, target: Target) -> tuple[int, int]:
        return self.points[target.title]

    def verdict(self, why: str) -> Case:
        evidence = {t.title: t.evidence(self.marks[t.title]) for t in (self.a, self.b)}
        evidence["focused"] = self.nest.focused()
        self.nest.note(f"verdict {'pass' if not why else 'fail: ' + why}")
        return Case(
            self.scenario,
            self.pair,
            self.delay,
            not why,
            why,
            evidence,
            self.nest.since_zero(self.began),
        )

    def keys_land_in_b(self, typed: str) -> str:
        wanted = [(c, pressed) for c in typed for pressed in (True, False)]
        got = self.b.keys(self.marks[self.b.title])
        stray = self.a.keys(self.marks[self.a.title])
        if stray:
            return f"{self.a.title} got {stray}"
        if got != wanted:
            return f"{self.b.title} got {got}, wanted {wanted}"
        focused = self.nest.focused()
        if focused != [self.b.title]:
            return f"desk says {focused} has the keyboard"
        return ""

    def heard_in_order(self, target: Target, sent: list[str]) -> str:
        """`target` heard its buttons and keys in the order `sent` lists them."""
        got = target.inputs(self.marks[target.title])
        return "" if got == sent else f"{target.title} heard {got}, sent {sent}"

    def keys_stay_in_a(self, typed: str) -> str:
        wanted = [(c, pressed) for c in typed for pressed in (True, False)]
        got = self.a.keys(self.marks[self.a.title])
        stray = self.b.keys(self.marks[self.b.title])
        if stray:
            return f"{self.b.title} got {stray}"
        if any(
            self.a.lost.search(line) for line in self.a.since(self.marks[self.a.title])
        ):
            return f"{self.a.title} lost the keyboard"
        if got != wanted:
            return f"{self.a.title} got {got}, wanted {wanted}"
        focused = self.nest.focused()
        if focused != [self.a.title]:
            return f"desk says {focused} has the keyboard"
        return ""

    def keys_reach_one_owner(self, typed: str) -> str:
        """Each typed key is pressed once in A or B, and the window the desk
        says has the keyboard heard the last one.

        For a move whose focus is the shell's policy, such as a pointer
        crossing into B: manganese's focus follows the pointer, and a key that
        reaches a window takes the focus back to it.
        """
        got = {t.title: t.keys(self.marks[t.title]) for t in (self.a, self.b)}
        pressed = sorted(
            name for keys in got.values() for name, down in keys if down
        )
        if pressed != sorted(typed):
            return f"the keys pressed were {got}, wanted each of {typed} once"
        focused = self.nest.focused()
        last = typed[-1]
        if len(focused) != 1 or (last, True) not in got.get(focused[0], []):
            return f"desk says {focused} has the keyboard, but {last} went {got}"
        return ""


def chrome_press(spot: str) -> Callable[[Run], str]:
    """A has the keys; press the shell at `spot`, release, wait, type: A keeps them."""

    def scenario(run: Run) -> str:
        run.nest.emulate(
            point_to(*run.points[spot]),
            button(True),
            button(False),
            wait(run.delay),
            text("xyz"),
        )
        time.sleep(SETTLE_S)
        return run.keys_stay_in_a("xyz")

    return scenario


def scroll(dx: float, dy: float) -> dict[str, object]:
    return {"kind": "scroll", "dx": dx, "dy": dy}


SCROLL_PX: Final = 240


def scroll_over(spot: str | None) -> Callable[[Run], str]:
    """A has the keys; scroll over `spot` (B when None), wait, type: A keeps
    them over the shell. Over B the shell decides whether the crossing moves
    the focus, so each key reaches one window, and the last one the window
    the desk names.

    The desk sends it as a wheel's: emulated input has neither touch nor
    finger scrolls. The scroll back afterwards puts a strip the scroll slid
    where the next case expects it.
    """

    def scenario(run: Run) -> str:
        at = run.at(run.b) if spot is None else run.points[spot]
        run.nest.emulate(
            point_to(*at),
            scroll(0, SCROLL_PX),
            wait(run.delay),
            text("xyz"),
        )
        time.sleep(SETTLE_S)
        b, b_mark = run.b, run.marks[run.b.title]
        why = (
            run.keys_reach_one_owner("xyz")
            if spot is None
            else run.keys_stay_in_a("xyz")
        )
        if not why and spot is None and not b.first(b.scrolled, b_mark):
            why = f"{b.title} saw no scroll"
        run.nest.emulate(point_to(*at), scroll(0, -SCROLL_PX))
        time.sleep(SETTLE_S)
        return why

    return scenario


def press_then_type(run: Run) -> str:
    """A has the keys; press B, release, wait, type: every key lands in B."""
    run.nest.emulate(
        point_to(*run.at(run.b)),
        button(True),
        button(False),
        wait(run.delay),
        text("xyz"),
    )
    time.sleep(SETTLE_S)
    return run.keys_land_in_b("xyz") or run.heard_in_order(
        run.b, ["press", "release", *KEYS_XYZ]
    )


def type_while_pressed(run: Run) -> str:
    """A has the keys; press B and type before the release: every key lands in B."""
    run.nest.emulate(
        point_to(*run.at(run.b)),
        button(True),
        wait(run.delay),
        text("xyz"),
        button(False),
    )
    time.sleep(SETTLE_S)
    return run.keys_land_in_b("xyz") or run.heard_in_order(
        run.b, ["press", *KEYS_XYZ, "release"]
    )


def held_modifier(run: Run) -> str:
    """Shift goes down in A, a press moves the keys to B, Shift comes up, q.

    A must not be left holding Shift: it sees the release or loses the
    keyboard. B sees no release for a press it never had, and q unshifted.
    """
    run.nest.emulate(
        key("Shift_L", True),
        wait(run.delay),
        point_to(*run.at(run.b)),
        button(True),
        button(False),
        wait(run.delay),
        key("Shift_L", False),
        text("q"),
    )
    time.sleep(SETTLE_S)
    a, b = run.a, run.b
    a_mark, b_mark = run.marks[a.title], run.marks[b.title]
    a_keys, b_keys = a.keys(a_mark), b.keys(b_mark)
    a_lost = any(a.lost.search(line) for line in a.since(a_mark))
    if ("Shift", True) in a_keys and ("Shift", False) not in a_keys and not a_lost:
        return f"{a.title} keeps Shift held"
    if (
        ("Shift", False) in b_keys
        and ("Shift", True) not in b_keys
        and not b.release_without_press_ok("Shift", b_mark)
    ):
        return f"{b.title} got a Shift release with no press"
    if b.shift_held_at("q", b_mark):
        return f"{b.title} still held Shift when q came"
    if b_keys[-2:] != [("q", True), ("q", False)]:
        return f"{b.title} got {b_keys}, wanted q last"
    if any(name == "q" for name, _ in a_keys):
        return f"q reached {a.title}"
    return ""


REPEAT_HOLD_MS: Final = 900


def repeat_move(run: Run) -> str:
    """x goes down in A; `delay` ms past the repeat delay, a press moves the
    keys to B; x stays down past the repeat delay again, then comes up, and q
    follows.

    A gets no x press after it loses the keyboard. B gets no x press at all:
    a key held into a window does not repeat there. A page B gets no x release
    either. q reaches B.

    Emulated keys never auto-repeat (`suppress_auto_repeat` in the engine's
    desk input), so this checks the held key's press and release; the repeat
    itself needs a real keyboard.
    """
    # One request: ending one drops its device, which releases x to whatever
    # has the keyboard then, page or not.
    run.nest.emulate(
        key("x", True),
        wait(REPEAT_HOLD_MS + run.delay),
        point_to(*run.at(run.b)),
        button(True),
        button(False),
        wait(REPEAT_HOLD_MS),
        key("x", False),
        text("q"),
    )
    time.sleep(SETTLE_S)
    a, b = run.a, run.b
    a_mark, b_mark = run.marks[a.title], run.marks[b.title]
    lost_at = a.first(a.lost, a_mark)
    if lost_at is None:
        return f"{a.title} never lost the keyboard"
    if late := [k for k in a.keys(a_mark, lost_at) if k == ("x", True)]:
        return f"{a.title} got {len(late)} x presses after it lost the keyboard"
    b_keys = b.keys(b_mark)
    if ("x", True) in b_keys:
        return f"{b.title} got x presses: {b_keys.count(('x', True))}"
    if ("x", False) in b_keys and isinstance(b, Page):
        return f"{b.title} got an x release with no press"
    if [k for k in b_keys if k[0] != "x"] != [("q", True), ("q", False)]:
        return f"{b.title} got {b_keys}, wanted q"
    focused = run.nest.focused()
    if focused != [b.title]:
        return f"desk says {focused} has the keyboard"
    return ""


def menu_keys(run: Run) -> str:
    """A's press opened a grabbing menu: Down and Escape reach A, none B."""
    if not any(MENU_OPENED.search(line) for line in run.a.since(run.started)):
        return f"no menu opened in {run.a.title}"
    run.nest.emulate(
        key("Down", True),
        key("Down", False),
        wait(run.delay),
        key("Escape", True),
        key("Escape", False),
    )
    time.sleep(SETTLE_S)
    got = run.a.keys(run.marks[run.a.title])
    stray = run.b.keys(run.marks[run.b.title])
    # The test client keeps its menu open on Escape; the next case opens its own.
    run.nest.emulate(point_to(*run.points["gap"]), button(True), button(False))
    time.sleep(SETTLE_S)
    if stray:
        return f"{run.b.title} got {stray}"
    wanted = [("Down", True), ("Down", False), ("Escape", True), ("Escape", False)]
    if got != wanted:
        return f"{run.a.title} got {got}, wanted {wanted}"
    return ""


def menu_press_out(run: Run) -> str:
    """A's grabbing menu is open; press B, wait, type.

    The press dismisses the menu. Whether it also moves the keys to B is the
    desk's choice; every key lands in one window, the one the desk names.
    """
    if not any(MENU_OPENED.search(line) for line in run.a.since(run.started)):
        return f"no menu opened in {run.a.title}"
    run.nest.emulate(
        point_to(*run.at(run.b)),
        button(True),
        button(False),
        wait(run.delay),
        text("xyz"),
    )
    time.sleep(SETTLE_S)
    if not any(POPUP_DONE.search(line) for line in run.a.since(run.marks[run.a.title])):
        return f"the press on {run.b.title} left {run.a.title}'s menu open"
    return keys_in_one(run, "xyz")


def chord(modifier: str, name: str, delay: int) -> list[dict[str, object]]:
    return [
        key(modifier, True),
        wait(delay),
        key(name, True),
        key(name, False),
        key(modifier, False),
    ]


def inhibited_chord(run: Run) -> str:
    """A inhibits shortcuts: the shell's Meta+2 reaches A as keys, and the
    desk stays on A's workspace."""
    run.nest.emulate(*chord("Super_L", "2", run.delay))
    time.sleep(SETTLE_S)
    got = run.a.keys(run.marks[run.a.title])
    wanted = [("Meta", True), ("2", True), ("2", False), ("Meta", False)]
    if got != wanted:
        return f"{run.a.title} got {got}, wanted {wanted}"
    focused = run.nest.focused()
    if focused != [run.a.title]:
        return f"desk says {focused} has the keyboard"
    return ""


def while_inhibited(run: Run) -> str:
    """A inhibits shortcuts: Meta+Escape, grabbed `whileInhibited`, reaches
    the desk, not A, and takes the shortcuts back: Meta+2 then switches the
    workspace away from A."""
    run.nest.emulate(*chord("Super_L", "Escape", run.delay))
    time.sleep(SETTLE_S)
    escaped = ("Escape", True) in run.a.keys(run.marks[run.a.title])
    mark = run.a.mark()
    run.nest.emulate(*chord("Super_L", "2", run.delay))
    time.sleep(SETTLE_S)
    two = ("2", True) in run.a.keys(mark)
    focused = run.nest.focused()
    # Back as the next case wants it: workspace 1, shortcuts to A.
    run.nest.emulate(*chord("Super_L", "1", 0), *chord("Super_L", "Escape", 0))
    time.sleep(SETTLE_S)
    if escaped:
        return f"Meta+Escape reached {run.a.title}"
    if two:
        return f"Meta+2 still reached {run.a.title}: the shortcuts stayed inhibited"
    if focused == [run.a.title]:
        return f"Meta+2 left {run.a.title} with the keyboard: no workspace switch"
    return ""


def workspace_key(run: Run) -> str:
    """A has the keys; Meta+2 goes to an empty workspace, x y typed there reach
    no window; Meta+1 comes back and z reaches A, which has the keyboard."""
    run.nest.emulate(
        *chord("Super_L", "2", 0),
        wait(run.delay),
        text("xy"),
        *chord("Super_L", "1", 0),
        wait(run.delay),
        text("z"),
    )
    time.sleep(SETTLE_S)
    a_keys = run.a.keys(run.marks[run.a.title])
    letters = [k for k in a_keys if k[0] != "Meta"]
    if stray := run.b.keys(run.marks[run.b.title]):
        return f"{run.b.title} got {stray}"
    if run.a.still_held("Meta", run.marks[run.a.title]):
        return f"{run.a.title} keeps Meta held: {a_keys}"
    if letters != [("z", True), ("z", False)]:
        return f"{run.a.title} got {letters}, wanted z alone"
    focused = run.nest.focused()
    if focused != [run.a.title]:
        return f"desk says {focused} has the keyboard"
    return ""


def close_focused(run: Run) -> str:
    """A has the keys; a third window C opens and takes them, the desk closes
    C, and `delay` ms later x y z all reach one window, the one the desk names.

    Which window takes C's place is the shell's rule: domicile-svelte's is the
    column to C's right, manganese's the window focused before C.
    """
    title = f"focus-close-{run.delay}-{len(run.nest.natives)}"
    c = run.nest.open_native(title)
    if not c.wait_for(c.gained, 0, 3):
        shot = run.nest.scratch / f"{run.scenario}-{run.pair}-{run.delay}.png"
        run.nest.cli("screenshot", str(shot))
        return f"{title} opened without the keyboard, desk says {run.nest.focused()}"
    time.sleep(SETTLE_S)
    ids = [str(w["id"]) for w in run.nest.windows() if w.get("title") == title]
    if len(ids) != 1:
        return f"{len(ids)} windows titled {title}"
    run.nest.cli("close-window", "--window", ids[0])
    try:
        c.process.wait(5)
    except subprocess.TimeoutExpired:
        return f"{title} did not exit on close-window"
    run.nest.emulate(wait(run.delay), text("xyz"))
    time.sleep(SETTLE_S)
    return keys_in_one(run, "xyz")


def keys_in_one(run: Run, typed: str) -> str:
    """Every key of `typed` reached one of A and B, and the desk names it."""
    wanted = [(ch, pressed) for ch in typed for pressed in (True, False)]
    got = {t.title: t.keys(run.marks[t.title]) for t in (run.a, run.b)}
    holders = [title for title, keys in got.items() if keys]
    focused = run.nest.focused()
    if len(holders) != 1 or got[holders[0]] != wanted:
        return f"keys split or lost: {got}, desk says {focused}"
    if focused != holders:
        return f"keys went to {holders[0]}, desk says {focused} has the keyboard"
    return ""


def dialog_close(run: Run) -> str:
    """A has the keys; a window P opens with a dialog (`set_parent`), which
    takes them. The desk closes the dialog, and `delay` ms later x y z reach
    P's window, which the desk names. Neither A nor B hears a key."""
    title = f"focus-dialog-{run.delay}-{len(run.nest.natives)}"
    parent = run.nest.open_native(title, "--dialog")
    try:
        return dialog_closes(run, parent)
    finally:
        for window in run.nest.windows():
            if str(window.get("title", "")).startswith(title):
                # The dialog may go between the listing and the close.
                with contextlib.suppress(RuntimeError):
                    run.nest.cli("close-window", "--window", str(window["id"]))
        with contextlib.suppress(subprocess.TimeoutExpired):
            parent.process.wait(5)
        # The strip slides B in after P closes; the next case's press waits.
        time.sleep(SETTLE_S)


def dialog_closes(run: Run, parent: Native) -> str:
    title = parent.title
    if not parent.wait_for(DIALOG_OPENED, 0, 5):
        return f"{title} opened no dialog"
    opened = next(m for line in parent.since(0) if (m := DIALOG_OPENED.match(line)))
    dialog_surface = opened.group(1)

    def entered() -> list[str]:
        return [
            m.group(1) for line in parent.since(0) if (m := KEYS_ENTER_ON.match(line))
        ]

    if not until(lambda: dialog_surface in entered(), 5):
        return f"the dialog never got the keys: entered {entered()}"
    time.sleep(SETTLE_S)
    ids = [
        str(w["id"]) for w in run.nest.windows() if w.get("title") == f"{title} dialog"
    ]
    if len(ids) != 1:
        return f"{len(ids)} windows titled {title} dialog"
    mark = parent.mark()
    run.nest.cli("close-window", "--window", ids[0])
    if not parent.wait_for(DIALOG_CLOSED, mark, 5):
        return "the dialog did not close on close-window"
    run.nest.emulate(wait(run.delay), text("xyz"))
    time.sleep(SETTLE_S)
    got = parent.keys(mark)
    stray = {t.title: t.keys(run.marks[t.title]) for t in (run.a, run.b)}
    focused = run.nest.focused()
    last = entered()[-1]
    if any(stray.values()):
        return f"keys left {title}: {stray}"
    wanted = [(c, pressed) for c in "xyz" for pressed in (True, False)]
    if got != wanted:
        return f"{title} got {got}, wanted {wanted}"
    if last == dialog_surface:
        return f"the keys went to the closed dialog's surface {last}"
    if focused != [title]:
        return f"desk says {focused} has the keyboard"
    return ""


UNLOCK: Final = (
    '(() => { const f = document.querySelector("[data-lock-content] form");'
    ' if (!f) return "no form"; const i = f.querySelector("input");'
    ' Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")'
    '.set.call(i, "anything");'
    ' i.dispatchEvent(new Event("input", { bubbles: true }));'
    ' f.requestSubmit(); return "sent"; })()'
)


def locked(nest: Nest) -> bool:
    return bool(json.loads(nest.cli("status", "--json"))["status"]["locked"])


def until(check: Callable[[], bool], timeout: float) -> bool:
    deadline = time.monotonic() + timeout
    while not check():
        # The desk tells no event for these; read its state again.
        if time.monotonic() > deadline:
            return False
        time.sleep(0.1)
    return True


def lock_typing(run: Run) -> str:
    """A has the keys and the person types x y z, 150 ms apart; `delay` ms
    in, the desk locks. No key press reaches A once the desk says it is
    locked. The lock opens, q: A hears it and has the keyboard.

    The desk refuses emulated input while locked, so keys typed then end the
    request: what is checked is that none slips through to A. The lock opens
    only where /etc/pam.d/domicile permits anyone: run the harness in the
    namespace the nest-unlock note describes."""
    refused: list[str] = []

    def type_xyz() -> None:
        try:
            run.nest.emulate(text("x"), wait(150), text("y"), wait(150), text("z"))
        except RuntimeError as error:
            refused.append(str(error))

    typing = threading.Thread(target=type_xyz)
    typing.start()
    time.sleep(run.delay / 1000)
    before_lock = run.a.mark()
    run.nest.cli("lock")
    if not until(lambda: locked(run.nest), 5):
        typing.join()
        return "the desk did not lock"
    at_lock = run.a.mark()
    typing.join()
    time.sleep(SETTLE_S)
    # A page loses the keys when the engine hears of the lock, after the
    # compositor locked: a key the desk took just before the lock can reach
    # it before its blur. A native window keeps wl_keyboard focus, and the
    # compositor drops its keys from the moment it locks.
    lost_at = run.a.first(run.a.lost, before_lock)
    after_lock = (
        run.a.keys(before_lock, after=lost_at)
        if lost_at is not None
        else run.a.keys(at_lock)
    )
    slipped = [k for k in after_lock if k[1]]
    before_q = run.a.mark()
    said = run.nest.shell_eval(UNLOCK)
    if not until(lambda: not locked(run.nest), 5):
        return f"the lock did not open: {said}"
    time.sleep(SETTLE_S)
    run.nest.emulate(text("q"))
    time.sleep(SETTLE_S)
    if stray := run.b.keys(run.marks[run.b.title]):
        return f"{run.b.title} got {stray}"
    if slipped:
        return f"{run.a.title} got {slipped} while locked"
    after = run.a.keys(before_q)
    if after != [("q", True), ("q", False)]:
        return f"{run.a.title} got {after} after the lock opened, wanted q"
    focused = run.nest.focused()
    if focused != [run.a.title]:
        return f"desk says {focused} has the keyboard"
    return ""


def agent_opens(workspace: str | None, weston: bool) -> Callable[[Run], str]:
    """A has the keys and the person types; `delay` ms in, an agent moves to
    `workspace` if one is given, then starts a window: a test-client, or
    weston-smoke. Every key lands in A, and A keeps the keyboard."""

    def scenario(run: Run) -> str:
        session = run.nest.let_agent_in()
        program = [str(run.nest.test_client), "--title", "focus-agent"]
        if weston:
            if run.nest.weston is None:
                return "no --weston to start weston-smoke from"
            program = [str(run.nest.weston / "bin" / "weston-smoke")]
        # Allowing the agent was a press on the shell's dialog: give A the keys.
        run.start()
        before = {str(w["id"]) for w in run.nest.windows()}
        typing = threading.Thread(
            target=run.nest.emulate,
            args=(text("x"), wait(200), text("y"), wait(200), text("z")),
        )
        typing.start()
        time.sleep(run.delay / 1000)
        if workspace is not None:
            run.nest.cli("send-shell", "--agent", session, "workspace", workspace)
        run.nest.cli("exec", "--agent", session, *program)
        typing.join()
        deadline = time.monotonic() + 10
        opened: list[str] = []
        while not opened and time.monotonic() < deadline:
            # The window maps on its own time; nothing here hears it.
            opened = [
                str(w["id"]) for w in run.nest.windows() if str(w["id"]) not in before
            ]
            time.sleep(0.2)
        run.nest.emulate(text("q"))
        time.sleep(SETTLE_S)
        run.nest.cli(
            "screenshot", str(run.nest.scratch / f"{run.scenario}-{run.delay}.png")
        )
        (run.nest.scratch / f"{run.scenario}-{run.delay}.json").write_text(
            json.dumps(
                {
                    "status": json.loads(run.nest.cli("status", "--json")),
                    "windows": run.nest.windows(),
                },
                indent=2,
            )
        )
        why = "" if opened else "the agent's window never opened"
        why = why or run.keys_stay_in_a("xyzq")
        for window in opened:
            run.nest.cli("close-window", "--window", window)
        return why

    return scenario


SCENARIOS: Final[dict[str, Callable[[Run], str]]] = {
    "press-then-type": press_then_type,
    "type-while-pressed": type_while_pressed,
    "held-modifier": held_modifier,
    "repeat-move": repeat_move,
    "bar-press": chrome_press("bar"),
    "bar-button-press": chrome_press("button"),
    "gap-press": chrome_press("gap"),
    "gap-scroll": scroll_over("gap"),
    "bar-scroll": scroll_over("bar"),
    "window-scroll": scroll_over(None),
    "menu-keys": menu_keys,
    "menu-press-out": menu_press_out,
    "inhibited-chord": inhibited_chord,
    "while-inhibited": while_inhibited,
    "workspace-key": workspace_key,
    "close-focused": close_focused,
    "lock-typing": lock_typing,
    "dialog-close": dialog_close,
    "agent-exec": agent_opens(None, weston=False),
    "agent-workspace": agent_opens("9", weston=True),
}
MENU: Final = frozenset({"menu-keys", "menu-press-out"})
INHIBIT: Final = frozenset({"inhibited-chord", "while-inhibited"})
AGENT: Final = frozenset({"agent-exec", "agent-workspace"})
LOCK: Final = frozenset({"lock-typing"})
PLAIN: Final = frozenset(SCENARIOS) - MENU - INHIBIT - AGENT - LOCK
# Cases on two displays: those that need only the two windows.
DISPLAYS: Final = frozenset(
    {
        "press-then-type",
        "type-while-pressed",
        "held-modifier",
        "repeat-move",
        "window-scroll",
    }
)


@dataclasses.dataclass(frozen=True)
class Window:
    """A window a setup opens: a test-client with flags, or the page."""

    title: str
    flags: tuple[str, ...] = ()

    def open(self, nest: Nest) -> Target:
        if self.title == "focus-page":
            return nest.open_page()
        return nest.open_native(self.title, *self.flags)


@dataclasses.dataclass(frozen=True)
class Setup:
    """Two windows, and the pairs run on them.

    A pair names which window has the keys first (A) and which the press moves
    them to (B), as indexes into `windows`.
    """

    windows: tuple[Window, Window]
    pairs: dict[str, tuple[int, int]]
    scenarios: frozenset[str]
    # With 2, the second window moves to the right display.
    displays: int = 1
    # A config module whose Shell the desk runs instead of `--shell`.
    config: str | None = None


NATIVE_A: Final = Window("focus-a")
NATIVE_B: Final = Window("focus-b")
PAGE_WINDOW: Final = Window("focus-page")
MENU_WINDOW: Final = Window("focus-menu", ("--grabbing-menu",))
INHIBIT_WINDOW: Final = Window("focus-inhibit", ("--inhibit-shortcuts",))
# manganese binds no chord that stays the shell's under an inhibitor, so the
# inhibit setup binds one as a user's config would.
INHIBIT_CONFIG: Final = """\
import { runManganese } from "@domicile-desktop/manganese";
import { DEFAULT_KEYBINDINGS } from "@domicile-desktop/manganese-window-management/keyboard/commands";
import { KeyAction } from "@domicile-desktop/sdk/key-action";

export const Shell = runManganese({
  keybindings: {
    keybindings: {
      ...DEFAULT_KEYBINDINGS,
      "--inhibited Meta+Escape": KeyAction.SendShell(["shortcuts-inhibitor", "toggle"]),
    },
  },
});
"""
# One nest per setup: the shell shows only two windows on a workspace.
SETUPS: Final = {
    "natives": Setup((NATIVE_A, NATIVE_B), {"native->native": (0, 1)}, PLAIN),
    "mixed": Setup(
        (NATIVE_A, PAGE_WINDOW),
        {"native->page": (0, 1), "page->native": (1, 0)},
        PLAIN,
    ),
    "menu": Setup((MENU_WINDOW, NATIVE_B), {"menu->native": (0, 1)}, MENU),
    "menu-page": Setup((MENU_WINDOW, PAGE_WINDOW), {"menu->page": (0, 1)}, MENU),
    "agent": Setup((NATIVE_A, NATIVE_B), {"native+agent": (0, 1)}, AGENT),
    "lock": Setup(
        (NATIVE_A, PAGE_WINDOW),
        {"native+lock": (0, 1), "page+lock": (1, 0)},
        LOCK,
    ),
    "inhibit": Setup(
        (INHIBIT_WINDOW, NATIVE_B),
        {"inhibit->native": (0, 1)},
        INHIBIT,
        config=INHIBIT_CONFIG,
    ),
    "displays": Setup(
        (NATIVE_A, PAGE_WINDOW),
        {"native->page/2": (0, 1), "page/2->native": (1, 0)},
        DISPLAYS,
        displays=2,
    ),
}


@contextlib.contextmanager
def nest_from(
    arguments: argparse.Namespace, setup: str, config: str | None = None
) -> Iterator[Nest]:
    base = (
        Path(tempfile.mkdtemp(prefix="focus-seat."))
        if arguments.scratch is None
        else arguments.scratch
    )
    scratch = base / setup
    log(f"scratch {scratch}")
    nest = Nest(
        arguments.domicile,
        arguments.shell,
        arguments.test_client,
        scratch,
        arguments.weston,
        config,
    )
    try:
        yield nest
    finally:
        nest.close()


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "--domicile",
        type=Path,
        required=True,
        help="a domicile package: DIR/bin/domicile",
    )
    parser.add_argument("--test-client", type=Path, required=True)
    parser.add_argument(
        "--weston", type=Path, help="a weston package, for agent-workspace"
    )
    parser.add_argument(
        "--wf-recorder", type=Path, help="record each nest's displays with this binary"
    )
    parser.add_argument(
        "--shell", type=Path, required=True, help="the shell module the desk serves"
    )
    parser.add_argument(
        "--scratch", type=Path, help="HOME, XDG dirs and logs (default: a new temp dir)"
    )
    parser.add_argument(
        "--delays",
        type=lambda s: [int(d) for d in s.split(",")],
        default=list(DELAYS_MS),
    )
    parser.add_argument(
        "--size", default="1024x768", help="the desk's size, for finding windows"
    )
    parser.add_argument(
        "--repeat",
        type=int,
        default=1,
        help="run each case this many times; races fail some runs",
    )
    every_pair = ",".join(pair for setup in SETUPS.values() for pair in setup.pairs)
    parser.add_argument("--pairs", default=every_pair)
    parser.add_argument(
        "scenarios", nargs="*", default=list(SCENARIOS), help=", ".join(SCENARIOS)
    )
    arguments = parser.parse_args()
    unknown = set(arguments.scenarios) - set(SCENARIOS)
    if unknown:
        parser.error(f"no scenario {sorted(unknown)}")
    width, height = (int(n) for n in arguments.size.split("x"))
    wanted = set(arguments.pairs.split(","))
    failed = 0
    for name, setup in SETUPS.items():
        scenarios = [s for s in arguments.scenarios if s in setup.scenarios]
        if not wanted & set(setup.pairs) or not scenarios:
            continue
        with nest_from(arguments, name, setup.config) as nest:
            if setup.displays > 1:
                for display in range(setup.displays):
                    nest.add_monitor(f"display-{display}", arguments.size)
                time.sleep(1)
            if arguments.wf_recorder is not None:
                nest.record(arguments.wf_recorder)
            windows = [window.open(nest) for window in setup.windows]
            time.sleep(1)
            if setup.displays > 1:
                # The last window opened has the keys. Side by side, it is at
                # the right edge, and `move right` takes it on to the next
                # display, as sway's does. As tabs, it stays.
                nest.cli("send-shell", "layout", "toggle", "split")
                time.sleep(SETTLE_S)
                nest.cli("send-shell", "move", "right")
                time.sleep(SETTLE_S)
                points = find_points(nest, windows, width * setup.displays, height)
                if points[windows[1].title][0] < width:
                    raise RuntimeError(f"{windows[1].title} stayed on display 0")
            else:
                # manganese opens a workspace's windows as tabs, and a press
                # needs both on screen. find_points fails if they are not.
                nest.cli("send-shell", "layout", "toggle", "split")
                time.sleep(SETTLE_S)
                points = find_points(nest, windows, width, height)
                points |= find_chrome(nest, windows, width, height)
            log(f"{name}: windows at {points}")
            for scenario in scenarios:
                for pair, (a, b) in setup.pairs.items():
                    if pair not in wanted:
                        continue
                    for delay in [
                        d for d in arguments.delays for _ in range(arguments.repeat)
                    ]:
                        run = Run(
                            nest, scenario, pair, windows[a], windows[b], points, delay
                        )
                        run.start()
                        case = run.verdict(SCENARIOS[scenario](run))
                        failed += not case.ok
                        print(json.dumps(dataclasses.asdict(case)), flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())

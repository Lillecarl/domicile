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
from pathlib import Path
from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:
    from collections.abc import Callable, Iterator

DELAYS_MS: Final = (0, 5, 50, 300)
SETTLE_S: Final = 0.4
STARTUP_S: Final = 90.0
# Evdev codes on the default (us) keymap, as a native window reports them.
EVDEV_NAMES: Final = {45: "x", 21: "y", 44: "z", 16: "q", 42: "Shift"}
SHIFT_MASK: Final = 1
KEY_LINE: Final = re.compile(r"^wl_keyboard@\d+\.key\(\d+, \d+, (\d+), (\d)\)$")
KEYS_ENTER: Final = re.compile(r"^wl_keyboard@\d+\.enter\(")
KEYS_LEFT: Final = re.compile(r"^wl_keyboard@\d+\.keys_left\(")
MODIFIERS: Final = re.compile(r"^wl_keyboard@\d+\.modifiers\(\d+, (\d+),")
POINTER_SEEN: Final = re.compile(r"^wl_pointer@\d+\.(enter|motion)\(")
APP_SOCKET: Final = re.compile(r"^wayland-\d+$")
PAGE_KEY: Final = re.compile(r"^key(down|up) (\S+) shift=(true|false)")

PAGE: Final = """<!doctype html>
<title>focus-page</title>
<body style="margin:0;height:100vh;background:#cde">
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
addEventListener("pointermove", () => { if (!inside) { inside = true; send("pointer"); } });
document.documentElement.addEventListener("pointerleave", () => { inside = false; send("pointerleave"); });
addEventListener("pointerdown", () => send("pointerdown"));
addEventListener("pointerup", () => send("pointerup"));
addEventListener("load", () => send(`load focused=${document.hasFocus()}`));
</script>
"""


def log(message: str) -> None:
    print(f"focus-seat: {message}", file=sys.stderr, flush=True)


@dataclasses.dataclass
class Line:
    at: float
    text: str


class Target:
    """Something that can hold the keyboard, and the events it received."""

    def __init__(self, title: str) -> None:
        self.title = title
        self.lines: list[Line] = []
        self.changed = threading.Condition()

    def heard(self, text: str) -> None:
        with self.changed:
            self.lines.append(Line(time.monotonic(), text))
            self.changed.notify_all()

    def mark(self) -> int:
        with self.changed:
            return len(self.lines)

    def since(self, mark: int) -> list[str]:
        with self.changed:
            return [line.text for line in self.lines[mark:]]

    def wait_for(self, pattern: re.Pattern[str], mark: int, timeout: float) -> bool:
        with self.changed:
            return self.changed.wait_for(
                lambda: any(pattern.search(t.text) for t in self.lines[mark:]), timeout
            )

    def evidence(self, mark: int) -> list[str]:
        noise = ("motion(", "frame()", "relative_motion", ".release()")
        return [line for line in self.since(mark) if not any(n in line for n in noise)]

    # What each kind of window reports, in common terms.
    gained: re.Pattern[str]
    lost: re.Pattern[str]
    pointer_seen: re.Pattern[str]

    def keys(self, mark: int) -> list[tuple[str, bool]]:
        raise NotImplementedError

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

    def __init__(self, title: str, process: subprocess.Popen[str]) -> None:
        super().__init__(title)
        self.process = process
        threading.Thread(target=self.read, daemon=True).start()

    def read(self) -> None:
        if self.process.stderr is None:
            raise RuntimeError("test-client started without a stderr pipe")
        for text in self.process.stderr:
            self.heard(text.rstrip("\n"))

    def keys(self, mark: int) -> list[tuple[str, bool]]:
        found = (KEY_LINE.match(line) for line in self.since(mark))
        return [
            (EVDEV_NAMES.get(int(m.group(1)), m.group(1)), m.group(2) == "1")
            for m in found
            if m
        ]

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

    def keys(self, mark: int) -> list[tuple[str, bool]]:
        found = (PAGE_KEY.match(line) for line in self.since(mark))
        return [
            (
                m.group(2).lower() if len(m.group(2)) == 1 else m.group(2),
                m.group(1) == "down",
            )
            for m in found
            if m
        ]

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
        self, domicile: Path, shell: Path, test_client: Path, scratch: Path
    ) -> None:
        self.domicile = domicile
        self.test_client = test_client
        self.scratch = scratch
        # Sockets live here: keep the path short, under the 108-byte limit.
        self.runtime = Path(
            tempfile.mkdtemp(prefix="fs.", dir=f"/run/user/{os.getuid()}")
        )
        for name in ("home", "config", "cache", "data", "state"):
            (scratch / name).mkdir(parents=True, exist_ok=True)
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
        self.desk_log = scratch / "desk.log"
        self.desk = subprocess.Popen(
            ["dbus-run-session", "--", str(domicile / "bin" / "domicile"), str(shell)],
            env=self.env,
            stdin=subprocess.DEVNULL,
            stdout=self.desk_log.open("w"),
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        self.targets: list[Target] = []
        self.natives: list[Native] = []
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
        self.ask_at(self.sock, {"type": "emulate", "input": list(steps)})

    def cli(self, *args: str) -> str:
        return subprocess.run(
            [str(self.domicile / "bin" / "domicile"), *args],
            env=self.env | {"DOMICILE_SOCK": str(self.sock)},
            check=True,
            capture_output=True,
            text=True,
        ).stdout

    def focused(self) -> list[str]:
        listed = json.loads(self.cli("list-windows", "--json"))
        windows = listed if isinstance(listed, list) else listed.get("windows", [])
        return [w["title"] for w in windows if w.get("focused")]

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

    def close(self) -> None:
        for target in self.targets:
            lines = "".join(f"{line.at:.3f} {line.text}\n" for line in target.lines)
            (self.scratch / f"{target.title}.log").write_text(lines)
        for window in self.natives:
            window.process.terminate()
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


@dataclasses.dataclass
class Case:
    scenario: str
    pair: str
    delay_ms: int
    ok: bool
    why: str
    # Per-window event lines and the desk's focus, for the report.
    evidence: dict[str, list[str]]


@dataclasses.dataclass
class Run:
    """One case being run: the two windows, their marks, and the verdict."""

    nest: Nest
    scenario: str
    a: Target
    b: Target
    points: dict[str, tuple[int, int]]
    delay: int
    marks: dict[str, int] = dataclasses.field(default_factory=dict)

    def start(self) -> None:
        """Give A the keyboard, then mark both logs."""
        mark = self.a.mark()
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
        pair = f"{type(self.a).__name__.lower()}->{type(self.b).__name__.lower()}"
        return Case(self.scenario, pair, self.delay, not why, why, evidence)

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
    return run.keys_land_in_b("xyz")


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
    return run.keys_land_in_b("xyz")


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


SCENARIOS: Final[dict[str, Callable[[Run], str]]] = {
    "press-then-type": press_then_type,
    "type-while-pressed": type_while_pressed,
    "held-modifier": held_modifier,
}


# Each setup opens two windows; a pair names which has the keys first (A) and
# which the press moves them to (B), as indexes into those two.
SETUPS: Final = {
    "natives": {"native->native": (0, 1)},
    "mixed": {"native->page": (0, 1), "page->native": (1, 0)},
}


@contextlib.contextmanager
def nest_from(arguments: argparse.Namespace, setup: str) -> Iterator[Nest]:
    base = (
        Path(tempfile.mkdtemp(prefix="focus-seat."))
        if arguments.scratch is None
        else arguments.scratch
    )
    scratch = base / setup
    log(f"scratch {scratch}")
    nest = Nest(arguments.domicile, arguments.shell, arguments.test_client, scratch)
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
    parser.add_argument("--pairs", default="native->native,native->page,page->native")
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
    # One nest per window set: a shell may show only two windows at once.
    for setup, pairs in SETUPS.items():
        if not wanted & set(pairs):
            continue
        with nest_from(arguments, setup) as nest:
            first = nest.open_native("focus-a")
            second = (
                nest.open_native("focus-b") if setup == "natives" else nest.open_page()
            )
            windows = (first, second)
            time.sleep(1)
            points = find_points(nest, [first, second], width, height)
            log(f"{setup}: windows at {points}")
            for name in arguments.scenarios:
                for pair, (a, b) in pairs.items():
                    if pair not in wanted:
                        continue
                    for delay in [
                        d for d in arguments.delays for _ in range(arguments.repeat)
                    ]:
                        run = Run(nest, name, windows[a], windows[b], points, delay)
                        run.start()
                        case = run.verdict(SCENARIOS[name](run))
                        failed += not case.ok
                        print(json.dumps(dataclasses.asdict(case)), flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())

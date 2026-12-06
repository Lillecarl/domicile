#!/usr/bin/env python3
"""A guided focus run on the live desk: a person acts, the run judges (#33).

Layer 2 of the focus harness, for what emulated input lacks: real typing
speed, real key repeat, the physical keyboard and its dead keys, real apps.
It opens two test-client windows on a workspace of its own, and the test page
on the other display. The page shows one instruction at a time. The run sees
each action in the windows' logs, judges it, and gives the next one. Escape
twice skips a step.

The run sends no input of its own: it only opens, moves and closes its own
windows.

    guided.py --test-client BIN [--workspace 9] [--move right] [STEP...]

Prints one JSON line per step on stdout, and writes them to the scratch dir.
Exit 1 when a step fails.
"""

from __future__ import annotations

import argparse
import contextlib
import dataclasses
import enum
import http.server
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import TYPE_CHECKING, Final

from focus_seat import KEYS_ENTER, PAGE, Native, Nest, Page, Target, log

if TYPE_CHECKING:
    from collections.abc import Callable

SETTLE_S: Final = 0.6
CLICK_TIMEOUT_S: Final = 120.0
STEP_TIMEOUT_S: Final = 180.0
PAGE_TITLE: Final = "focus-page"
PAGE_REPEAT: Final = re.compile(r"^keydown x .*repeat=true")
NATIVE_REPEAT: Final = re.compile(r"^wl_keyboard@\d+\.key\(\d+, \d+, 45, 2\)$")

GUIDE_PAGE: Final = (
    PAGE
    + """<main style="font:600 40px/1.35 sans-serif;padding:40px;color:#123">
<div style="font-size:20px;opacity:.6">focus guide: press Escape twice to skip a step</div>
<div id="say" style="white-space:pre-wrap;margin-top:24px"></div>
</main>
<script>
new EventSource("/say").onmessage = (e) => {
  document.getElementById("say").textContent = JSON.parse(e.data);
};
</script>
"""
)


class Outcome(enum.StrEnum):
    PASS = "pass"
    FAIL = "fail"
    # The person did something else than asked: the step says nothing.
    MISSED = "missed"
    SKIPPED = "skipped"
    TIMEOUT = "timeout"


@dataclasses.dataclass(frozen=True)
class Verdict:
    outcome: Outcome
    why: str = ""


PASSED: Final = Verdict(Outcome.PASS)


@dataclasses.dataclass
class Result:
    step: str
    pair: str
    outcome: Outcome
    why: str
    seconds: float
    evidence: dict[str, list[str]]


@dataclasses.dataclass(frozen=True)
class Desk:
    """A running desk, reached through its CLI."""

    domicile: str
    env: dict[str, str]

    def cli(self, *args: str) -> str:
        done = subprocess.run(
            [self.domicile, *args],
            env=self.env,
            check=False,
            capture_output=True,
            text=True,
        )
        if done.returncode != 0:
            raise RuntimeError(f"domicile {' '.join(args)}: {done.stderr.strip()}")
        return done.stdout

    def windows(self) -> list[dict[str, object]]:  # list-windows --json entries
        listed = json.loads(self.cli("list-windows", "--json"))
        return listed if isinstance(listed, list) else listed.get("windows", [])

    def focused(self) -> list[str]:
        return [str(w["title"]) for w in self.windows() if w.get("focused")]


class GuideServer(http.server.ThreadingHTTPServer):
    daemon_threads = True
    guide: Guide | None = None


class GuideHandler(http.server.BaseHTTPRequestHandler):
    def guide(self) -> Guide:
        if not isinstance(self.server, GuideServer) or self.server.guide is None:
            raise RuntimeError("a guide handler outside a guide server")
        return self.server.guide

    def do_GET(self) -> None:
        if self.path == "/say":
            self.stream()
            return
        body = GUIDE_PAGE.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def stream(self) -> None:
        guide = self.guide()
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        seen = -1
        while True:
            with guide.said:
                # Times out to write the same text again, which finds a closed
                # connection.
                guide.said.wait_for(
                    lambda s=seen: guide.version != s or guide.closing, 15
                )
                if guide.closing:
                    return
                seen, said = guide.version, guide.instruction
            try:
                self.wfile.write(f"data: {json.dumps(said)}\n\n".encode())
                self.wfile.flush()
            except BrokenPipeError, ConnectionResetError:
                return

    def do_POST(self) -> None:
        said = self.rfile.read(int(self.headers["Content-Length"])).decode()
        self.guide().page.heard(said)
        self.send_response(204)
        self.end_headers()

    def log_message(self, format: str, *args: object) -> None:
        pass


class Guide:
    """The run's windows, the instruction on the page, and waits on both."""

    def __init__(self, desk: Desk, test_client: Path, scratch: Path) -> None:
        self.desk = desk
        self.test_client = test_client
        self.scratch = scratch
        # One condition for every window: a step waits on all of them at once.
        self.changed = threading.Condition()
        self.said = threading.Condition()
        self.instruction = ""
        # What the person is asked, for a scripted person: ("click", title)
        # or ("step", name, a title, b title or "").
        self.cue: tuple[str, ...] = ()
        self.version = 0
        self.closing = False
        self.page = Page(PAGE_TITLE, self.changed)
        self.natives: list[Native] = []
        self.names: dict[str, str] = {PAGE_TITLE: "this page"}
        self.server = GuideServer(("127.0.0.1", 0), GuideHandler)
        self.server.guide = self
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    @property
    def targets(self) -> list[Target]:
        return [*self.natives, self.page]

    def name(self, target: Target) -> str:
        return self.names.get(target.title, target.title)

    def show(self, instruction: str, *cue: str) -> None:
        log(instruction)
        with self.said:
            self.instruction, self.cue = instruction, cue
            self.version += 1
            self.said.notify_all()

    def open_native(self, title: str) -> Native:
        process = subprocess.Popen(
            [str(self.test_client), "--trace", "--title", title],
            env=self.desk.env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
        )
        window = Native(title, process, self.changed)
        self.natives.append(window)
        if not window.wait_for(KEYS_ENTER, 0, 10):
            log(f"{title} opened without the keyboard")
        return window

    def open_page(self) -> None:
        self.desk.cli("open", f"http://127.0.0.1:{self.server.server_address[1]}/")
        if not self.page.wait_for(re.compile(r"^load"), 0, 30):
            raise TimeoutError("the page did not load")

    def marks(self) -> dict[str, int]:
        return {t.title: t.mark() for t in self.targets}

    def until(self, check: Callable[[], bool], timeout: float) -> bool:
        with self.changed:
            return self.changed.wait_for(check, timeout)

    def pressed(self, marks: dict[str, int], names: str | tuple[str, ...]) -> int:
        """Presses of `names` in every window since `marks`."""
        wanted = tuple(names)
        return sum(
            1
            for t in self.targets
            for name, down in t.keys(marks[t.title])
            if down and name in wanted
        )

    def ask(
        self,
        instruction: str,
        done: Callable[[dict[str, int]], bool],
        cue: tuple[str, ...],
        timeout: float = STEP_TIMEOUT_S,
    ) -> tuple[dict[str, int], Verdict | None]:
        """Show `instruction`, wait for `done` or a skip; None when done."""
        marks = self.marks()
        self.show(instruction, *cue)
        skipped = False

        def over() -> bool:
            nonlocal skipped
            skipped = self.pressed(marks, ("Escape",)) >= 2
            return skipped or done(marks)

        if not self.until(over, timeout):
            return marks, Verdict(Outcome.TIMEOUT, f"nothing after {timeout:.0f}s")
        # Releases and late events trail the action that ended the wait.
        time.sleep(SETTLE_S)
        if skipped:
            return marks, Verdict(Outcome.SKIPPED)
        return marks, None

    def holder(self) -> Target | None:
        """The window that got the keyboard last and has not lost it."""
        best: tuple[float, Target] | None = None
        for target in self.targets:
            with self.changed:
                gained = [
                    line.at for line in target.lines if target.gained.search(line.text)
                ]
                lost = [
                    line.at for line in target.lines if target.lost.search(line.text)
                ]
            holds = gained and (not lost or gained[-1] > lost[-1])
            if holds and (best is None or gained[-1] > best[0]):
                best = (gained[-1], target)
        return None if best is None else best[1]

    def give_keys(self, target: Target) -> Verdict | None:
        """Ask for a click on `target` unless it has the keyboard."""
        if self.holder() is target:
            return None
        _, verdict = self.ask(
            f"Click {self.name(target)}.",
            lambda marks: target.first(target.gained, marks[target.title]) is not None,
            ("click", target.title),
            CLICK_TIMEOUT_S,
        )
        return verdict

    def close(self) -> None:
        with self.said:
            self.closing = True
            self.said.notify_all()
        for target in self.targets:
            lines = "".join(f"{line.at:.3f} {line.text}\n" for line in target.lines)
            (self.scratch / f"{target.title}.log").write_text(lines)
        for window in self.natives:
            window.process.terminate()
        # Only the page this run opened: one window with its title, listed now.
        with contextlib.suppress(RuntimeError):
            ids = [
                str(w["id"])
                for w in self.desk.windows()
                if w.get("title") == PAGE_TITLE
            ]
            if len(ids) == 1:
                self.desk.cli("close-window", "--window", ids[0])
            else:
                log(f"{len(ids)} windows titled {PAGE_TITLE}: close it yourself")
        self.server.shutdown()


def presses(
    target: Target, mark: int, names: str | tuple[str, ...], after: float = 0.0
) -> list[str]:
    return [n for n, down in target.keys(mark, after) if down and n in tuple(names)]


def releases(
    target: Target, mark: int, names: str | tuple[str, ...], after: float = 0.0
) -> list[str]:
    return [n for n, down in target.keys(mark, after) if not down and n in tuple(names)]


def lost_since(target: Target, mark: int) -> bool:
    return any(target.lost.search(line) for line in target.since(mark))


def others(g: Guide, *targets: Target) -> list[Target]:
    return [t for t in g.targets if t not in targets]


def stray(g: Guide, marks: dict[str, int], names: str, *owners: Target) -> str:
    for target in others(g, *owners):
        if got := presses(target, marks[target.title], names):
            return f"{g.name(target)} got {got}"
    return ""


def desk_names(g: Guide, target: Target) -> str:
    focused = g.desk.focused()
    if focused != [target.title]:
        return f"the desk says {focused} has the keyboard, the keys went to {g.name(target)}"
    return ""


def typed_in(
    g: Guide, target: Target, mark: int, typed: str, after: float = 0.0
) -> str:
    got = presses(target, mark, typed, after)
    if got != list(typed):
        return f"{g.name(target)} got {got}, wanted {list(typed)}"
    if sorted(releases(target, mark, typed, after)) != sorted(typed):
        return f"{g.name(target)} got releases {releases(target, mark, typed, after)}"
    return ""


def verdict(*whys: str) -> Verdict:
    why = next((w for w in whys if w), "")
    return Verdict(Outcome.FAIL, why) if why else PASSED


def need(b: Target | None) -> Target:
    if b is None:
        raise RuntimeError("this step needs a pair")
    return b


def press_type(g: Guide, a: Target, b: Target | None) -> Verdict:
    """A press moves the keys to B; xyz typed at once lands there, none in A."""
    b = need(b)
    marks, early = g.ask(
        f"Click {g.name(b)}, then type xyz right away.",
        lambda m: g.pressed(m, "xyz") >= 3,
        ("step", "press-type", a.title, b.title),
    )
    if early:
        return early
    gained = b.first(b.gained, marks[b.title])
    if gained is None:
        return Verdict(Outcome.MISSED, f"{g.name(b)} never got the keyboard")
    return verdict(
        stray(g, marks, "xyz", b),
        typed_in(g, b, marks[b.title], "xyz"),
        desk_names(g, b),
    )


def keeps_keys(g: Guide, a: Target, marks: dict[str, int]) -> Verdict:
    return verdict(
        f"{g.name(a)} lost the keyboard" if lost_since(a, marks[a.title]) else "",
        stray(g, marks, "xyz", a),
        typed_in(g, a, marks[a.title], "xyz"),
        desk_names(g, a),
    )


def bar_press(g: Guide, a: Target, _: Target | None) -> Verdict:
    """A press on the shell's bar takes no keys: xyz lands in A."""
    marks, early = g.ask(
        f"{g.name(a).capitalize()} has the keys. Click an empty spot on the top"
        " bar of its display, then type xyz.",
        lambda m: g.pressed(m, "xyz") >= 3,
        ("step", "bar-press", a.title, ""),
    )
    return early or keeps_keys(g, a, marks)


def bar_scroll(g: Guide, a: Target, _: Target | None) -> Verdict:
    """A scroll over the shell's bar takes no keys: xyz lands in A."""
    marks, early = g.ask(
        f"{g.name(a).capitalize()} has the keys. Scroll over the top bar with"
        " the touchpad (or the wheel), then type xyz.",
        lambda m: g.pressed(m, "xyz") >= 3,
        ("step", "bar-scroll", a.title, ""),
    )
    return early or keeps_keys(g, a, marks)


def held_shift(g: Guide, a: Target, b: Target | None) -> Verdict:
    """Shift held across a press on B: A is not left holding it, B gets no
    lone release, and q after it comes unshifted in B."""
    b = need(b)
    marks, early = g.ask(
        f"Hold Shift. Keep holding it and click {g.name(b)}."
        " Let go of Shift, then type q.",
        lambda m: g.pressed(m, "q") >= 1,
        ("step", "held-shift", a.title, b.title),
    )
    if early:
        return early
    a_mark, b_mark = marks[a.title], marks[b.title]
    if b.first(b.gained, b_mark) is None:
        return Verdict(Outcome.MISSED, f"{g.name(b)} never got the keyboard")
    a_keys, b_keys = a.keys(a_mark), b.keys(b_mark)
    if ("Shift", True) not in a_keys:
        return Verdict(Outcome.MISSED, f"Shift never went down in {g.name(a)}")
    if ("Shift", False) not in a_keys and not lost_since(a, a_mark):
        return verdict(f"{g.name(a)} keeps Shift held")
    if (
        ("Shift", False) in b_keys
        and ("Shift", True) not in b_keys
        and not b.release_without_press_ok("Shift", b_mark)
    ):
        return verdict(f"{g.name(b)} got a Shift release with no press")
    if b.shift_held_at("q", b_mark):
        return verdict(f"{g.name(b)} still held Shift when q came")
    return verdict(
        stray(g, marks, "q", b),
        typed_in(g, b, b_mark, "q"),
        desk_names(g, b),
    )


def repeats_in(target: Target, mark: int, before: float) -> int:
    pattern = PAGE_REPEAT if isinstance(target, Page) else NATIVE_REPEAT
    with target.changed:
        return sum(
            1
            for line in target.lines[mark:]
            if line.at < before and pattern.search(line.text)
        )


def repeat_move(g: Guide, a: Target, b: Target | None) -> Verdict:
    """x held until it repeats, then a press on B: A gets no x after it loses
    the keyboard, B gets no x press or repeat, and q reaches B."""
    b = need(b)
    marks, early = g.ask(
        f"Hold x down until it repeats. Keep holding it and click {g.name(b)}."
        " Let go of x, then type q.",
        lambda m: g.pressed(m, "q") >= 1,
        ("step", "repeat-move", a.title, b.title),
    )
    if early:
        return early
    a_mark, b_mark = marks[a.title], marks[b.title]
    lost_at = a.first(a.lost, a_mark)
    if lost_at is None or b.first(b.gained, b_mark) is None:
        return Verdict(Outcome.MISSED, f"the keys never moved to {g.name(b)}")
    if not presses(a, a_mark, "x"):
        return Verdict(Outcome.MISSED, f"x never went down in {g.name(a)}")
    # A native window repeats keys itself unless the desk sends them (state 2).
    if isinstance(a, Page) and not repeats_in(a, a_mark, lost_at):
        return Verdict(
            Outcome.MISSED, "x did not repeat before the click: hold it longer"
        )
    if late := presses(a, a_mark, "x", lost_at):
        return verdict(
            f"{g.name(a)} got {len(late)} x presses after it lost the keyboard"
        )
    b_keys = b.keys(b_mark)
    if got := presses(b, b_mark, "x"):
        return verdict(f"{g.name(b)} got {len(got)} x presses or repeats")
    if ("x", False) in b_keys and isinstance(b, Page):
        return verdict(f"{g.name(b)} got an x release with no press")
    return verdict(
        stray(g, marks, "q", b),
        typed_in(g, b, b_mark, "q"),
        desk_names(g, b),
    )


DEAD: Final = "Dead"


def typed(target: Target, mark: int) -> list[str]:
    """What the page's text field took since `mark`, one entry an input."""
    return [
        line.removeprefix("input ")
        for line in target.since(mark)
        if line.startswith("input ")
    ]


def dead_key(g: Guide, a: Target, _: Target | None) -> Verdict:
    """In the page's text field, a dead key then e gives é.

    Chromium composes only in a text field: on the page itself the dead key
    and e arrive apart, on every platform.
    """
    if not isinstance(a, Page):
        raise TypeError("dead-key reads composed keys: the page only")
    marks, early = g.ask(
        "Click the text field at the bottom of this page. Then type é in it with "
        "your dead key: press ´, then e.",  # noqa: RUF001
        lambda m: g.pressed(m, ("e", "é")) >= 1 or bool(typed(a, m[a.title])),
        ("step", "dead-key", a.title, ""),
    )
    if early:
        return early
    got = typed(a, marks[a.title])
    if not got:
        keys = presses(a, marks[a.title], ("e", "é", DEAD))
        return Verdict(Outcome.MISSED, f"the text field took nothing; keys {keys}")
    return verdict("" if "é" in got else f"the dead key and e typed {got}")


def dead_key_move(g: Guide, a: Target, b: Target | None) -> Verdict:
    """A dead key pressed in A stays there: e typed in B after a press on it
    is a plain e."""
    b = need(b)
    if not isinstance(b, Page):
        raise TypeError("dead-key-move reads composed keys: B is the page")
    marks, early = g.ask(
        f"Press your dead key ´ once. Then click {g.name(b)} and type e.",  # noqa: RUF001
        lambda m: g.pressed(m, ("e", "é")) >= 1,
        ("step", "dead-key-move", a.title, b.title),
    )
    if early:
        return early
    if not any(down for _, down in a.keys(marks[a.title])):
        return Verdict(Outcome.MISSED, f"no key went down in {g.name(a)}")
    if b.first(b.gained, marks[b.title]) is None:
        return Verdict(Outcome.MISSED, f"{g.name(b)} never got the keyboard")
    got = presses(b, marks[b.title], ("e", "é", DEAD))
    if "é" in got:
        return verdict(f"the dead key from {g.name(a)} composed in {g.name(b)}: {got}")
    return verdict("" if got == ["e"] else f"{g.name(b)} got {got}, wanted e")


def workspace_key(g: Guide, a: Target, _: Target | None) -> Verdict:
    """Away to another workspace by key and back: xyz lands in A."""
    marks, early = g.ask(
        "Go to another workspace with your keyboard, and come back the same"
        " way. Then type xyz.",
        lambda m: g.pressed(m, "z") >= 1,
        ("step", "workspace-key", a.title, ""),
    )
    if early:
        return early
    mark = marks[a.title]
    if not lost_since(a, mark):
        return Verdict(Outcome.MISSED, f"{g.name(a)} kept the keyboard: no switch")
    back = a.first(a.gained, mark)
    if back is None:
        return verdict(f"{g.name(a)} did not get the keyboard back")
    if a.still_held("Meta", mark):
        return verdict(f"{g.name(a)} keeps Meta held")
    return verdict(
        stray(g, marks, "xyz", a),
        typed_in(g, a, mark, "xyz", back),
        desk_names(g, a),
    )


def app_return(g: Guide, a: Target, _: Target | None) -> Verdict:
    """Out to a real app and back by a press: xyz lands in A."""
    marks, early = g.ask(
        "Click into a real app on another workspace or display (Firefox,"
        f" Slack or kitty). Come back, click {g.name(a)}, and type xyz.",
        lambda m: g.pressed(m, "z") >= 1,
        ("step", "app-return", a.title, ""),
    )
    if early:
        return early
    mark = marks[a.title]
    if not lost_since(a, mark):
        return Verdict(Outcome.MISSED, f"{g.name(a)} kept the keyboard throughout")
    back = [line.at for line in a.lines[mark:] if a.gained.search(line.text)]
    if not back:
        return verdict(f"{g.name(a)} did not get the keyboard back")
    return verdict(
        stray(g, marks, "xyz", a),
        typed_in(g, a, mark, "xyz", back[-1]),
        desk_names(g, a),
    )


LEFT: Final = "left"
RIGHT: Final = "right"
# Which windows a pair uses: the native on the left, on the right, the page.
PAIRS: Final[dict[str, tuple[str, str | None]]] = {
    "native->native": (LEFT, RIGHT),
    "native->page": (LEFT, PAGE_TITLE),
    "page->native": (PAGE_TITLE, LEFT),
    "native": (LEFT, None),
    "page": (PAGE_TITLE, None),
}
# A step gets the window with the keys (A) and, for a pair, the one to move
# them to (B). It asks, waits, and judges.
STEPS: Final[
    dict[str, tuple[Callable[[Guide, Target, Target | None], Verdict], tuple[str, ...]]]
] = {
    "press-type": (press_type, ("native->native", "native->page", "page->native")),
    "bar-press": (bar_press, ("native", "page")),
    "bar-scroll": (bar_scroll, ("native",)),
    "held-shift": (held_shift, ("native->native", "native->page", "page->native")),
    "repeat-move": (repeat_move, ("native->native", "native->page", "page->native")),
    "dead-key": (dead_key, ("page",)),
    "dead-key-move": (dead_key_move, ("native->page",)),
    "workspace-key": (workspace_key, ("native",)),
    "app-return": (app_return, ("native",)),
}


def calibrate(g: Guide) -> dict[str, Target]:
    """Ask for a click on the left native: the test windows look alike."""
    left, right = g.natives
    _, early = g.ask(
        "A focus test. Two blue windows that blink fast are open side by side.\n"
        "Click the left one.",
        lambda m: any(n.first(n.gained, m[n.title]) for n in g.natives),
        ("click", "left"),
        CLICK_TIMEOUT_S,
    )
    if early:
        raise RuntimeError(f"no click on a blue window: {early.outcome}")
    clicked = g.holder()
    if clicked is right:
        left, right = right, left
    elif clicked is not left:
        raise RuntimeError(f"the click went to {clicked}, not a blue window")
    g.names[left.title] = "the left blue window"
    g.names[right.title] = "the right blue window"
    return {LEFT: left, RIGHT: right, PAGE_TITLE: g.page}


def open_windows(g: Guide, workspace: str | None, move: str | None) -> None:
    if workspace is not None:
        g.desk.cli("send-shell", "workspace", workspace)
        time.sleep(SETTLE_S)
    g.open_native("focus-guided-1")
    g.open_native("focus-guided-2")
    g.open_page()
    time.sleep(SETTLE_S)
    if move is not None:
        # The page opened last and has the keyboard: its column moves.
        g.desk.cli("send-shell", "move-to-screen", move)
        time.sleep(SETTLE_S)


def run_steps(g: Guide, steps: list[str], pairs: set[str], out: Path) -> list[Result]:
    windows = calibrate(g)
    results: list[Result] = []
    with out.open("a") as report:
        for name in steps:
            step, step_pairs = STEPS[name]
            for pair in step_pairs:
                if pair not in pairs:
                    continue
                a_key, b_key = PAIRS[pair]
                a = windows[a_key]
                b = None if b_key is None else windows[b_key]
                started = time.monotonic()
                marks = g.marks()
                for attempt in range(2):
                    verdict = g.give_keys(a) or step(g, a, b)
                    if verdict.outcome is not Outcome.MISSED or attempt:
                        break
                    g.show(f"That did not test it: {verdict.why}. Once more.")
                    time.sleep(2.5)
                result = Result(
                    name,
                    pair,
                    verdict.outcome,
                    verdict.why,
                    round(time.monotonic() - started, 1),
                    {t.title: t.evidence(marks[t.title]) for t in g.targets},
                )
                results.append(result)
                line = json.dumps(dataclasses.asdict(result))
                print(line, flush=True)
                report.write(line + "\n")
                log(f"{name} {pair}: {verdict.outcome} {verdict.why}")
    counts = {o: sum(r.outcome is o for r in results) for o in Outcome}
    summary = ", ".join(f"{n} {o}" for o, n in counts.items() if n)
    g.show(f"Done: {summary}.\nThe run closes its windows now.")
    time.sleep(3)
    return results


def find_sock(env: dict[str, str]) -> str:
    """The live desk's socket: DOMICILE_SOCK if it answers, else the newest that does."""
    named = env.get("DOMICILE_SOCK")
    runtime = Path(env.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}"))
    candidates = [Path(named)] if named else []
    candidates += sorted(
        runtime.glob("domicile-ipc.*.sock"),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    for sock in candidates:
        try:
            Nest.ask_at(sock, {"type": "status"})
        except OSError, ValueError, RuntimeError:
            continue
        return str(sock)
    raise RuntimeError(f"no desk answers in {runtime}")


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--domicile", default="domicile", help="the desk's CLI")
    parser.add_argument("--test-client", type=Path, required=True)
    parser.add_argument("--workspace", default="9", help="the run's own workspace")
    parser.add_argument(
        "--move", default="right", help="move-to-screen direction for the page"
    )
    parser.add_argument("--scratch", type=Path, help="logs and the report")
    parser.add_argument("--pairs", default=",".join(PAIRS))
    parser.add_argument("steps", nargs="*", default=list(STEPS), help=", ".join(STEPS))
    arguments = parser.parse_args()
    if unknown := set(arguments.steps) - set(STEPS):
        parser.error(f"no step {sorted(unknown)}")
    scratch = arguments.scratch or Path(tempfile.mkdtemp(prefix="focus-guided."))
    scratch.mkdir(parents=True, exist_ok=True)
    log(f"scratch {scratch}")
    env = dict(os.environ)
    env["DOMICILE_SOCK"] = find_sock(env)
    desk = Desk(arguments.domicile, env)
    displays = json.loads(desk.cli("list-displays", "--json"))
    if len(displays) < 2:
        raise SystemExit("the run puts its guide on a second display: found one")
    guide = Guide(desk, arguments.test_client, scratch)
    try:
        open_windows(guide, arguments.workspace, arguments.move)
        results = run_steps(
            guide,
            arguments.steps,
            set(arguments.pairs.split(",")),
            scratch / "report.jsonl",
        )
    finally:
        guide.close()
    return 1 if any(r.outcome is Outcome.FAIL for r in results) else 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""The guided run against a nested desk, with a scripted person.

Proves the guided run's plumbing and judges without a person: the person here
acts on each cue through the nest's seat. Emulated keys never repeat and the
nest's keymap has no dead keys, so those steps end missed or skipped.

    guided_check.py --domicile DIR --test-client BIN --shell SHELL.js [--scratch DIR]
"""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Final

from focus_seat import (
    Nest,
    button,
    chord,
    find_points,
    key,
    log,
    point_to,
    scroll,
    text,
    wait,
)
from guided import PAGE_TITLE, STEPS, Desk, Guide, Outcome, open_windows, run_steps

SIZE: Final = (1024, 768)
# A spot on the main bar between the workspace buttons and the title; the
# page's display has it one display width right. The main bar's middle holds
# the focused page's controls (Back, Reload, the address), wherever the page
# is: a press there is a press on the page's controls.
BAR: Final = (300, 15)
EXPECTED: Final = {
    ("repeat-move", "page->native"): Outcome.MISSED,
    ("dead-key", "page"): Outcome.SKIPPED,
    ("dead-key-move", "native->page"): Outcome.SKIPPED,
}


class Person:
    """Acts on each cue the guide shows, as a person at the seat would."""

    def __init__(self, guide: Guide, nest: Nest) -> None:
        self.guide = guide
        self.nest = nest
        self.points: dict[str, tuple[int, int]] = {}
        self.thread = threading.Thread(target=self.watch, daemon=True)

    def click(self, title: str) -> list[dict[str, object]]:
        return [point_to(*self.points[title]), button(True), button(False)]

    def watch(self) -> None:
        g = self.guide
        seen = 0
        while True:
            with g.said:
                g.said.wait_for(lambda s=seen: g.version != s or g.closing)
                if g.closing:
                    return
                seen, cue = g.version, g.cue
            if cue:
                time.sleep(0.3)
                self.act(cue)

    def act(self, cue: tuple[str, ...]) -> None:
        if cue == ("click", "left"):
            left = min(self.guide.natives, key=lambda n: self.points[n.title][0])
            self.nest.emulate(*self.click(left.title))
            return
        if cue[0] == "click":
            self.nest.emulate(*self.click(cue[1]))
            return
        _, step, a, b = cue
        escape = [key("Escape", True), key("Escape", False)] * 2
        bar = (BAR[0] + (SIZE[0] if a == PAGE_TITLE else 0), BAR[1])
        steps: dict[str, list[dict[str, object]]] = {
            "press-type": [*self.click(b), text("xyz")] if b else [],
            "bar-press": [point_to(*bar), button(True), button(False), text("xyz")],
            "bar-scroll": [point_to(*bar), scroll(0, 240), text("xyz")],
            "held-shift": [
                key("Shift_L", True),
                *self.click(b),
                key("Shift_L", False),
                text("q"),
            ]
            if b
            else [],
            "repeat-move": [
                key("x", True),
                wait(900),
                *self.click(b),
                wait(900),
                key("x", False),
                text("q"),
            ]
            if b
            else [],
            "dead-key": escape,
            "dead-key-move": escape,
            "workspace-key": [
                *chord("Super_L", "2", 0),
                wait(300),
                *chord("Super_L", "1", 0),
                wait(300),
                text("xyz"),
            ],
            "app-return": [
                *self.click(next(n.title for n in self.guide.natives if n.title != a)),
                wait(300),
                *self.click(a),
                text("xyz"),
            ],
        }
        self.nest.emulate(*steps[step])


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--domicile", type=Path, required=True)
    parser.add_argument("--test-client", type=Path, required=True)
    parser.add_argument("--shell", type=Path, required=True)
    parser.add_argument("--scratch", type=Path)
    parser.add_argument("steps", nargs="*", default=list(STEPS))
    arguments = parser.parse_args()
    scratch = arguments.scratch or Path(tempfile.mkdtemp(prefix="focus-guided-check."))
    log(f"scratch {scratch}")
    nest = Nest(
        arguments.domicile, arguments.shell, arguments.test_client, scratch / "nest"
    )
    try:
        for display in range(2):
            nest.add_monitor(f"display-{display}", f"{SIZE[0]}x{SIZE[1]}")
        time.sleep(1)
        desk = Desk(
            str(arguments.domicile / "bin" / "domicile"),
            nest.env
            | {"DOMICILE_SOCK": str(nest.sock), "WAYLAND_DISPLAY": nest.wayland},
        )
        guide = Guide(desk, arguments.test_client, scratch)
        person = Person(guide, nest)
        try:
            open_windows(guide, None, "right")
            person.points = find_points(nest, guide.targets, SIZE[0] * 2, SIZE[1])
            if person.points[PAGE_TITLE][0] < SIZE[0]:
                raise RuntimeError("the page stayed on the main display")
            log(f"windows at {person.points}")
            person.thread.start()
            results = run_steps(
                guide,
                arguments.steps,
                {p for _, pairs in STEPS.values() for p in pairs},
                scratch / "report.jsonl",
            )
        finally:
            guide.close()
    finally:
        nest.close()
    wrong = [
        (r.step, r.pair, r.outcome, r.why)
        for r in results
        if r.outcome != EXPECTED.get((r.step, r.pair), Outcome.PASS)
    ]
    print(json.dumps({"wrong": wrong, "ran": len(results)}), flush=True)
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())

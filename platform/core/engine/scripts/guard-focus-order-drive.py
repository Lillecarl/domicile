#!/usr/bin/env python3
"""Drive the presses and keys of the focus-order guards at the shell.

The shell is guard-focus-order.js: `term` at 0,0 400x200 and a browser window
at 500,0 500x400. Input goes in over the DevTools protocol; see
guard_webview_devtools.py for why that is the platform's own path.

Each step prints one line, which the guards read:

  DRIVE <step> <what the shell's activeElement was a second later>

Cases:

  app-then-key  a press on `term`, then one in the page, so the page has the
                focus; then a press on `term` and the key `a`
                right after it. With --at-once the four events are written
                before any answer is read, as a person who clicks and types at
                once sends them: the key does not wait for the shell's
                renderer to handle the press. Without it the key waits a
                second.
  app-gone      a press on `term` and the key `a`; then the shell takes
                `term`'s <app> off the page, and the key `a` again. With
                --keep the <app> stays.
  release-then-key
                a press on `term` and the key `a`; then a press on the
                shell's text field and the key `a` written at once, the shell
                busy --busy ms first. With --keep the shell refuses to release
                `term` first.
  stale-app     a press on `term` and the key `a`; with --guest a press in
                the page next; then the shell closes the browser window, and
                the key `a` again.
  touch-scroll  a press on `term`, then one in the page; then a finger drags
                200 px over the shell's background. With --tap the finger
                touches and lifts on the shell's text field instead.
  chrome-button a press on `term`, then one in the page; then a press on the
                shell's plain button, one in the page, and one on the button
                in the shell's toolbar. With --field a press on the shell's
                text field instead.
  field-keeps   a press on the shell's text field; then a press on the
                shell's background, its plain button and the button in its
                toolbar, each written at once with the key `a`, the shell busy
                --busy ms first. With --term one press on `term` and `a`
                instead.
  locked-page   a press on `term`, then one in the page, so the page has the
                focus; then the shell locks the desk, and the driver types `a`,
                then presses in the page and types `a` at once. With --open
                the desk is not locked.
  overlay-keeps a press on `term`, then one in the page, so the page has the
                focus; then a press on the button drawn over the field and
                one on the button drawn over `term`, each written at once
                with the key `a`, the shell busy --busy ms first. With
                --under the presses land on the field and on `term` beside
                the buttons instead.
  popup-key     a press on `term` and the key `a`; the shell keeps `term`
                on a press; then a press on the shell's popup button marked
                to take the keys and the key `a`,
                written at once, the shell busy --busy ms first. With --plain
                the unmarked popup button instead. With --wait a second
                between that press and the key.
  stale-request a press on `term`, then one in the page, so the page has the
                focus; then a press on the shell's taskbar entry for `term`,
                whose click asks for `term`, and a press in the page, written
                at once, the shell busy --busy ms first; a second later the
                key `a`. With --alone no press in the page after the entry.
  inhibited-chord
                a press on `term` and the key `a`; then `Alt+a` and `Ctrl+a`,
                the shell's two grabbed chords.
"""

import argparse
import sys
import time

from guard_webview_devtools import command, connect, receive, send, shell_target

ON_TERM = (200, 100)
IN_THE_PAGE = (750, 200)
# Under the page, right of the shell's buttons: the shell's own background.
ON_THE_SHELL = (700, 600)
ON_THE_BUTTON = (50, 620)
ON_THE_TOOLBAR_BUTTON = (200, 620)
ON_THE_FIELD = (350, 620)
# On the buttons the shell draws over `term` and over the field's left end.
OVER_TERM = (300, 145)
OVER_THE_FIELD = (320, 620)
# The popup buttons: one marked `domicile-focus="takes"`, one plain.
ON_THE_MARKED_OPENER = (500, 620)
ON_THE_PLAIN_OPENER = (610, 620)
# The shell's taskbar entry for `term`.
ON_THE_TASKBAR_ENTRY = (50, 720)
# Long enough for the shell's renderer and the browser to settle a focus
# change on a loaded `crux`; the guards read the state after it.
SETTLE_SECONDS = 1.0


def mouse(kind, point):
    held = 1 if kind == "mousePressed" else 0
    return (
        "Input.dispatchMouseEvent",
        {
            "type": kind,
            "x": point[0],
            "y": point[1],
            "button": "left",
            "buttons": held,
            "clickCount": 1,
        },
    )


def press(point):
    return [mouse("mousePressed", point), mouse("mouseReleased", point)]


# DevTools' modifier bits.
ALT = 1
CTRL = 2


def key_a(modifiers=0):
    def one(kind):
        return (
            "Input.dispatchKeyEvent",
            {
                "type": kind,
                "code": "KeyA",
                "key": "a",
                "modifiers": modifiers,
                "windowsVirtualKeyCode": 65,
                # evdev 30 + 8: see guard-webview-keyboard-key.py.
                "nativeVirtualKeyCode": 38,
            },
        )

    return [one("rawKeyDown"), one("keyUp")]


class Driver:
    def __init__(self, connection):
        self.connection = connection
        self.next_id = 1
        # What the driver waits on, for a timeout to name.
        self.waiting_on = ""

    def run(self, events):
        """Send each event and wait for its answer before the next."""
        for method, params in events:
            self.waiting_on = method
            self.check(command(self.connection, self.take_id(), method, params))

    def run_at_once(self, events):
        """Write every event, then read every answer."""
        waiting = set()
        self.waiting_on = ", ".join(method for method, _ in events)
        for method, params in events:
            identifier = self.take_id()
            send(
                self.connection,
                {"id": identifier, "method": method, "params": params},
            )
            waiting.add(identifier)
        while waiting:
            answer = receive(self.connection)
            if answer.get("id") in waiting:
                waiting.discard(answer["id"])
                self.check(answer)

    def evaluate(self, expression):
        self.waiting_on = "Runtime.evaluate(%s)" % expression
        answer = command(
            self.connection,
            self.take_id(),
            "Runtime.evaluate",
            {"expression": expression, "returnByValue": True},
        )
        self.check(answer)
        return answer["result"]["result"].get("value")

    def settled(self, step):
        time.sleep(SETTLE_SECONDS)
        active = self.evaluate(
            "`${document.hasFocus()} ${document.activeElement?.localName}`"
        )
        print("DRIVE %s %s" % (step, active), flush=True)

    def take_id(self):
        identifier = self.next_id
        self.next_id += 1
        return identifier

    @staticmethod
    def check(answer):
        if "error" in answer:
            raise SystemExit("the engine refused a command: %s" % answer["error"])


def app_then_key(driver, at_once):
    # The first press a new window gets leaves the focus in the shell's
    # document even inside the page (measured), so `term` takes it first.
    driver.run(press(ON_TERM))
    driver.settled("term-pressed")
    driver.run(press(IN_THE_PAGE))
    driver.settled("page-pressed")
    if at_once:
        driver.run_at_once(press(ON_TERM) + key_a())
    else:
        driver.run(press(ON_TERM))
        time.sleep(SETTLE_SECONDS)
        driver.run(key_a())
    driver.settled("typed")


def page_then_key(driver, at_once, busy_ms):
    driver.run(press(ON_TERM))
    driver.settled("term-pressed")
    if at_once:
        # The shell's renderer is busy from its next task, so its answer to
        # where the press in the rounded page landed comes `busy_ms` late, and
        # the key reaches the browser first.
        driver.evaluate("busyFor(%d)" % busy_ms)
        driver.run_at_once(press(IN_THE_PAGE) + key_a())
    else:
        driver.run(press(IN_THE_PAGE))
        time.sleep(SETTLE_SECONDS)
        driver.run(key_a())
    driver.settled("typed")


def stale_app(driver, guest):
    driver.run(press(ON_TERM))
    driver.settled("term-pressed")
    driver.run(key_a())
    driver.settled("typed-on-term")
    if guest:
        driver.run(press(IN_THE_PAGE))
        driver.settled("page-pressed")
    driver.evaluate("closeBrowserWindow()")
    driver.settled("closed")
    driver.run(key_a())
    driver.settled("typed")


def app_gone(driver, keep):
    driver.run(press(ON_TERM))
    driver.settled("term-pressed")
    driver.run(key_a())
    driver.settled("typed-on-term")
    if not keep:
        driver.evaluate("removeTerm()")
        driver.settled("removed")
    driver.run(key_a())
    driver.settled("typed")


def release_then_key(driver, busy_ms, keep):
    driver.run(press(ON_TERM))
    driver.settled("term-pressed")
    driver.run(key_a())
    driver.settled("typed-on-term")
    if keep:
        driver.evaluate("keepTerm()")
        driver.settled("keeping")
    driver.evaluate("busyFor(%d)" % busy_ms)
    # The field takes the focus; the background would leave it with `term`.
    driver.run_at_once(press(ON_THE_FIELD) + key_a())
    driver.settled("typed")


def touch(kind, point=None):
    return (
        "Input.dispatchTouchEvent",
        {
            "type": kind,
            "touchPoints": [] if point is None else [{"x": point[0], "y": point[1]}],
        },
    )


def touch_on_shell(driver, tap):
    driver.run(press(ON_TERM))
    driver.settled("term-pressed")
    driver.run(press(IN_THE_PAGE))
    driver.settled("page-pressed")
    start = ON_THE_SHELL
    if tap:
        driver.run([touch("touchStart", ON_THE_FIELD), touch("touchEnd")])
    else:
        # Far past the slop a tap allows, in steps, as a finger moves.
        steps = [(start[0], start[1] - 20 * step) for step in range(1, 11)]
        driver.run(
            [touch("touchStart", start)]
            + [touch("touchMove", point) for point in steps]
            + [touch("touchEnd")]
        )
    driver.settled("touched")


def chrome_presses(driver, field):
    driver.run(press(ON_TERM))
    driver.settled("term-pressed")
    driver.run(press(IN_THE_PAGE))
    driver.settled("page-pressed")
    if field:
        driver.run(press(ON_THE_FIELD))
        driver.settled("field-pressed")
        return
    driver.run(press(ON_THE_BUTTON))
    driver.settled("button-pressed")
    driver.run(press(IN_THE_PAGE))
    driver.settled("page-pressed-again")
    driver.run(press(ON_THE_TOOLBAR_BUTTON))
    driver.settled("toolbar-button-pressed")


def field_keeps(driver, busy_ms, to_term):
    driver.run(press(ON_THE_FIELD))
    driver.settled("field-pressed")
    points = (
        [ON_TERM] if to_term else [ON_THE_SHELL, ON_THE_BUTTON, ON_THE_TOOLBAR_BUTTON]
    )
    for point in points:
        driver.evaluate("busyFor(%d)" % busy_ms)
        driver.run_at_once(press(point) + key_a())
    driver.settled("typed")


def locked_page(driver, lock):
    driver.run(press(ON_TERM))
    driver.settled("term-pressed")
    driver.run(press(IN_THE_PAGE))
    driver.settled("page-pressed")
    if lock:
        driver.evaluate("lockDesk()")
        driver.settled("locked")
    driver.run(key_a())
    driver.run_at_once(press(IN_THE_PAGE) + key_a())
    driver.settled("typed")


def overlay_keeps(driver, busy_ms, under):
    driver.run(press(ON_TERM))
    driver.settled("term-pressed")
    driver.run(press(IN_THE_PAGE))
    driver.settled("page-pressed")
    points = [ON_THE_FIELD, ON_TERM] if under else [OVER_THE_FIELD, OVER_TERM]
    for point in points:
        driver.evaluate("busyFor(%d)" % busy_ms)
        driver.run_at_once(press(point) + key_a())
    driver.settled("typed")


def popup_key(driver, busy_ms, plain, wait):
    driver.run(press(ON_TERM))
    driver.settled("term-pressed")
    driver.run(key_a())
    driver.settled("typed-on-term")
    # The shell refuses to let `term` go on a press, so only the button's mark
    # can take the keys with the press itself.
    driver.evaluate("keepTerm()")
    driver.settled("keeping")
    opener = ON_THE_PLAIN_OPENER if plain else ON_THE_MARKED_OPENER
    if wait:
        driver.run(press(opener))
        time.sleep(SETTLE_SECONDS)
        driver.run(key_a())
    else:
        driver.evaluate("busyFor(%d)" % busy_ms)
        driver.run_at_once(press(opener) + key_a())
    driver.settled("typed")


def stale_request(driver, busy_ms, alone):
    driver.run(press(ON_TERM))
    driver.settled("term-pressed")
    driver.run(press(IN_THE_PAGE))
    driver.settled("page-pressed")
    driver.evaluate("busyFor(%d)" % busy_ms)
    events = press(ON_THE_TASKBAR_ENTRY)
    if not alone:
        events += press(IN_THE_PAGE)
    driver.run_at_once(events)
    driver.settled("pressed")
    driver.run(key_a())
    driver.settled("typed")


def inhibited_chord(driver):
    driver.run(press(ON_TERM))
    driver.settled("term-pressed")
    driver.run(key_a())
    driver.settled("typed-on-term")
    driver.run(key_a(ALT))
    driver.run(key_a(CTRL))
    driver.settled("typed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument(
        "--case",
        choices=[
            "app-then-key",
            "page-then-key",
            "stale-app",
            "app-gone",
            "release-then-key",
            "touch-scroll",
            "chrome-button",
            "field-keeps",
            "locked-page",
            "overlay-keeps",
            "popup-key",
            "stale-request",
            "inhibited-chord",
        ],
        required=True,
    )
    parser.add_argument(
        "--at-once", action="store_true", help="app-then-key and page-then-key"
    )
    parser.add_argument(
        "--busy",
        type=int,
        default=300,
        help="the cases that make the shell busy: ms it is busy",
    )
    parser.add_argument("--under", action="store_true", help="overlay-keeps only")
    parser.add_argument("--guest", action="store_true", help="stale-app only")
    parser.add_argument(
        "--keep", action="store_true", help="app-gone and release-then-key only"
    )
    parser.add_argument("--tap", action="store_true", help="touch-scroll only")
    parser.add_argument("--field", action="store_true", help="chrome-button only")
    parser.add_argument("--term", action="store_true", help="field-keeps only")
    parser.add_argument("--open", action="store_true", help="locked-page only")
    parser.add_argument("--plain", action="store_true", help="popup-key only")
    parser.add_argument("--wait", action="store_true", help="popup-key only")
    parser.add_argument("--alone", action="store_true", help="stale-request only")
    arguments = parser.parse_args()

    driver = Driver(connect(shell_target(arguments.port)))
    try:
        play(driver, arguments)
    except TimeoutError:
        sys.exit(
            "the engine did not answer %s in time: a key it holds for good,"
            " or a renderer that hangs" % driver.waiting_on
        )
    driver.connection.close()


def play(driver, arguments):
    if arguments.case == "app-then-key":
        app_then_key(driver, arguments.at_once)
    elif arguments.case == "page-then-key":
        page_then_key(driver, arguments.at_once, arguments.busy)
    elif arguments.case == "stale-app":
        stale_app(driver, arguments.guest)
    elif arguments.case == "app-gone":
        app_gone(driver, arguments.keep)
    elif arguments.case == "release-then-key":
        release_then_key(driver, arguments.busy, arguments.keep)
    elif arguments.case == "touch-scroll":
        touch_on_shell(driver, arguments.tap)
    elif arguments.case == "field-keeps":
        field_keeps(driver, arguments.busy, arguments.term)
    elif arguments.case == "locked-page":
        locked_page(driver, not arguments.open)
    elif arguments.case == "overlay-keeps":
        overlay_keeps(driver, arguments.busy, arguments.under)
    elif arguments.case == "popup-key":
        popup_key(driver, arguments.busy, arguments.plain, arguments.wait)
    elif arguments.case == "stale-request":
        stale_request(driver, arguments.busy, arguments.alone)
    elif arguments.case == "inhibited-chord":
        inhibited_chord(driver)
    else:
        chrome_presses(driver, arguments.field)


if __name__ == "__main__":
    try:
        main()
    except OSError as failure:
        sys.exit("could not reach the engine's debugging port: %s" % failure)

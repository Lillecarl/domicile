# A mouse and a keyboard the test drives through `/run/input`, one command
# a line: `move DX DY`, `click`, or `meta drag left|right DX DY`, which
# presses Meta and the button in the same instant, drags, and lets go.
import os
import time

from evdev import UInput, ecodes as e

mouse = UInput(
    {
        e.EV_REL: [e.REL_X, e.REL_Y],
        e.EV_KEY: [e.BTN_LEFT, e.BTN_RIGHT],
    },
    name="test mouse",
)
keyboard = UInput({e.EV_KEY: [e.KEY_LEFTMETA]}, name="test keyboard")
BUTTONS = {"left": e.BTN_LEFT, "right": e.BTN_RIGHT}


def move(dx, dy):
    mouse.write(e.EV_REL, e.REL_X, dx)
    mouse.write(e.EV_REL, e.REL_Y, dy)
    mouse.syn()


def button(code, down):
    mouse.write(e.EV_KEY, code, 1 if down else 0)
    mouse.syn()


def meta(down):
    keyboard.write(e.EV_KEY, e.KEY_LEFTMETA, 1 if down else 0)
    keyboard.syn()


def meta_drag(code, dx, dy):
    """Meta and the button at once, then the drag in ten steps."""
    meta(True)
    button(code, True)
    for _ in range(10):
        time.sleep(0.016)
        move(dx // 10, dy // 10)
    time.sleep(0.1)
    button(code, False)
    meta(False)


os.mkfifo("/run/input")
# A writer of its own, never written to, so the reader never sees end
# of file between the test's writers. See two-monitors-on-a-tty.input.py.
os.open("/run/input", os.O_RDWR | os.O_NONBLOCK)
with open("/run/input") as commands:
    for command in commands:
        match command.split():
            case ["move", dx, dy]:
                move(int(dx), int(dy))
            case ["click"]:
                button(e.BTN_LEFT, True)
                time.sleep(0.05)
                button(e.BTN_LEFT, False)
            case ["meta", "drag", which, dx, dy]:
                meta_drag(BUTTONS[which], int(dx), int(dy))

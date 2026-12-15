# A mouse and a keyboard the test drives through `/run/input`, one command
# a line: `move DX DY`, `click`, or `meta drag left|right DX DY HELD`, which
# nudges the pointer, presses Meta, then the button HELD seconds later, drags,
# and lets go.
import os
import time

from evdev import UInput, ecodes as e

# A middle button, as real mice have: libinput emulates one on a mouse with
# only left and right, and can't be told not to, so it holds each press back
# 50 ms for the other button while the motion goes ahead. A drag then starts
# late and short, and on a loaded host too short to see.
mouse = UInput(
    {
        e.EV_REL: [e.REL_X, e.REL_Y],
        e.EV_KEY: [e.BTN_LEFT, e.BTN_MIDDLE, e.BTN_RIGHT],
    },
    name="test mouse",
    vendor=0x1234,
    product=0x0001,
)
# A whole keyboard's first keys, as udev and the engine count a keyboard, so
# libinput reads it with the mouse, as it reads a real one.
keyboard = UInput(
    {e.EV_KEY: [*range(e.KEY_ESC, e.KEY_D + 1), e.KEY_LEFTMETA]},
    name="test keyboard",
    # Its own product, as a real keyboard has: a keyboard and a mouse that
    # share one are taken for a single device posing as both.
    vendor=0x1234,
    product=0x0002,
)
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


def meta_drag(code, dx, dy, held):
    """
    A nudge onto the window, Meta, the button `held` seconds later, then the
    drag in ten steps.
    """
    move(1, 0)
    move(-1, 0)
    meta(True)
    time.sleep(held)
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
            case ["meta", "drag", which, dx, dy, held]:
                meta_drag(BUTTONS[which], int(dx), int(dy), float(held))

# A mouse to put the pointer over the window, a keyboard, and a multitouch
# pad libinput takes for a touchpad. The test writes a command per line to
# `/run/input`: `move DX DY`, `key a`, `key shift`, `swipe`, `pinch`,
# `meta pinch`, `meta scroll` or `meta slow scroll`.
import os
import time

from evdev import AbsInfo, UInput, ecodes as e

# 100 x 65 mm at 40 units a millimeter.
WIDTH, HEIGHT, RESOLUTION = 4000, 2600, 40
mouse = UInput(
    {
        e.EV_REL: [e.REL_X, e.REL_Y],
        e.EV_KEY: [e.BTN_LEFT, e.BTN_RIGHT],
    },
    name="test mouse",
)
# A whole keyboard's first keys, as udev and the engine count a keyboard, so
# libinput reads it with the touchpad, as it reads a real one, and hands out
# Meta before the scroll that follows it. The engine reads a keyboard with
# fewer keys apart, in no order with the touchpad.
keyboard = UInput(
    {
        e.EV_KEY: [
            *range(e.KEY_ESC, e.KEY_D + 1), e.KEY_LEFTSHIFT, e.KEY_LEFTMETA,
        ],
    },
    name="test keyboard",
    # Its own product, as a real keyboard has: a keyboard and a mouse that
    # share one are taken for a single device posing as both.
    vendor=0x1234,
    product=0x0002,
)
KEYS = {"a": e.KEY_A, "shift": e.KEY_LEFTSHIFT}
pad = UInput(
    {
        e.EV_KEY: [
            e.BTN_LEFT, e.BTN_TOUCH, e.BTN_TOOL_FINGER,
            e.BTN_TOOL_DOUBLETAP, e.BTN_TOOL_TRIPLETAP,
            e.BTN_TOOL_QUADTAP,
        ],
        e.EV_ABS: [
            (e.ABS_X, AbsInfo(0, 0, WIDTH, 0, 0, RESOLUTION)),
            (e.ABS_Y, AbsInfo(0, 0, HEIGHT, 0, 0, RESOLUTION)),
            (e.ABS_MT_SLOT, AbsInfo(0, 0, 4, 0, 0, 0)),
            (e.ABS_MT_TRACKING_ID, AbsInfo(0, 0, 65535, 0, 0, 0)),
            (e.ABS_MT_POSITION_X, AbsInfo(0, 0, WIDTH, 0, 0, RESOLUTION)),
            (e.ABS_MT_POSITION_Y, AbsInfo(0, 0, HEIGHT, 0, 0, RESOLUTION)),
        ],
    },
    name="test touchpad",
    input_props=[e.INPUT_PROP_POINTER, e.INPUT_PROP_BUTTONPAD],
)
tracking = 0
# When each frame of the current gesture went out, for the
# gesture's line in `/tmp/input.log`.
sent = []


def frame(fingers):
    """Each finger's `(x, y)`, one slot each, then a report."""
    for slot, (x, y) in enumerate(fingers):
        pad.write(e.EV_ABS, e.ABS_MT_SLOT, slot)
        pad.write(e.EV_ABS, e.ABS_MT_POSITION_X, x)
        pad.write(e.EV_ABS, e.ABS_MT_POSITION_Y, y)
    pad.write(e.EV_ABS, e.ABS_X, fingers[0][0])
    pad.write(e.EV_ABS, e.ABS_Y, fingers[0][1])
    pad.syn()
    sent.append(time.monotonic())
    time.sleep(0.012)


def log_gesture(name):
    """How long the gesture's frames took to go out, and the
    longest wait between two of them: a stalled VM shows as one
    gap far over the 12 ms between frames."""
    gaps = [b - a for a, b in zip(sent, sent[1:])]
    longest = max(range(len(gaps)), key=gaps.__getitem__)
    with open("/tmp/input.log", "a") as log:
        log.write(
            f"{name}: {len(sent)} frames over"
            f" {(sent[-1] - sent[0]) * 1000:.0f} ms, longest gap"
            f" {gaps[longest] * 1000:.0f} ms after frame {longest}\n")
    sent.clear()


def two_fingers(path):
    """Two fingers down, through `path`'s frames, then up."""
    global tracking
    for slot in range(2):
        tracking += 1
        pad.write(e.EV_ABS, e.ABS_MT_SLOT, slot)
        pad.write(e.EV_ABS, e.ABS_MT_TRACKING_ID, tracking)
    pad.write(e.EV_KEY, e.BTN_TOUCH, 1)
    pad.write(e.EV_KEY, e.BTN_TOOL_DOUBLETAP, 1)
    frame(path[0])
    for fingers in path[1:]:
        frame(fingers)
    for slot in range(2):
        pad.write(e.EV_ABS, e.ABS_MT_SLOT, slot)
        pad.write(e.EV_ABS, e.ABS_MT_TRACKING_ID, -1)
    pad.write(e.EV_KEY, e.BTN_TOUCH, 0)
    pad.write(e.EV_KEY, e.BTN_TOOL_DOUBLETAP, 0)
    pad.syn()
    time.sleep(0.2)


def swipe():
    """Side by side, 15 mm apart, 40 mm to the right."""
    two_fingers([
        [(1000 + 40 * step, 1300), (1600 + 40 * step, 1300)]
        for step in range(40)
    ])


def pinch():
    """25 mm apart across and 10 mm down, spreading to 85 mm
    across.

    libinput takes two fingers less than 7 mm apart down the pad
    and 40 mm across for a scroll when 150 ms of event time pass
    before both move, and stops correcting it to a pinch at 300
    ms. Side by side, a pinch whose frames the VM stalled after
    the touch became a scroll whose fingers cancel out, so the
    window got nothing. 10 mm apart down the pad, only the
    fingers' directions decide, however late they move."""
    two_fingers([
        [(1500 - 30 * step, 1100), (2500 + 30 * step, 1500)]
        for step in range(40)
    ])


def scroll():
    """Side by side, 15 mm apart, 30 mm down."""
    two_fingers([
        [(1700, 800 + 30 * step), (2300, 800 + 30 * step)]
        for step in range(40)
    ])


def slow_scroll():
    """Side by side, 15 mm apart, 12 mm up, 0.15 mm a frame: each frame
    alone magnifies the desk by less than the 1.05x under which Chromium
    animates back to 1x at a pinch's end."""
    two_fingers([
        [(1700, 1800 - 6 * step), (2300, 1800 - 6 * step)]
        for step in range(80)
    ])


def with_meta(gesture):
    """`gesture` with the left Meta key held."""
    keyboard.write(e.EV_KEY, e.KEY_LEFTMETA, 1)
    keyboard.syn()
    time.sleep(0.05)
    gesture()
    keyboard.write(e.EV_KEY, e.KEY_LEFTMETA, 0)
    keyboard.syn()


os.mkfifo("/run/input")
# A writer of its own, never written to, so the reader never
# sees end of file between the test's writers: alone, it closed
# and reopened after each, and a writer that opened in that gap
# got EPIPE. The reader stays read-only text, which hands each
# line over as it arrives.
os.open("/run/input", os.O_RDWR | os.O_NONBLOCK)
while True:
    with open("/run/input") as commands:
        for command in commands:
            match command.split():
                case ["move", dx, dy]:
                    mouse.write(e.EV_REL, e.REL_X, int(dx))
                    mouse.write(e.EV_REL, e.REL_Y, int(dy))
                    mouse.syn()
                case ["key", name]:
                    keyboard.write(e.EV_KEY, KEYS[name], 1)
                    keyboard.syn()
                    time.sleep(0.05)
                    keyboard.write(e.EV_KEY, KEYS[name], 0)
                    keyboard.syn()
                case ["swipe"]:
                    swipe()
                    log_gesture("swipe")
                case ["pinch"]:
                    pinch()
                    log_gesture("pinch")
                case ["meta", "pinch"]:
                    with_meta(pinch)
                    log_gesture("meta pinch")
                case ["meta", "scroll"]:
                    with_meta(scroll)
                    log_gesture("meta scroll")
                case ["meta", "slow", "scroll"]:
                    with_meta(slow_scroll)
                    log_gesture("meta slow scroll")

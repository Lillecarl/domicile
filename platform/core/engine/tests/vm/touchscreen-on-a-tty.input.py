# A multitouch screen the engine takes for a touchscreen. The test writes
# `tap X Y` or `drag X Y DX DY [STEPS]`, in the display's pixels, a command
# per line to `/run/input`. Each drag's timing goes to `/tmp/input.log`.
import os
import struct
import time

from evdev import AbsInfo, UInput, ecodes as e

# The display, 1280 by 800, in 4096 units a side.
WIDTH, HEIGHT, RANGE = 1280, 800, 4095
# As wide as a fingertip, in pixels. A point is never moved to the nearest
# thing to press in the finger's area, as a real touch is.
FINGER = 50
screen = UInput(
    {
        e.EV_KEY: [e.BTN_TOUCH],
        e.EV_ABS: [
            (e.ABS_X, AbsInfo(0, 0, RANGE, 0, 0, 0)),
            (e.ABS_Y, AbsInfo(0, 0, RANGE, 0, 0, 0)),
            (e.ABS_MT_SLOT, AbsInfo(0, 0, 9, 0, 0, 0)),
            (e.ABS_MT_TRACKING_ID, AbsInfo(0, 0, 65535, 0, 0, 0)),
            (e.ABS_MT_TOUCH_MAJOR, AbsInfo(0, 0, RANGE, 0, 0, 0)),
            (e.ABS_MT_POSITION_X, AbsInfo(0, 0, RANGE, 0, 0, 0)),
            (e.ABS_MT_POSITION_Y, AbsInfo(0, 0, RANGE, 0, 0, 0)),
        ],
    },
    name="test touchscreen",
    input_props=[e.INPUT_PROP_DIRECT],
)
tracking = 0
# When each write of the current drag went out.
sent = []


def drag(x, y, dx, dy, steps):
    """One finger down at `x`, `y`, through `dx`, `dy` in `steps`,
    then up.

    The finger lands and takes its first step in one write. The
    engine gives a finger at an edge 250 ms to come 6% of the
    display in before it is the page's, and the VM can stall for
    longer, as in `touchpad-gestures-on-a-tty.input.py`. Across a
    stall between two writes the finger sits still at the edge,
    so a swipe in from the edge takes its first step past 6%:
    then it is the shell's however late the rest of it comes."""
    global tracking
    tracking += 1
    path = [
        frame(x + dx * step / steps, y + dy * step / steps)
        for step in range(1, steps + 1)
    ]
    send([
        (e.EV_ABS, e.ABS_MT_SLOT, 0),
        (e.EV_ABS, e.ABS_MT_TRACKING_ID, tracking),
        (e.EV_ABS, e.ABS_MT_TOUCH_MAJOR, round(FINGER * RANGE / WIDTH)),
        (e.EV_KEY, e.BTN_TOUCH, 1),
        *frame(x, y),
    ], *path[:1])
    for events in path[1:]:
        send(events)
    send([
        (e.EV_ABS, e.ABS_MT_TRACKING_ID, -1),
        (e.EV_KEY, e.BTN_TOUCH, 0),
        (e.EV_SYN, e.SYN_REPORT, 0),
    ])
    log(f"drag {x} {y} {dx} {dy} {steps}")
    time.sleep(0.2)


def frame(x, y):
    """The finger at the display's pixel `x`, `y`, as one frame's
    events."""
    x, y = at(x, y)
    return [
        (e.EV_ABS, e.ABS_MT_POSITION_X, x),
        (e.EV_ABS, e.ABS_MT_POSITION_Y, y),
        (e.EV_ABS, e.ABS_X, x),
        (e.EV_ABS, e.ABS_Y, y),
        (e.EV_SYN, e.SYN_REPORT, 0),
    ]


def at(x, y):
    """The display's pixel `x`, `y` in the screen's units."""
    return round(x * RANGE / WIDTH), round(y * RANGE / HEIGHT)


def send(*frames):
    """`frames` in one write, so the test's own sleeps and
    scheduling never come between them."""
    os.write(screen.fd, b"".join(
        struct.pack("llHHi", 0, 0, *event)
        for events in frames for event in events))
    sent.append(time.monotonic())
    time.sleep(0.012)


def log(name):
    """How long a drag's writes took, and the longest wait between
    two: a stalled VM shows as one gap far over 12 ms."""
    longest = max(b - a for a, b in zip(sent, sent[1:]))
    with open("/tmp/input.log", "a") as out:
        out.write(
            f"{name}: {len(sent)} writes over"
            f" {(sent[-1] - sent[0]) * 1000:.0f} ms, longest gap"
            f" {longest * 1000:.0f} ms\n")
    sent.clear()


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
                case ["tap", x, y]:
                    drag(int(x), int(y), 0, 0, 0)
                case ["drag", x, y, dx, dy]:
                    drag(int(x), int(y), int(dx), int(dy), 20)
                case ["drag", x, y, dx, dy, steps]:
                    drag(int(x), int(y), int(dx), int(dy), int(steps))

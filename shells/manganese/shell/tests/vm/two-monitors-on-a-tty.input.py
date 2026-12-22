# A relative mouse the test moves through `/run/pointer`, one `dx dy` per
# line, `click` for its left button, or `meta pinch` for a two-finger spread
# on a multitouch pad with Meta held. QEMU's PS/2 mouse reached the kernel
# with no events.
import os
import time

from evdev import AbsInfo, UInput, ecodes

# 100 x 65 mm at 40 units a millimeter.
WIDTH, HEIGHT, RESOLUTION = 4000, 2600, 40


def span(size):
    """An axis from 0 to `size` at the pad's resolution."""
    return AbsInfo(0, 0, size, 0, 0, RESOLUTION)


pointer = UInput(
    {
        ecodes.EV_REL: [ecodes.REL_X, ecodes.REL_Y],
        ecodes.EV_KEY: [ecodes.BTN_LEFT, ecodes.BTN_RIGHT],
    },
    name="test pointer",
)
# A whole keyboard's first keys, as udev and the engine count a keyboard, so
# libinput reads it with the pad, as it reads a real one, and hands out Meta
# before the pinch that follows it.
keyboard = UInput(
    {
        ecodes.EV_KEY: [
            *range(ecodes.KEY_ESC, ecodes.KEY_D + 1), ecodes.KEY_LEFTMETA,
        ],
    },
    name="test keyboard",
    # Its own product, as a real keyboard has: a keyboard and a mouse that
    # share one are taken for a single device posing as both.
    vendor=0x1234,
    product=0x0002,
)
pad = UInput(
    {
        ecodes.EV_KEY: [
            ecodes.BTN_LEFT, ecodes.BTN_TOUCH,
            ecodes.BTN_TOOL_FINGER, ecodes.BTN_TOOL_DOUBLETAP,
        ],
        ecodes.EV_ABS: [
            (ecodes.ABS_X, span(WIDTH)),
            (ecodes.ABS_Y, span(HEIGHT)),
            (ecodes.ABS_MT_SLOT, AbsInfo(0, 0, 4, 0, 0, 0)),
            (ecodes.ABS_MT_TRACKING_ID, AbsInfo(0, 0, 65535, 0, 0, 0)),
            (ecodes.ABS_MT_POSITION_X, span(WIDTH)),
            (ecodes.ABS_MT_POSITION_Y, span(HEIGHT)),
        ],
    },
    name="test touchpad",
    input_props=[
        ecodes.INPUT_PROP_POINTER, ecodes.INPUT_PROP_BUTTONPAD,
    ],
)


def frame(fingers):
    """Each finger's `(x, y)`, one slot each, then a report."""
    for slot, (x, y) in enumerate(fingers):
        pad.write(ecodes.EV_ABS, ecodes.ABS_MT_SLOT, slot)
        pad.write(ecodes.EV_ABS, ecodes.ABS_MT_POSITION_X, x)
        pad.write(ecodes.EV_ABS, ecodes.ABS_MT_POSITION_Y, y)
    pad.write(ecodes.EV_ABS, ecodes.ABS_X, fingers[0][0])
    pad.write(ecodes.EV_ABS, ecodes.ABS_Y, fingers[0][1])
    pad.syn()
    time.sleep(0.012)


def meta_pinch():
    """Meta held, two fingers 25 mm apart spread to 85 mm.

    One finger 10 mm above the other, as a thumb and finger pinch. libinput
    calls two fingers within 7 mm of a row a scroll once 150 ms pass
    unclassified, and stops taking that back after 300 ms, so a pinch on one
    row was a scroll whenever this script stalled at its start."""
    keyboard.write(ecodes.EV_KEY, ecodes.KEY_LEFTMETA, 1)
    keyboard.syn()
    time.sleep(0.05)
    for slot in range(2):
        pad.write(ecodes.EV_ABS, ecodes.ABS_MT_SLOT, slot)
        pad.write(ecodes.EV_ABS, ecodes.ABS_MT_TRACKING_ID, slot + 1)
    pad.write(ecodes.EV_KEY, ecodes.BTN_TOUCH, 1)
    pad.write(ecodes.EV_KEY, ecodes.BTN_TOOL_DOUBLETAP, 1)
    for step in range(40):
        frame([(1500 - 30 * step, 1100), (2500 + 30 * step, 1500)])
    for slot in range(2):
        pad.write(ecodes.EV_ABS, ecodes.ABS_MT_SLOT, slot)
        pad.write(ecodes.EV_ABS, ecodes.ABS_MT_TRACKING_ID, -1)
    pad.write(ecodes.EV_KEY, ecodes.BTN_TOUCH, 0)
    pad.write(ecodes.EV_KEY, ecodes.BTN_TOOL_DOUBLETAP, 0)
    pad.syn()
    keyboard.write(ecodes.EV_KEY, ecodes.KEY_LEFTMETA, 0)
    keyboard.syn()


os.mkfifo("/run/pointer")
# A writer of its own, never written to, so the reader never
# sees end of file and closes between the test's writers: a
# writer that opens as the reader closes gets EPIPE. The reader
# stays read-only text, which hands each line over as it
# arrives.
os.open("/run/pointer", os.O_RDWR | os.O_NONBLOCK)
with open("/run/pointer") as moves:
    for move in moves:
        if move.split() == ["meta", "pinch"]:
            meta_pinch()
            continue
        if move.split() == ["click"]:
            for pressed in [1, 0]:
                pointer.write(ecodes.EV_KEY, ecodes.BTN_LEFT, pressed)
                pointer.syn()
            continue
        dx, dy = (int(each) for each in move.split())
        pointer.write(ecodes.EV_REL, ecodes.REL_X, dx)
        pointer.write(ecodes.EV_REL, ecodes.REL_Y, dy)
        pointer.syn()

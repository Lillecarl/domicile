# A keyboard the test types on through `/run/input`: each line names keys to
# tap in turn, such as `A B ENTER`.
import os

from evdev import UInput, ecodes as e

# A whole keyboard's keys, as udev and the engine count a keyboard.
keyboard = UInput(
    {e.EV_KEY: list(range(e.KEY_ESC, e.KEY_KPDOT + 1))},
    name="test keyboard",
    vendor=0x1234,
    product=0x0002,
)


def tap(code):
    for value in (1, 0):
        keyboard.write(e.EV_KEY, code, value)
        keyboard.syn()


os.mkfifo("/run/input")
# A writer of its own, never written to, so the reader never sees end of file
# between the test's writers. See two-monitors-on-a-tty.input.py.
os.open("/run/input", os.O_RDWR | os.O_NONBLOCK)
with open("/run/input") as lines:
    for line in lines:
        for name in line.split():
            tap(getattr(e, f"KEY_{name}"))

import datetime as dt
import os
import re
import tempfile
import time
from PIL import Image, ImageChops

BLUE = (0x33, 0x66, 0xCC)
ORANGE = (0xCC, 0x66, 0x33)
# Manganese's `TOP_BAR`, and the gradient it paints below itself.
BAR = 40
WAIT = dt.timedelta(seconds=300)

def screen(head, name):
    """What head `head` shows, also kept as `name`.png."""
    with tempfile.TemporaryDirectory() as directory:
        dump = os.path.join(directory, "screen.ppm")
        machine.send_monitor_command(f"screendump {dump} video0 {head}")
        image = Image.open(dump).convert("RGB")
    image.save(os.path.join(machine.out_dir, f"{name}.png"))
    return image

def shares(image):
    """Each color in `image` and its share of the pixels."""
    pixels = image.width * image.height
    colors = image.getcolors(maxcolors=pixels)
    assert colors is not None
    return {color: count / pixels for count, color in colors}

def shows_a_photo(head):
    """A photograph below the bar: many colors, none of them most."""
    image = screen(head, f"wallpaper-{head}")
    below = shares(image.crop((0, BAR, image.width, image.height)))
    return len(below) > 1000 and max(below.values()) < 0.3

def the_clock_ticks_in_a_bar(head):
    """The clock's seconds are the only change, and at the top."""
    before = screen(head, f"bar-{head}")
    time.sleep(1.5)
    changed = ImageChops.difference(before, screen(head, f"bar-{head}")).getbbox()
    return changed is not None and changed[3] <= BAR

def share_of(head, color, name):
    return shares(screen(head, name)).get(color, 0)

def move_the_pointer(dx):
    """Far enough to cross a whole monitor."""
    machine.succeed(f"for _ in $(seq 30); do echo '{dx} 0' >/run/pointer; done")

def in_the_desk(command):
    """`command`, as alice, in the environment the desk's apps get."""
    return (
        "su alice -c 'env $(tr \"\\0\" \"\\n\" "
        "</proc/$(pgrep -u alice -o -f bin/domicile-compositor)/environ "
        "| grep -E \"^(DOMICILE_|XDG_|DBUS_|PATH=|WAYLAND_)\") "
        f"{command}'"
    )

MODESET = "grep -c 'the DRM thread confirmed the modeset' /tmp/domicile.log"

def turn_the_monitors(command):
    """Runs `command`, and returns as soon as the modeset it causes is done."""
    done = int(machine.succeed(MODESET))
    machine.succeed(command)
    machine.succeed(
        f"timeout 60 sh -c \"until [ \\$({MODESET}) -gt {done} ]; do sleep 0.02; done\"")

def sleep_the_monitors(name):
    turn_the_monitors(in_the_desk("domicile sleep-displays"))
    retry(lambda _: share_of(1, BLUE, name) == 0, timeout=dt.timedelta(seconds=30))

def the_blue_terminal_hears(act, expected):
    """`act` reaches the blue terminal as `expected`, a regex."""
    heard = len(machine.succeed("cat /tmp/heard-3366cc"))
    act()
    try:
        retry(lambda _: re.fullmatch(
            expected, machine.succeed("cat /tmp/heard-3366cc")[heard:]) is not None,
            timeout=dt.timedelta(seconds=30))
    except Exception:
        got = machine.succeed("cat /tmp/heard-3366cc")[heard:]
        raise AssertionError(f"the blue terminal heard {got!r}, not {expected!r}")

def it_hears_the_key(key):
    the_blue_terminal_hears(lambda: machine.send_key(key), key)

def it_hears_a_click():
    # The press and the release, as SGR mouse reports.
    the_blue_terminal_hears(
        lambda: machine.succeed("echo click >/run/pointer"),
        r"\x1b\[<0;\d+;\d+M\x1b\[<0;\d+;\d+m")

def a_window_hears_the_first_input_after_a_wake():
    # From the right monitor's edge, back over the blue terminal.
    move_the_pointer(100)
    move_the_pointer(-10)
    # Gives the shell time to move the keyboard to the pointer's screen.
    time.sleep(2)
    it_hears_the_key("a")
    it_hears_a_click()

    # The key goes first: a click gives the terminal the keyboard back.
    sleep_the_monitors("asleep")
    turn_the_monitors(in_the_desk("domicile wake-displays"))
    it_hears_the_key("b")
    it_hears_a_click()

    # Woken by the mouse, and clicked first.
    sleep_the_monitors("asleep-again")
    # Input in the first second after `sleep-displays` wakes nothing
    # (`display_sleep::GRACE`).
    time.sleep(1.5)
    turn_the_monitors("echo '1 0' >/run/pointer")
    it_hears_a_click()
    it_hears_the_key("c")

def the_desk_spans_two_monitors():
    machine.wait_until_succeeds(
        "grep -q 'composites on the CPU' /tmp/domicile.log", timeout=WAIT)
    machine.wait_until_succeeds(
        "grep -q 'told the chrome about 2 display(s)' /tmp/domicile.log", timeout=WAIT)
    for head in [0, 1]:
        retry(lambda _: shows_a_photo(head), timeout=WAIT)
        retry(lambda _: the_clock_ticks_in_a_bar(head), timeout=dt.timedelta(seconds=60))
    # One presenter per CRTC.
    machine.succeed("grep -q 'presenting the desk on display' /tmp/domicile.log")

    # The pointer onto the right monitor takes the keyboard there,
    # so the blue terminal opens on it.
    move_the_pointer(100)
    # Gives the shell time to move the keyboard to the pointer's screen.
    time.sleep(2)
    machine.send_key("meta_l-t")
    retry(lambda _: share_of(1, BLUE, "blue") > 0.5, timeout=WAIT)
    assert share_of(0, BLUE, "blue-left") == 0, "the blue terminal reached the left monitor"

    # Back on the left monitor, `mod+2` sends the keyboard to the
    # right one, which shows workspace 2, and moves no workspace.
    # The orange terminal opens as a tab over the blue one.
    move_the_pointer(-100)
    time.sleep(2)
    machine.send_key("meta_l-2")
    machine.send_key("meta_l-y")
    retry(lambda _: share_of(1, ORANGE, "orange") > 0.5, timeout=WAIT)
    left = shares(screen(0, "orange-left"))
    assert left.get(ORANGE, 0) == 0 and left.get(BLUE, 0) == 0, (
        "a terminal reached the left monitor")
    assert shows_a_photo(0), "the left monitor left its empty workspace"
    # Closing it shows the blue terminal, still drawing.
    machine.send_key("meta_l-shift-q")
    retry(lambda _: share_of(1, BLUE, "blue-again") > 0.5, timeout=WAIT)

    a_window_hears_the_first_input_after_a_wake()

    # With the pointer on the right monitor, whose window only
    # presents the desk the left one hosts, Meta+pinch magnifies
    # the desk there. A pinch went by the window holding the
    # pointer's place, so off the host's monitor it reached
    # nothing.
    move_the_pointer(100)
    time.sleep(1)
    before = screen(1, "before-pinch")
    machine.succeed("echo 'meta pinch' >/run/pointer")

    def magnified(_):
        changed = ImageChops.difference(before, screen(1, "pinched")).getbbox()
        return changed is not None and changed[3] > BAR

    retry(magnified, timeout=dt.timedelta(seconds=30))

machine.wait_for_unit("multi-user.target")
try:
    the_desk_spans_two_monitors()
except Exception:
    screens = [
        sorted(shares(screen(head, f"failed-{head}")).items(), key=lambda share: -share[1])[:4]
        for head in [0, 1]
    ]
    machine.execute("systemctl stop getty@tty1.service; pkill -u alice; sleep 3")
    for command in [
        "grep -E 'FATAL|Check failed|ERROR:.*domicile' /tmp/domicile.log | tail -6 | cut -c1-200 || true",
        "grep -E ' (WARN|ERROR) ' /tmp/domicile.log | tail -6 | cut -c1-200 || true",
        "grep -E 'display\\(s\\)|presenting the desk|toplevel created' /tmp/domicile.log "
        "| tail -8 | cut -c1-200 || true",
        "grep -vE '^\\[' /tmp/domicile.log | head -20 | cut -c1-200",
        "grep -E 'screens wake|the modeset|keyboard focus' /tmp/domicile.log "
        "| tail -12 | cut -c1-200 || true",
        "grep -iE 'input device|handed over|evdev|cursor' /tmp/domicile.log | tail -20 | cut -c1-200 || true",
    ]:
        print(f"$ {command}")
        print(machine.execute(f"{command} 2>&1")[1])
    print("each monitor's biggest colors:", screens)
    raise

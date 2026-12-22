import datetime as dt
import json
import os
import tempfile
import time
from PIL import Image, ImageChops

BLUE = (0x33, 0x66, 0xCC)
WAIT = dt.timedelta(seconds=300)


def in_the_desk(command):
    """`command`, as alice, in the environment the desk's apps get."""
    return (
        "su alice -c 'env $(tr \"\\0\" \"\\n\" "
        "</proc/$(pgrep -u alice -o -f bin/domicile-compositor)/environ "
        "| grep -E \"^(DOMICILE_|XDG_|DBUS_|PATH=|WAYLAND_)\") "
        f"{command}'"
    )


def say(command):
    machine.succeed(f"echo '{command}' >/run/input")


def the_page():
    """The browser window showing the test page, from `list-windows`."""
    windows = json.loads(machine.succeed(in_the_desk("domicile list-windows --json")))
    pages = [w for w in windows if (w.get("url") or "").startswith("http://127.0.0.1:8000")]
    assert len(pages) == 1, f"not one test page: {windows}"
    return pages[0]


def size():
    width, height = the_page()["size"]
    return int(width), int(height)


def blue_box(name):
    """The page's blue on screen: left, top, right, bottom."""
    with tempfile.TemporaryDirectory() as directory:
        dump = os.path.join(directory, "screen.ppm")
        machine.send_monitor_command(f"screendump {dump} video0 0")
        image = Image.open(dump).convert("RGB")
    image.save(os.path.join(machine.out_dir, f"{name}.png"))
    off = ImageChops.difference(image, Image.new("RGB", image.size, BLUE))
    return off.convert("L").point(lambda v: 255 if v == 0 else 0).getbbox()


def settled_box(name):
    """The blue box once two looks a second apart agree."""
    last = None
    for _ in range(30):
        box = blue_box(name)
        if box is not None and box == last:
            return box
        last = box
        time.sleep(1)
    raise AssertionError(f"the page never settled on screen: {last}")


def point_at(x, y):
    """The pointer to `x`, `y`: into the corner, then out, 1:1 (flat)."""
    for _ in range(10):
        say("move -500 -500")
    say(f"move {x} {y}")


def titled(title):
    try:
        return the_page()["title"] == title
    except AssertionError:
        return False


def a_floating_browser_window():
    machine.wait_until_succeeds("ls /run/user/1000/wayland-[0-9]", timeout=WAIT)
    machine.wait_until_succeeds("pgrep -u alice -f bin/domicile-compositor", timeout=WAIT)
    machine.wait_until_succeeds(
        "grep -q 'composites on the CPU' /tmp/domicile.log", timeout=WAIT)
    machine.wait_for_open_port(8000)
    # For the failure dump: what the shell made of the page, and whether its
    # page was embedded (a rare miss shows a page that never reached the
    # screen).
    machine.wait_until_succeeds(
        in_the_desk("domicile set-log-level debug shell rendering windows"),
        timeout=WAIT)
    # The engine answers once it has started, a while after the desk.
    machine.wait_until_succeeds(
        in_the_desk("domicile open http://127.0.0.1:8000/") + " >/tmp/open.log 2>&1",
        timeout=WAIT)
    retry(lambda _: titled("ready"), timeout=WAIT)
    # The page loads under the splash while the shell builds from the
    # `.tsx` config: on a slow VM the shell came up 35 s after the page, past
    # `settled_box`'s 30 looks. So wait for the page on screen as for the
    # desk's other startup steps.
    retry(lambda _: blue_box("tiled") is not None, timeout=WAIT)
    settled_box("tiled")
    machine.succeed(in_the_desk("domicile send-shell floating toggle"))
    time.sleep(1)
    return settled_box("floating")


def a_click_reaches_the_page(box):
    left, top, right, bottom = box
    # In the top left quarter, so a resize takes that corner: the float
    # opens nearly as big as the screen, so it shrinks.
    point_at((3 * left + right) // 4, (3 * top + bottom) // 4)
    say("click")
    try:
        retry(lambda _: titled("pressed 1"), timeout=dt.timedelta(seconds=30))
    except Exception:
        raise AssertionError(f"a plain click missed the page: {the_page()['title']}")


def log_lines():
    return int(machine.succeed("wc -l </tmp/domicile.log"))


def settled_size():
    """The page's size once two looks a second apart agree."""
    last = None
    for _ in range(30):
        now = size()
        if now == last:
            return now
        last = now
        time.sleep(1)
    raise AssertionError(f"the page's size never settled: {last}")


# Meta+right-drags, alternately in and back out, so a press that only now and
# then misses its grab misses in one run.
RESIZES = 25


def meta_right_drag_resizes(box):
    global drag_logged
    for n in range(RESIZES):
        before = settled_size()
        drag_logged = log_lines()
        # Toward the middle shrinks the window, back out grows it again.
        sign = 1 if n % 2 == 0 else -1
        # Every other one holds Meta a while first, as a person does.
        held = 0 if n % 2 == 0 else 0.5
        say(f"meta drag right {sign * 120} {sign * 80} {held}")

        def resized(_):
            width, height = size()
            shrunk = ((before[0] - width) * sign, (before[1] - height) * sign)
            return shrunk[0] >= 60 and shrunk[1] >= 40

        try:
            retry(resized, timeout=dt.timedelta(seconds=30))
        except Exception:
            raise AssertionError(
                f"Meta+right-drag {n + 1} of {RESIZES} did not resize: "
                f"{before} -> {size()}, the page's title {the_page()['title']!r}, "
                f"what reached it {the_page()['url']!r}, the windows "
                + machine.succeed(in_the_desk("domicile list-windows --json")))
        assert titled("pressed 1"), f"the page got the Meta press: {the_page()['title']}"
    return settled_box("resized")


def meta_drag_moves(box):
    left, top, right, bottom = box
    point_at((left + right) // 2, (top + bottom) // 2)
    say("meta drag left -100 -60 0")

    def moved(_):
        now = blue_box("moved")
        return now is not None and now[0] <= box[0] - 50 and now[1] <= box[1] - 30

    try:
        retry(moved, timeout=dt.timedelta(seconds=30))
    except Exception:
        raise AssertionError(
            f"Meta+drag did not move: {box} -> {blue_box('moved')}, "
            f"the page's title {the_page()['title']!r}, "
            f"what reached it {the_page()['url']!r}")
    assert titled("pressed 1"), f"the page got the Meta press: {the_page()['title']}"


# Where the log stood when the last Meta drag began, to show what followed.
drag_logged = None
machine.wait_for_unit("multi-user.target")
# On NixOS's default, `acpi_pm`, a stalled VM's clock can go back by seconds,
# and the desk then draws nothing while the test waits.
clock = machine.succeed(
    "cat /sys/devices/system/clocksource/clocksource0/current_clocksource").strip()
assert clock == "kvm-clock", f"the VM reads its time from {clock}"
try:
    box = a_floating_browser_window()
    a_click_reaches_the_page(box)
    box = meta_right_drag_resizes(box)
    meta_drag_moves(box)
except Exception:
    if drag_logged is not None:
        print("$ the log from the last Meta drag on")
        print(machine.execute(
            f"tail -n +{drag_logged + 1} /tmp/domicile.log | head -60 | cut -c1-200")[1])
    with tempfile.TemporaryDirectory() as directory:
        dump = os.path.join(directory, "screen.ppm")
        machine.send_monitor_command(f"screendump {dump} video0 0")
        colors = Image.open(dump).convert("RGB").getcolors(1 << 24) or []
    listed = machine.execute(in_the_desk("domicile list-windows --json") + " 2>&1")[1]
    machine.execute("systemctl stop getty@tty1.service; pkill -u alice; sleep 3")
    for command in [
        "cat /tmp/open.log",
        "grep -aiE 'embed|frame sink|domicile-shell|\\[windows\\]' /tmp/domicile.log"
        " | tail -40 | cut -c1-300 || true",
        "grep -aE '^(<[0-9]>)?domicile: ' /tmp/domicile.log | tail -20 | cut -c1-300 || true",
        "grep -E 'FATAL|Check failed|ERROR:.*domicile' /tmp/domicile.log | tail -6 | cut -c1-300 || true",
        "grep -E ' (WARN|ERROR) ' /tmp/domicile.log | tail -8 | cut -c1-200 || true",
        "grep -iE 'input device|evdev|test mouse|test keyboard' /tmp/domicile.log | tail -8 | cut -c1-200 || true",
    ]:
        print(f"$ {command}")
        print(machine.execute(f"{command} 2>&1")[1])
    # Last, as the build log keeps only the end of a failing test's output.
    print("$ when the shell was served")
    print(machine.execute(
        "grep -aE 'now serving|splash' /tmp/domicile.log | tail -4 | cut -c1-200 || true")[1])
    print("$ the screen's commonest colors (count, rgb)")
    print(sorted(colors, reverse=True)[:6])
    print("$ domicile list-windows --json")
    print(listed[:1500])
    raise

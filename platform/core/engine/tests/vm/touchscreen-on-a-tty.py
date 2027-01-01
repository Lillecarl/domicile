import datetime as dt
import json

WAIT = dt.timedelta(seconds=300)
CLIENT = (
    "su alice -c 'XDG_RUNTIME_DIR=/run/user/1000 "
    "WAYLAND_DISPLAY=$(basename $(ls /run/user/1000/wayland-[0-9] | head -1)) "
    f"{NIX['test-client']}/bin/test-client --trace --title touch' "
    ">/tmp/client.log 2>&1 &"
)


def say(command):
    machine.succeed(f"echo '{command}' >/run/input")


def touch(command):
    """Says `command`, and waits until the screen has sent all of it:
    a step that went on while its finger still moved would race it."""
    sent = drags()
    say(command)
    retry(lambda _: drags() > sent, timeout=dt.timedelta(seconds=10))


def drags():
    """How many drags the screen has sent, each a line of its log."""
    return int(machine.succeed(
        "if [ -e /tmp/input.log ]; then wc -l </tmp/input.log; else echo 0; fi").strip())


def traced(pattern):
    """Whether the client's trace has a line matching `pattern`."""
    return machine.execute(f"grep -qE '{pattern}' /tmp/client.log")[0] == 0


def downs():
    """How many fingers the client has had down."""
    return len(touched("down"))


def a_finger_is_down():
    """Whether the client's last finger went down and is still there:
    neither lifted (`up`) nor taken back (`cancel`, which ends every
    point at once, with no up)."""
    last = machine.succeed(
        "grep -E 'wl_touch@[0-9]+\\.(down|up|cancel)\\(' /tmp/client.log | tail -1 || true")
    return ".down(" in last


def touched(event):
    """The arguments of each `wl_touch` `event` the client heard."""
    lines = machine.succeed(
        f"grep -E 'wl_touch@[0-9]+\\.{event}\\(' /tmp/client.log || true")
    return [line.split("(", 1)[1].rstrip(")").split(", ")
            for line in lines.splitlines()]


def in_place(down):
    """Whether `down`, a finger put at 600, 400 on the display, landed
    there on the window tiled at 20, 71, 1240 by 709: in the client's
    320 by 240, at 149.7, 111.4."""
    return abs(float(down[3]) - 149.7) < 1 and abs(float(down[4]) - 111.4) < 1


def downs_at_the_left():
    """Downs within the client's first 20 pixels. It draws 320 wide,
    stretched over the 1240-pixel window: a finger 10 pixels into the
    window lands about 2 in, one at the middle about 150."""
    return sum(1 for down in touched("down") if float(down[3]) < 20)


def a_window_is_up():
    machine.wait_until_succeeds("ls /run/user/1000/wayland-[0-9]", timeout=WAIT)
    machine.succeed(CLIENT)
    # Sized, so the shell has placed it: Manganese tiles the
    # first window over the monitor, 20 pixels in from its sides.
    machine.wait_until_succeeds(
        "grep -qE 'configure\\([1-9]' /tmp/client.log", timeout=WAIT)


def a_finger_reaches_the_window_as_touch():
    # Tried until one lands where it was put: the engine binds the
    # screen to its display once the compositor has sent the displays,
    # and until the window has eased into its tile, a finger lands
    # off its spot, and one at its edge misses it.
    def landed(_):
        touch("drag 600 400 60 40")
        return traced(r"wl_touch@[0-9]+\.up\(") and in_place(touched("down")[-1])

    retry(landed, timeout=dt.timedelta(seconds=60))
    assert traced(r"wl_touch@[0-9]+\.down\("), "no touch down"
    assert traced(r"wl_touch@[0-9]+\.touch_motion\("), "the finger never moved"
    assert traced(r"wl_touch@[0-9]+\.touch_frame\(\)"), "no touch frame"
    assert not traced(r"wl_pointer@[0-9]+\.button\("), "the finger was a click too"


def a_finger_along_the_edge_is_the_windows():
    # Lands in the left edge's band, over the window past the
    # gap, and goes down along the edge: withheld, then replayed.
    # Its own down, at the window's left: a drag before it can
    # still be on its way when it is sent, and counting every down
    # would take that one's for it.
    before = downs_at_the_left()
    touch("drag 30 300 0 200")
    retry(lambda _: downs_at_the_left() > before, timeout=dt.timedelta(seconds=10))
    # Its finger up before the next step presses Meta: one that
    # lands while Meta is held is the shell's, to drag the window.
    # The edge drag came last, so nothing is left on its way.
    retry(lambda _: not a_finger_is_down(), timeout=dt.timedelta(seconds=10))


def resumed():
    return int(machine.succeed(
        "grep -cE '\\.suspended\\(false\\)' /tmp/client.log || true").strip())


def a_finger_in_from_the_edge_is_the_shells():
    # An empty workspace 2 hides the window. In from the left edge
    # is the workspace before, which shows it again, and the
    # window never has the finger: `workspace prev_on_output`
    # needs a workspace to step to, as sway's does. Its first step
    # is 100 pixels, past the 6% of the display that makes it a
    # swipe, so a stall in the VM cannot hold it at the edge.
    machine.send_key("meta_l-2")
    retry(lambda _: traced(r"\.suspended\(true\)"), timeout=dt.timedelta(seconds=30))
    before, shown = downs(), resumed()
    touch("drag 4 400 300 0 3")
    try:
        retry(lambda _: resumed() > shown, timeout=dt.timedelta(seconds=10))
    except Exception:
        raise AssertionError("the swipe did not change the workspace")
    assert downs() == before, "the window had the shell's finger"


def desk(command):
    """What `domicile` prints for `command`, as alice on the desk."""
    return machine.succeed(
        "su alice -c 'env $(tr \"\\0\" \"\\n\" "
        "</proc/$(pgrep -u alice -o -f bin/domicile-compositor)/environ "
        "| grep -E \"^(DOMICILE_|XDG_|DBUS_|PATH=|WAYLAND_)\") "
        f"domicile {command}'")


def workspace():
    """Workspace 3, as the shell lays it out."""
    tree = json.loads(desk("send-shell get-tree"))
    return next(at for at in tree["workspaces"] if at["name"] == "3")


def side_by_side():
    """Each tiled slot's first window and its share of the width, left to
    right."""
    root = workspace()["tiling"]["root"]
    return [
        (slot["children"][0]["id"], share)
        for slot, share in zip(root["children"], root["fractions"])
    ]


def float_at():
    """The floating window's top-left corner."""
    [window] = workspace()["floats"]
    return window["x"], window["y"]


def two_browser_windows_side_by_side():
    """Two browser windows on workspace 3, each half its width."""
    desk("send-shell workspace 3")
    for port in (1, 2):
        desk(f"open https://localhost:{port}/")
        retry(lambda _: desk("list-windows").count("localhost") == port, timeout=WAIT)
    desk("send-shell split h")
    retry(lambda _: [share for _, share in side_by_side()] == [0.5, 0.5],
          timeout=dt.timedelta(seconds=30))


def a_finger_drags(what, command, moved):
    """Says `command` until `moved`: while the windows ease into place, a
    finger misses what it is put on. Each is given time to move it, as a
    second drag can undo one the desktop is still at."""
    def dragged(_):
        touch(command)
        for _ in range(5):
            if moved():
                return True
            machine.sleep(1)
        return False

    try:
        retry(dragged, timeout=dt.timedelta(seconds=60))
    except Exception:
        raise AssertionError(f"a finger did not drag {what}: {workspace()}")


def a_finger_drags_windows():
    # The bars are 30 pixels high, over the address bars, and these fingers
    # land 23 down, as near to one of those as to the bar's middle.
    two_browser_windows_side_by_side()
    a_finger_drags("the border between two windows", "drag 640 400 -200 0",
                   lambda: side_by_side()[0][1] < 0.49)
    left, right = (window for window, _ in side_by_side())
    a_finger_drags("a tiled window by its bar", "drag 340 66 500 500",
                   lambda: [window for window, _ in side_by_side()] == [right, left])
    desk("send-shell floating toggle")
    retry(lambda _: len(workspace()["floats"]) == 1, timeout=dt.timedelta(seconds=30))
    at = float_at()
    a_finger_drags("a floating window by its bar", "drag 600 71 40 30",
                   lambda: float_at() != at)
    x, y = float_at()
    a_finger_drags("a floating window by its tab", f"drag {int(x) + 100} {int(y) + 18} 30 40",
                   lambda: float_at() != (x, y))


machine.wait_for_unit("multi-user.target")
try:
    a_window_is_up()
    a_finger_reaches_the_window_as_touch()
    a_finger_along_the_edge_is_the_windows()
    a_finger_in_from_the_edge_is_the_shells()
    a_finger_drags_windows()
except Exception:
    machine.execute("systemctl stop getty@tty1.service; pkill -u alice; sleep 3")
    # The runner keeps only the tail of this output, so the
    # compositor and engine lines come last.
    for command in [
        "grep -iE 'FATAL|Check failed|ERROR:.*domicile|CONSOLE|Uncaught' /tmp/domicile.log | tail -6 | cut -c1-200 || true",
        # Every crash, oldest first: the tail above loses an engine that died
        # before the one running now.
        "grep -nE 'FATAL|Check failed|Received signal|the engine exited' /tmp/domicile.log "
        "| head -12 | cut -c1-260 || true",
        "grep -iE 'touchscreens bound' /tmp/domicile.log | tail -1 | cut -c1-200 || true",
        "grep -E '^\\[' /tmp/domicile.log | grep -E 'finger' | tail -4 | cut -c1-200 || true",
        # When the test sent each drag: a stall shows as a long gap.
        "cat /tmp/input.log || true",
        # What the window heard: its fingers, keys, focus and whether
        # it was hidden.
        "grep -E 'wl_touch@[0-9]+\\.(down|up|cancel)|wl_keyboard@[0-9]+\\.(enter|keys_left|key)\\(|suspended' /tmp/client.log | tail -16 | cut -c1-100 || true",
        # What the compositor heard: keys, focus, and the page placing
        # and hiding the window.
        "grep -E 'a key (down|up)|keyboard focus|focus_app|set_app_bounds|frames (held|released)' /tmp/domicile.log | tail -24 | cut -c1-200 || true",
        # Whole, last: a page whose resize is never acked, and
        # what holds it. The cut lines above lose the reason.
        "grep -E 'domicile: (widget|compositor) ' /tmp/domicile.log | tail -8 || true",
    ]:
        print(f"$ {command}")
        print(machine.execute(f"{command} 2>&1")[1])
    raise

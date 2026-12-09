import datetime as dt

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
    # Tried until one lands: the engine binds the screen to its
    # display once the compositor has sent the displays.
    def landed(_):
        touch("drag 600 400 60 40")
        return traced(r"wl_touch@[0-9]+\.up\(")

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


machine.wait_for_unit("multi-user.target")
try:
    a_window_is_up()
    a_finger_reaches_the_window_as_touch()
    a_finger_along_the_edge_is_the_windows()
    a_finger_in_from_the_edge_is_the_shells()
except Exception:
    machine.execute("systemctl stop getty@tty1.service; pkill -u alice; sleep 3")
    # The runner keeps only the tail of this output, so the
    # compositor and engine lines come last.
    for command in [
        "grep -E 'wl_(pointer|touch)@' /tmp/client.log | tail -10 | cut -c1-160 || true",
        "grep -E 'FATAL|Check failed|ERROR:.*domicile' /tmp/domicile.log | tail -4 | cut -c1-200 || true",
        "grep -E 'chrome -> host' /tmp/domicile.log | grep -v activity | tail -6 | cut -c1-200 || true",
        "grep -iE 'pointers|touchscreens bound' /tmp/domicile.log | tail -6 | cut -c1-200 || true",
        "grep -E 'suspended' /tmp/client.log | tail -4 | cut -c1-160 || true",
        "grep -iE 'gesture|workspace' /tmp/domicile.log | tail -6 | cut -c1-200 || true",
        "grep -E '^\\[' /tmp/domicile.log | grep -iE 'touch|finger|evdev' | tail -12 | cut -c1-200 || true",
        # When the test sent each drag: a stall shows as a long gap.
        "cat /tmp/input.log || true",
        # Whole, last: a page whose resize is never acked, and
        # what holds it. The cut lines above lose the reason.
        "grep -E 'domicile: (widget|compositor) ' /tmp/domicile.log | tail -8 || true",
    ]:
        print(f"$ {command}")
        print(machine.execute(f"{command} 2>&1")[1])
    raise

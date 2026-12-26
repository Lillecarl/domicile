import datetime as dt

WAIT = dt.timedelta(seconds=300)
CLIENT = (
    "su alice -c 'XDG_RUNTIME_DIR=/run/user/1000 "
    "WAYLAND_DISPLAY=$(basename $(ls /run/user/1000/wayland-[0-9] | head -1)) "
    f"{NIX['test-client']}/bin/test-client --trace --still --title gestures' "
    ">/tmp/client.log 2>&1 &"
)


def say(command):
    machine.succeed(f"echo '{command}' >/run/input")


def traced(pattern):
    """Whether the client's trace has a line matching `pattern`."""
    return machine.execute(f"grep -qE '{pattern}' /tmp/client.log")[0] == 0


def the_window_has_the_pointer():
    machine.wait_until_succeeds("ls /run/user/1000/wayland-[0-9]", timeout=WAIT)
    machine.succeed(CLIENT)
    # Sized, so the shell has placed it on the monitor. The first
    # configure comes before the engine has a display, when the
    # pointer has nowhere to move.
    machine.wait_until_succeeds(
        "grep -qE 'configure\\([1-9]' /tmp/client.log", timeout=WAIT)

    def entered(_):
        # The simple shell opens the first window at the top left,
        # 320 by 240. Into the corner, then a little way back out,
        # each try.
        machine.succeed("for _ in $(seq 40); do echo 'move -100 -100' >/run/input; done")
        machine.succeed("for _ in $(seq 10); do echo 'move 8 8' >/run/input; done")
        return traced(r"wl_pointer@[0-9]+\.enter\(")

    retry(entered, timeout=dt.timedelta(seconds=60))


def libinput_reads_the_keyboard():
    """Whether libinput reads the keyboard with the touchpad, so Meta comes
    before the gesture made with it however late both are read."""
    machine.succeed(
        "grep -q 'libinput: .*test keyboard: device is a keyboard' /tmp/domicile.log")


def a_swipe_scrolls_with_fingers_and_stops():
    say("swipe")
    # `wl_pointer.axis_source` finger is 1, and the horizontal axis
    # is 1.
    retry(lambda _: traced(r"axis_source\(1\)"), timeout=dt.timedelta(seconds=30))
    assert traced(r"\baxis\([0-9]+, 1, "), "no horizontal finger scrolling"
    # The stop comes when the fingers lift, after the whole swipe's
    # scrolling has reached the client.
    try:
        retry(lambda _: traced(r"axis_stop\([0-9]+, 1\)"), timeout=dt.timedelta(seconds=30))
    except Exception:
        raise AssertionError("the horizontal axis never stopped")
    assert not traced(r"axis_discrete\("), "a finger scroll came with wheel steps"


def the_pointer_is_drawn():
    """Whether a screenshot with the pointer differs from one without.

    The window under the pointer is `--still`, so the two shots differ only
    by the pointer."""
    shoot = (
        "su alice -c 'XDG_RUNTIME_DIR=/run/user/1000 "
        "WAYLAND_DISPLAY=$(basename $(ls /run/user/1000/wayland-[0-9] | head -1)) "
        "grim {flag} /tmp/{name}.png'"
    )
    machine.succeed(shoot.format(flag="-c", name="with"))
    machine.succeed(shoot.format(flag="", name="without"))
    return machine.execute("cmp -s /tmp/with.png /tmp/without.png")[0] != 0


def leaves():
    return int(machine.succeed(
        "grep -cE 'wl_pointer@[0-9]+\\.leave\\(' /tmp/client.log || true").strip())


def the_pointer_hides_while_typing_and_after_a_pause():
    left = leaves()
    say("move 1 1")
    say("key shift")
    assert the_pointer_is_drawn(), "Shift alone hid the pointer"
    say("key a")
    try:
        retry(lambda _: not the_pointer_is_drawn(), timeout=dt.timedelta(seconds=10))
    except Exception:
        raise AssertionError("typing never hid the pointer")
    say("move 1 1")
    try:
        retry(lambda _: the_pointer_is_drawn(), timeout=dt.timedelta(seconds=10))
    except Exception:
        raise AssertionError("a move never showed the pointer")
    # `cursor_hide_after_ms` is 5000.
    try:
        retry(lambda _: not the_pointer_is_drawn(), timeout=dt.timedelta(seconds=30))
    except Exception:
        raise AssertionError("the pointer never hid after a pause")
    assert leaves() == left, "hiding the pointer took it off the window"


def pinch_trace():
    """The client's pinch events, for a failure to show."""
    return machine.succeed(
        "grep -E 'pinch_(begin|update|end)\\(' /tmp/client.log | head -5 || true")


def a_pinch_reaches_the_window():
    say("pinch")
    retry(lambda _: traced(r"pinch_begin\([0-9]+, 2\)"), timeout=dt.timedelta(seconds=30))
    # The updates follow the begin over the gesture's frames, so the trace
    # can hold the begin alone for a moment. Wait for an update as for the
    # begin.
    try:
        retry(lambda _: traced(r"pinch_update\("), timeout=dt.timedelta(seconds=10))
    except Exception:
        raise AssertionError(f"the pinch never updated:\n{pinch_trace()}")
    retry(lambda _: traced(r"pinch_end\([0-9]+, 0\)"), timeout=dt.timedelta(seconds=10))


def counted(pattern):
    """How many of the client's trace lines match `pattern`."""
    return int(machine.succeed(
        f"grep -cE '{pattern}' /tmp/client.log || true").strip())


def the_screen():
    """A screenshot without the pointer, to compare."""
    machine.succeed(
        "su alice -c 'XDG_RUNTIME_DIR=/run/user/1000 "
        "WAYLAND_DISPLAY=$(basename $(ls /run/user/1000/wayland-[0-9] | head -1)) "
        "grim /tmp/screen.png' && cp /tmp/screen.png /tmp/before.png")


def the_screen_changed():
    machine.succeed(
        "su alice -c 'XDG_RUNTIME_DIR=/run/user/1000 "
        "WAYLAND_DISPLAY=$(basename $(ls /run/user/1000/wayland-[0-9] | head -1)) "
        "grim /tmp/screen.png'")
    return machine.execute("cmp -s /tmp/screen.png /tmp/before.png")[0] != 0


def a_slow_meta_scroll_keeps_its_zoom():
    """The desk starts at 1x and stays magnified once the fingers lift."""
    say("move 1 1")
    the_screen()
    say("meta slow scroll")
    try:
        retry(lambda _: the_screen_changed(), timeout=dt.timedelta(seconds=30))
    except Exception:
        raise AssertionError("a slow Meta+scroll never magnified the desk")
    machine.wait_until_succeeds("grep -q 'meta slow scroll' /tmp/input.log", timeout=WAIT)
    # Past Chromium's 200 ms back to 1x.
    machine.sleep(3)
    assert the_screen_changed(), "the desk went back to 1x after a slow Meta+scroll"


def meta_magnifies_the_desk_instead(gesture, events):
    """Meta+`gesture` over the window magnifies the desk, and the
    window gets none of its `events`."""
    before = counted(events)
    say("move 1 1")
    the_screen()
    say(f"meta {gesture}")
    try:
        retry(lambda _: the_screen_changed(), timeout=dt.timedelta(seconds=30))
    except Exception:
        raise AssertionError(f"Meta+{gesture} never magnified the desk")
    assert counted(events) == before, f"Meta+{gesture} reached the window"


machine.wait_for_unit("multi-user.target")
try:
    the_window_has_the_pointer()
    libinput_reads_the_keyboard()
    a_swipe_scrolls_with_fingers_and_stops()
    a_pinch_reaches_the_window()
    the_pointer_hides_while_typing_and_after_a_pause()
    a_slow_meta_scroll_keeps_its_zoom()
    meta_magnifies_the_desk_instead("pinch", r"pinch_begin\(")
    meta_magnifies_the_desk_instead("scroll", r"\baxis\(")
except Exception:
    machine.execute("systemctl stop getty@tty1.service; pkill -u alice; sleep 3")
    # The runner keeps only the tail of this output, so the
    # compositor and engine lines come last.
    for command in [
        "grep -vE 'frame\\(|motion\\(|release\\(|global\\(' /tmp/client.log | tail -15 | cut -c1-160",
        # Where a scroll's stop got lost: the engine's axis events as the
        # compositor took them, then as the client got them.
        "echo engine axes: $(grep -c 'pointer axis -> client' /tmp/domicile.log)"
        " stops: $(grep 'pointer axis -> client' /tmp/domicile.log | grep -c 'stop_[xy]=true')",
        "grep 'pointer axis -> client' /tmp/domicile.log | tail -8 | cut -c1-200",
        "echo client axes: $(grep -c 'axis(' /tmp/client.log) stops: $(grep -c 'axis_stop(' /tmp/client.log)",
        "grep -E 'axis' /tmp/client.log | tail -8 | cut -c1-120",
        "echo motions: $(grep -c 'motion(' /tmp/client.log)",
        "grep -E 'FATAL|Check failed|ERROR:.*domicile' /tmp/domicile.log | tail -4 | cut -c1-200 || true",
        # Every crash, oldest first: the tail above loses an engine that died
        # before the one running now.
        "grep -nE 'FATAL|Check failed|Received signal|the engine exited' /tmp/domicile.log "
        "| head -12 | cut -c1-260 || true",
        "grep -vE '^\\[' /tmp/domicile.log | grep -v 'pointer axis -> client'"
        " | grep -iE 'pointer|focus|toplevel|seat|window' | tail -15 | cut -c1-200 || true",
        "grep -E '^\\[' /tmp/domicile.log | grep -iE 'pointer|cursor|test mouse|touchpad' | tail -12 | cut -c1-200 || true",
        "grep -E 'hides the pointer' /tmp/domicile.log | tail -3 | cut -c1-200 || true",
        # What libinput made of each gesture, and when the test sent it.
        "cat /tmp/input.log || true",
        "grep -E 'libinput: .*gesture: ' /tmp/domicile.log | tail -12 | cut -c1-200 || true",
    ]:
        print(f"$ {command}")
        print(machine.execute(f"{command} 2>&1")[1])
    raise

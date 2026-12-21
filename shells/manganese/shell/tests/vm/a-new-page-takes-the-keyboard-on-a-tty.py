import datetime as dt
import json
import time

WAIT = dt.timedelta(seconds=300)
# The benchmark's settle before its apps start.
SETTLE = 120
# Three sites, as the benchmark's three pages are: each its own renderer.
SITES = ["http://127.0.0.1:8000/", "http://127.0.0.2:8000/", "http://127.0.0.3:8000/"]
ROUNDS = 4


def in_the_desk(command):
    """`command`, as alice, in the environment the desk's apps get."""
    return (
        "su alice -c 'env $(tr \"\\0\" \"\\n\" "
        "</proc/$(pgrep -u alice -o -f bin/domicile-compositor)/environ "
        "| grep -E \"^(DOMICILE_|XDG_|DBUS_|PATH=|WAYLAND_)\") "
        f"{command}'"
    )


def desk(command):
    """Runs `command` in the desk, failing with what it printed, stderr too."""
    status, output = machine.execute(in_the_desk(command) + " 2>&1")
    if status != 0:
        # The time, to find in the shell's long frames.
        at = time.strftime("%H:%M:%S", time.gmtime())
        raise AssertionError(f"`{command}` exited {status} at {at}: {output.strip()}")
    return output


def windows():
    return json.loads(desk("domicile list-windows --json"))


def page(which):
    """The browser window showing page `which`, from `list-windows`."""
    found = [w for w in windows() if (w.get("url") or "").endswith(f"/?{which}")]
    assert len(found) == 1, f"not one page {which}: {windows()}"
    return found[0]


def open_page(site, which):
    desk(f"domicile open {SITES[site]}?{which}")


def has_the_keyboard(which):
    """Page `which`'s window is focused, and the page says it has focus."""
    try:
        shown = page(which)
    except AssertionError:
        # Not loaded yet: no address.
        return False
    return shown.get("focused") is True and shown["title"] == "focused"


# What the windows did after the last pages opened, for the log of a miss.
TIMELINE: list[str] = []


def watch(which, seconds):
    """Notes each second what `list-windows` and the shell's page say, until
    page `which` has the keyboard."""
    start = time.monotonic()
    while time.monotonic() - start < seconds:
        listed = [
            [w["engine_id"], w["focused"], w["title"], w["size"], (w.get("url") or "")[-8:]]
            for w in windows()
        ]
        # The shell's page is read only after a miss: DevTools attached to
        # it while the pages open could change what it does.
        TIMELINE.append(f"{time.monotonic() - start:5.1f}s {listed}")
        if has_the_keyboard(which):
            return
        time.sleep(1)
    TIMELINE.append(machine.execute("shell-windows 2>&1")[1].strip())
    raise AssertionError(f"page {which} never took the keyboard")


def takes_the_keyboard(which):
    try:
        retry(lambda _: has_the_keyboard(which), timeout=dt.timedelta(seconds=30))
    except Exception:
        raise AssertionError(f"page {which} never took the keyboard: {windows()}")


def window_focused(which):
    """As `bench-domicile-open-pages` waits: the compositor's focus only."""
    try:
        return page(which).get("focused") is True
    except AssertionError:
        return False


machine.wait_for_unit("multi-user.target")
try:
    machine.wait_until_succeeds("pgrep -u alice -f bin/domicile-compositor", timeout=WAIT)
    machine.wait_for_open_port(8000)
    # The engine answers once it has started, a while after the desk.
    machine.wait_until_succeeds(in_the_desk("domicile list-windows"), timeout=WAIT)
    desk("domicile set-log-level debug shell windows input")
    time.sleep(SETTLE)
    # Notes the shell's long frames from here on, read after a miss. Its
    # DevTools attach only for this, before any page opens.
    machine.succeed("shell-windows --watch")
    # As the benchmark opens its pages (`bench-domicile-open-pages`): one
    # on an empty workspace, then, once its window is focused, `split h`
    # and two more as tabs of its group, back to back. Whether the last
    # gets the keyboard is a race, so it runs on fresh workspaces again.
    for workspace in range(1, ROUNDS + 1):
        if workspace > 1:
            desk(f"domicile send-shell workspace {workspace}")
        open_page(0, f"{workspace}-first")
        retry(lambda _: window_focused(f"{workspace}-first"), timeout=dt.timedelta(seconds=120))
        desk("domicile send-shell split h")
        open_page(1, f"{workspace}-second")
        open_page(2, f"{workspace}-third")
        TIMELINE.clear()
        # A page shows and takes the keyboard within a few seconds; the
        # benchmark's never did.
        watch(f"{workspace}-third", 15)
    # And keeps it: the benchmark reads the page's focus after its settle.
    time.sleep(60)
    takes_the_keyboard(f"{ROUNDS}-third")
except Exception:
    # Read while the desk runs, printed last: the build log keeps only the
    # end of a failing test.
    seen = [
        (command, machine.execute(in_the_desk(command) + " 2>&1")[1])
        for command in ["domicile list-windows"]
    ] + [
        # Whether the shell's page still draws, its windows and its long
        # frames, through DevTools: a shell that stopped answering commands
        # answers here.
        (command, machine.execute(f"{command} 2>&1")[1])
        for command in [
            "timeout 15 shell-windows",
            "ps -u alice -o pid,pcpu,rss,stat,wchan:20,args --sort=-pcpu | head -12 | cut -c1-200",
            # Each renderer's busiest threads and where they wait.
            "ps -u alice -L -o pid,tid,pcpu,stat,wchan:24,comm --sort=-pcpu | head -16",
        ]
    ]
    machine.execute("systemctl stop getty@tty1.service; pkill -u alice; sleep 3")
    for command in [
        "grep -E 'FATAL|Check failed' /tmp/domicile.log | tail -4 | cut -c1-240 || true",
        "grep -aE 'SetFocused|took focus' /tmp/domicile.log | tail -12 | cut -c40-200 || true",
        "grep -aiE 'page flip|drawn nothing|frame|vsync|stall' /tmp/domicile.log | tail -15 | cut -c1-240 || true",
        "grep -a CONSOLE /tmp/domicile.log | grep -vE 'Listed|IconChanged|TitleChanged'"
        " | tail -40 | cut -c40-300 || true",
    ]:
        print(f"$ {command}")
        print(machine.execute(f"{command} 2>&1")[1])
    for command, output in seen:
        print(f"$ {command}")
        print(output)
    print("\n".join(TIMELINE))
    raise

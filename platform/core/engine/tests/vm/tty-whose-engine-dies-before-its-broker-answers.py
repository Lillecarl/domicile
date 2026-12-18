import datetime as dt
import os
from PIL import Image

def colors_on_the_screen(name):
    """Each color on the screen and its share of the pixels."""
    machine.screenshot(name)
    image = Image.open(os.path.join(machine.out_dir, f"{name}.png")).convert("RGB")
    pixels = image.width * image.height
    colors = image.getcolors(maxcolors=pixels)
    assert colors is not None
    return {color: count / pixels for count, color in colors}

# Freezes the browser the moment its broker socket exists. A unit of its own,
# so the poll is as tight as the shell makes it.
#
# The browser is the engine process with no child type whose parent is no
# engine process: a child the browser has just forked, before it execs, still
# shows the browser's command line, and freezing that left the browser running.
FREEZE = r"""export PATH=/run/current-system/sw/bin:$PATH
while ! ls /run/user/1000/domicile-*/broker >/dev/null 2>&1; do sleep 0.001; done
for p in $(pgrep -u alice -f chrome-unwrapped); do
  tr '\0' ' ' </proc/$p/cmdline | grep -q -- '--type=' && continue
  parent=$(ps -o ppid= -p $p | tr -d ' ')
  tr '\0' ' ' </proc/$parent/cmdline 2>/dev/null | grep -q chrome-unwrapped && continue
  b=$p
done
kill -STOP $b
echo $b >/tmp/browser
"""

def a_desktop_whose_engine_died_before_its_broker_answered():
    # The desktop alice logged in to at boot goes, and one starts that the
    # freeze can catch.
    machine.succeed("systemctl stop getty@tty1.service")
    machine.execute("pkill -u alice; sleep 2; pkill -9 -u alice")
    machine.wait_until_succeeds("! ls /run/user/1000/domicile-*/broker", timeout=dt.timedelta(seconds=60))
    machine.succeed("rm -f /tmp/domicile.log /tmp/browser")
    machine.succeed(f"cat >/tmp/freeze.sh <<'EOF'\n{FREEZE}EOF")
    machine.succeed("systemd-run --unit=freeze-the-browser /run/current-system/sw/bin/bash /tmp/freeze.sh")
    machine.succeed("systemctl start getty@tty1.service")

    machine.wait_until_succeeds("test -s /tmp/browser", timeout=dt.timedelta(seconds=120))
    browser = machine.succeed("cat /tmp/browser").strip()
    # The compositor has dialed the frozen browser, and the desktop is up. A
    # crash before `domicile is up.` fails the startup, and the launcher starts
    # it all again: a new compositor, so no rejoin, and the app below would
    # dial the old one's socket.
    machine.wait_until_succeeds(
        "grep -q 'raised the thread thread=\"domicile-engine\"' /tmp/domicile.log",
        timeout=dt.timedelta(seconds=120))
    machine.wait_until_succeeds(
        "grep -q '^domicile is up\\.' /tmp/domicile.log", timeout=dt.timedelta(seconds=120))
    machine.succeed(f"kill -KILL {browser}")
    # The engine it killed was the one the desktop runs, not a child of it.
    machine.wait_until_succeeds(
        "grep -q 'the engine exited' /tmp/domicile.log", timeout=dt.timedelta(seconds=60))
    answered = machine.execute(
        f"grep -q '^\\[{browser}:.*frame sink broker listening' /tmp/domicile.log")[0] == 0
    print(f"the browser {browser} died {'after' if answered else 'before'} its broker answered")

    machine.wait_until_succeeds("ls /run/user/1000/wayland-[0-9]", timeout=dt.timedelta(seconds=120))
    machine.succeed(
        "su alice -c 'XDG_RUNTIME_DIR=/run/user/1000 "
        "WAYLAND_DISPLAY=$(basename $(ls /run/user/1000/wayland-[0-9] | head -1)) "
        "foot --override=colors-dark.background=3366cc "
        "--override=colors-light.background=3366cc "
        "--window-size-pixels=400x300 sleep 600' >/tmp/foot.log 2>&1 &")

    def page_is_up(_):
        shares = colors_on_the_screen("desk")
        color = max(shares, key=lambda color: shares[color])
        return shares[color] > 0.5 and color != (0, 0, 0)
    retry(page_is_up, timeout=dt.timedelta(seconds=300))

    def window_is_up(_):
        return colors_on_the_screen("window").get((0x33, 0x66, 0xCC), 0) > 0.04
    retry(window_is_up, timeout=dt.timedelta(seconds=300))

    machine.succeed("grep -q 'has been replaced; rejoining it' /tmp/domicile.log")

machine.wait_for_unit("multi-user.target")
try:
    a_desktop_whose_engine_died_before_its_broker_answered()
except Exception:
    shares = colors_on_the_screen("failed")
    screen = sorted(shares.items(), key=lambda share: -share[1])[:4]
    for command in [
        "journalctl -u freeze-the-browser --no-pager | tail -5",
        "grep -nE 'domicile_compositor::(engine_pump|chrome_connection)|the engine exited|starting the engine|"
        "frame sink broker listening|Switching to software|refused the modeset|confirmed the modeset' "
        "/tmp/domicile.log | head -60 | cut -c1-230 || true",
        # Every crash, oldest first.
        "grep -nE 'FATAL|Check failed|Received signal|the engine exited' /tmp/domicile.log "
        "| head -12 | cut -c1-260 || true",
        "grep -E ' (WARN|ERROR) ' /tmp/domicile.log | tail -8 | cut -c1-220 || true",
        "tail -3 /tmp/foot.log | cut -c1-160",
    ]:
        print(f"$ {command}")
        print(machine.execute(f"{command} 2>&1")[1])
    print("the screen's biggest colors:", screen)
    raise

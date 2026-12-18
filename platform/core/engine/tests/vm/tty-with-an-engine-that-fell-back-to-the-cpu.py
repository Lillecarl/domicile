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

def the_desktop_shows_a_window():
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

    # Falling back is a bug, so it is loud.
    machine.succeed("grep -qE 'ERROR.*fell back to software compositing' /tmp/domicile.log")

# When the engine imported foot's frame against the embed and the
# fallback, for a miss: viz once found no image for it.
def print_the_timeline():
    command = ("grep -nE 'imported buffer|embedding \"app|ProduceMemory|brokered|kept frame|composites on the CPU|"
               "fell back|Switching to software|Exiting GPU|toplevel drew|first frame|took this app|mailbox|frame sink|viz found no image|made image|destroying image|is image' "
               "/tmp/domicile.log | head -120 | cut -c1-230 || true")
    print(f"$ {command}")
    print(machine.execute(f"{command} 2>&1")[1])

machine.wait_for_unit("multi-user.target")
try:
    the_desktop_shows_a_window()
except Exception:
    print_the_timeline()
    shares = colors_on_the_screen("failed")
    screen = sorted(shares.items(), key=lambda share: -share[1])[:4]
    machine.execute("systemctl stop getty@tty1.service; pkill -u alice; sleep 3")
    for command in [
        "ls -l /sys/class/drm/*/device/driver",
        "dmesg | grep -i vmw | tail -8 | cut -c1-200",
        "grep -iE 'GBM|composites|software|refused|no GPU|gpu_init|GL ' /tmp/domicile.log "
        "| sort | uniq -c | sort -rn | head -12 | cut -c1-220 || true",
        "grep -E 'FATAL|Check failed|ERROR:' /tmp/domicile.log | tail -8 | cut -c1-220 || true",
        # Every crash, oldest first: the tail above loses an engine that died
        # before the one running now.
        "grep -nE 'FATAL|Check failed|Received signal|the engine exited' /tmp/domicile.log "
        "| head -12 | cut -c1-260 || true",
        "grep -E ' (WARN|ERROR) ' /tmp/domicile.log | tail -6 | cut -c1-200 || true",
        "grep -E 'toplevel created|toplevel drew|kept frame|window is blank|will be blank|"
        "Switching to software|ProduceMemory' /tmp/domicile.log | tail -8 | cut -c1-200 || true",
        "grep -E 'embedding \"app|shown by no element|shown again|mailbox|software image|restart GPU' "
        "/tmp/domicile.log | tail -6 | cut -c1-200 || true",
        "tail -3 /tmp/foot.log | cut -c1-160",
    ]:
        print(f"$ {command}")
        print(machine.execute(f"{command} 2>&1")[1])
    print("the screen's biggest colors:", screen)
    raise

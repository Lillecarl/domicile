import datetime as dt
import os
from PIL import Image

MINUTE = dt.timedelta(seconds=60)
BLUE = (0x33, 0x66, 0xCC)
GREEN = (0x33, 0x99, 0x33)

def colors_on_the_screen(name):
    """Each color on the screen and its share of the pixels."""
    machine.screenshot(name)
    image = Image.open(os.path.join(machine.out_dir, f"{name}.png")).convert("RGB")
    pixels = image.width * image.height
    colors = image.getcolors(maxcolors=pixels)
    assert colors is not None
    return {color: count / pixels for count, color in colors}

def share_of(color, name):
    return colors_on_the_screen(name).get(color, 0)

def desk_is_drawn(_):
    # The console before it is mostly black, and a page still loading is one
    # color.
    shares = colors_on_the_screen("desk")
    return len(shares) > 1 and shares.get((0, 0, 0), 0) < 0.5

def gpu_process():
    return machine.succeed("pgrep -u alice -f -- '--type=gpu-process'").split()

def switch_to_console(number):
    machine.send_key(f"ctrl-alt-f{number}")
    machine.wait_until_succeeds(
        f"grep -qx tty{number} /sys/class/tty/tty0/active", timeout=MINUTE)

def slow_logind_down():
    # Setting DRM master is one of logind's ioctls, and sending a D-Bus signal
    # is none, so `Active` reaches the desktop well before the card is back.
    machine.succeed(
        "systemd-run --unit=slow-logind strace -f -o /dev/null -e trace=ioctl "
        "-e inject=ioctl:delay_enter=500ms "
        "-p $(systemctl show --property MainPID --value systemd-logind)")
    machine.wait_until_succeeds(
        "grep -E '^TracerPid:\\s+[1-9]' "
        "/proc/$(systemctl show --property MainPID --value systemd-logind)/status",
        timeout=MINUTE)

def open_window(color):
    background = "%02x%02x%02x" % color
    machine.succeed(
        "su alice -c 'XDG_RUNTIME_DIR=/run/user/1000 "
        "WAYLAND_DISPLAY=$(basename $(ls /run/user/1000/wayland-[0-9] | head -1)) "
        # foot follows the desk's theme, so both of its palettes.
        f"foot --override=colors-dark.background={background} "
        f"--override=colors-light.background={background} "
        "--window-size-pixels=400x300 sleep 600' >/tmp/foot.log 2>&1 &")

def wait_until_drawn(color, name, timeout):
    # foot's 400x300 is 12% of the 1280x800 screen.
    retry(lambda _: share_of(color, name) > 0.04, timeout=timeout)

machine.wait_for_unit("multi-user.target")
try:
    retry(desk_is_drawn, timeout=5 * MINUTE)
    open_window(BLUE)
    wait_until_drawn(BLUE, "before", timeout=MINUTE)
    drawing = gpu_process()

    switch_to_console(3)
    retry(lambda _: share_of(BLUE, "console") == 0, timeout=MINUTE)

    slow_logind_down()
    switch_to_console(1)
    wait_until_drawn(BLUE, "back", timeout=MINUTE)
    open_window(GREEN)
    wait_until_drawn(GREEN, "new-window", timeout=MINUTE)

    # A GPU process that can't draw ends itself, and the next one lights the
    # screen: a desktop that came back that way was dark meanwhile.
    assert gpu_process() == drawing, "the GPU process restarted"
except Exception:
    print(machine.execute(
        "grep -E 'logind|modeset|commit|display|DRM|console|GPU process' /tmp/domicile.log "
        "| tail -40 | cut -c1-220")[1])
    raise

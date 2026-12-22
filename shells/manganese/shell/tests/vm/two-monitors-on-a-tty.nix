# Manganese on two monitors: one 2D virtio-gpu card with two heads,
# started cold. Checks what docs/HARDWARE-CHECKS.md#several-monitors
# asks of a lit panel: a bar and a wallpaper on each, keyboard focus
# following the pointer across, `mod+2`, and an `exec` key opening its
# window on the monitor with the keyboard. Also that a touchpad pinch
# works off the monitor hosting the desk, and that a window hears the first
# key and click after both monitors sleep and wake.
#
# Runs the pinned engine, as platform/core/engine/tests/vm/tty-on-a-card-with-no-3d.nix does.
{ pkgs, ttyDesktopTest, ... }:
ttyDesktopTest {
  name = "two-monitors-on-a-tty";
  script = ./two-monitors-on-a-tty.py;
  extraPythonPackages = python: [ python.pillow ];
  desktop = "domicile";
  config = ./two-monitors-on-a-tty.domicile.tsx;
  environment = {
    DOMICILE_ENGINE_ARGS = "--log-level=0 --vmodule=*domicile*=1,*/domicile/*=1,*evdev*=1";
    RUST_LOG = "domicile_compositor=debug";
  };
  # Both heads lit from boot. `video0` names the card to `screendump`.
  qemuOptions = [
    "-vga none"
    "-device '${builtins.toJSON {
      driver = "virtio-gpu-pci";
      id = "video0";
      max_outputs = 2;
      outputs = [
        { name = "left"; xres = 1280; yres = 800; }
        { name = "right"; xres = 1280; yres = 800; }
      ];
    }}'"
  ];
  input = ./two-monitors-on-a-tty.input.py;
  machine.environment.systemPackages = [ pkgs.foot ];
}

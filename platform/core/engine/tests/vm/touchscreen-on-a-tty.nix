# A touchscreen on a tty: the engine's evdev touch path reads a uinput
# multitouch screen bound to the display in `input.pointers`, and a
# native window under the finger gets it as `wl_touch`. In Manganese,
# which binds swipes in from the side edges: a finger along the edge
# is replayed to the window, and one in from the left edge is the
# shell's and goes back to the workspace before. A finger drags a tiled and a
# floating window by the lower half of its bar, a tab and a border. See
# docs/architecture/GESTURES.md#touchscreen.
#
# Runs the pinned engine, as `tty-on-a-card-with-no-3d.nix` does.
{ self, system, ttyDesktopTest, ... }:
ttyDesktopTest {
  name = "touchscreen-on-a-tty";
  script = ./touchscreen-on-a-tty.py;
  nix.test-client = "${self.packages.${system}.test-client}";
  desktop = "manganese";
  config = ./touchscreen-on-a-tty.domicile.json;
  environment = {
    DOMICILE_ENGINE_ARGS = "--log-level=0 --vmodule=*evdev*=1,*domicile*=1,*/domicile/*=1";
    RUST_LOG = "domicile_compositor=trace";
  };
  # No EDID, so the head is named by its connector, `Virtual-1`, as the
  # config binds it.
  qemuOptions = [ "-vga none" "-device virtio-gpu-pci,xres=1280,yres=800,edid=off" ];
  input = ./touchscreen-on-a-tty.input.py;
}

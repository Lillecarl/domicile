# A touchpad on a tty: libinput in the engine reads a uinput
# multitouch pad, and a native window under the pointer gets its
# two-finger swipe as finger scrolling with axis stops, and its pinch
# as `zwp_pointer_gestures_v1`. Covers the acquisition the nested
# guards cannot. See docs/architecture/GESTURES.md. Also hides the
# pointer on typing and after a pause, and shows it on a move,
# keeping the window's pointer focus.
#
# Runs the pinned engine, as `tty-on-a-card-with-no-3d.nix` does.
{ pkgs, self, system, ttyDesktopTest, ... }:
ttyDesktopTest {
  name = "touchpad-gestures-on-a-tty";
  script = ./touchpad-gestures-on-a-tty.py;
  nix.test-client = "${self.packages.${system}.test-client}";
  desktop = "simple";
  config = ./touchpad-gestures-on-a-tty.domicile.json;
  environment = {
    DOMICILE_ENGINE_ARGS = "--log-level=0 --vmodule=*evdev*=1,*domicile*=1,libinput_seat=4";
    RUST_LOG = "domicile_compositor=debug,domicile_compositor::client_requests=trace";
  };
  input = ./touchpad-gestures-on-a-tty.input.py;
  # Screenshots with and without the pointer.
  machine.environment.systemPackages = [ pkgs.grim ];
}

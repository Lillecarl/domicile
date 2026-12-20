# A page opened with `domicile open` takes the keyboard when its window does,
# on a tty: the page has document focus. Opens pages as the benchmark's
# browser does (`bench-domicile-open-pages`), from three sites: one on an
# empty workspace, then two more as tabs of its group, the last shown.
#
# Runs the pinned engine, as platform/core/engine/tests/vm/tty-on-a-card-with-no-3d.nix does.
{ pkgs, ttyDesktopTest, ... }:
let
  page = pkgs.writeTextDir "index.html"
    (builtins.readFile ./a-new-page-takes-the-keyboard-on-a-tty.html);
  # The shell's windows as its page draws them, for the log of a miss.
  shellWindows = pkgs.writers.writePython3Bin "shell-windows" {
    libraries = [ pkgs.python3Packages.websockets ];
  } (builtins.readFile ./shell-windows.py);
in
ttyDesktopTest {
  name = "a-new-page-takes-the-keyboard-on-a-tty";
  script = ./a-new-page-takes-the-keyboard-on-a-tty.py;
  desktop = "domicile";
  config = ./a-new-page-takes-the-keyboard-on-a-tty.domicile.tsx;
  environment = {
    DOMICILE_ENGINE_ARGS = "--remote-debugging-port=9222 --log-level=0 --vmodule=*domicile*=1,*/domicile/*=1,*evdev*=1,*drm*=1";
    RUST_LOG = "domicile_compositor=debug";
  };
  qemuOptions = [ "-vga none" "-device virtio-gpu-pci,id=video0,xres=1280,yres=800" ];
  machine.environment.systemPackages = [ shellWindows ];
  machine.systemd.services.test-page = {
    wantedBy = [ "multi-user.target" ];
    serviceConfig.ExecStart =
      "${pkgs.python3}/bin/python3 -m http.server --bind 0.0.0.0 --directory ${page} 8000";
  };
}

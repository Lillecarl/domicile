# Meta+drag over a browser window, with Meta pressed in the same instant as
# the button, as a user does. Real input: a uinput mouse and keyboard, read by
# libinput in the engine, which DevTools' `Input.dispatchMouseEvent` skips (it
# hit-tests to a widget itself, past RenderWidgetHostInputEventRouter).
#
# The page has the keyboard, so Meta reaches the shell late, over IPC, and the
# press lands before manganese draws the sheet that catches a Meta drag.
# Checks, on a floating browser window:
#
# - a plain click reaches the page (the control: the pointer is over it);
# - Meta+right-drag resizes the window from its top left corner, and the
#   page gets no press (engine patch 0312 sends it to the shell;
#   `WindowFrame`'s `onModifierPress` starts the grab);
# - Meta+drag moves it, the page again getting no press.
#
# Runs the pinned engine, as platform/core/engine/tests/vm/tty-on-a-card-with-no-3d.nix does.
{ pkgs, ttyDesktopTest, ... }:
let
  page = pkgs.writeTextDir "index.html"
    (builtins.readFile ./meta-drag-over-a-browser-window-on-a-tty.html);
in
ttyDesktopTest {
  name = "meta-drag-over-a-browser-window-on-a-tty";
  script = ./meta-drag-over-a-browser-window-on-a-tty.py;
  extraPythonPackages = python: [ python.pillow ];
  desktop = "domicile";
  config = ./meta-drag-over-a-browser-window-on-a-tty.domicile.tsx;
  environment = {
    DOMICILE_ENGINE_ARGS = "--log-level=0 --vmodule=*domicile*=1,*/domicile/*=1";
    RUST_LOG = "domicile_compositor=debug";
  };
  qemuOptions = [ "-vga none" "-device virtio-gpu-pci,id=video0,xres=1280,yres=800" ];
  input = ./meta-drag-over-a-browser-window-on-a-tty.input.py;
  machine.systemd.services.test-page = {
    wantedBy = [ "multi-user.target" ];
    serviceConfig.ExecStart =
      "${pkgs.python3}/bin/python3 -m http.server --bind 127.0.0.1 --directory ${page} 8000";
  };
}

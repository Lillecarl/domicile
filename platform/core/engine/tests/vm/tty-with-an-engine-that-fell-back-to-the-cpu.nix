# A tty desktop on the GPU whose engine falls back to the CPU: 2D
# virtio-gpu with GPU compositing forced, so the engine finds no GBM,
# as on a card the launcher took for 3D. App windows still reach the
# screen, and the fallback is logged as an error. See
# docs/architecture/A-DESKTOP-ON-A-TTY.md#software-output.
#
# foot starts as soon as the desktop takes clients, so it draws its one
# frame while the engine is still on the GPU, which the compositor here
# (no EGL) cannot copy to. The frame shows only if it is kept for the
# fallback.
#
# Runs the pinned engine, as `tty-on-a-card-with-no-3d.nix` does.
{ pkgs, ttyDesktopTest, ... }:
ttyDesktopTest {
  name = "tty-with-an-engine-that-fell-back-to-the-cpu";
  script = ./tty-with-an-engine-that-fell-back-to-the-cpu.py;
  extraPythonPackages = python: [ python.pillow ];
  desktop = "simple";
  environment = {
    DOMICILE_SOFTWARE_COMPOSITING = "no";
    DOMICILE_ENGINE_ARGS = "--log-level=0 --vmodule=*frame_sink_broker*=3,*shared_image_stub*=1,*ozone*=1,*domicile*=1,*viz*=1";
    RUST_LOG = "domicile_compositor=debug";
  };
  machine.environment.systemPackages = [ pkgs.foot ];
}

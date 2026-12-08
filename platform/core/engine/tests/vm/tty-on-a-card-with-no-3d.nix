# A tty desktop on a card with no 3D: 2D virtio-gpu, no virgl. The
# launcher picks software compositing, the engine scans out dumb
# buffers, a `wl_shm` client's window reaches the screen, and one GPU
# process stays up under seccomp. See
# docs/architecture/A-DESKTOP-ON-A-TTY.md#software-output.
#
# Runs the pinned engine, so on a pull request that changes the fork it
# fails until engine.yml writes the release back.
{ pkgs, ttyDesktopTest, ... }:
ttyDesktopTest {
  name = "tty-on-a-card-with-no-3d";
  script = ./tty-on-a-card-with-no-3d.py;
  extraPythonPackages = python: [ python.pillow ];
  desktop = "simple";
  environment = {
    # What the engine does on the way to the desk, for a failure.
    DOMICILE_ENGINE_ARGS = "--log-level=0 --vmodule=*frame_sink_broker*=3,*shared_image_stub*=1,*ozone*=1,*domicile*=1,*viz*=1";
    RUST_LOG = "domicile_compositor=debug";
  };
  # The only card, so it is `card0`, and 2D.
  qemuOptions = [ "-vga none" "-device virtio-gpu-pci,xres=1280,yres=800" ];
  machine.environment.systemPackages = [ pkgs.foot pkgs.gdb ];
}

# What is typed on the lock screen reaches the lock screen and no web page,
# not even one that holds the keyboard and keeps taking the focus back.
#
# Runs the pinned engine on a tty, with a real keyboard, as
# a-new-page-takes-the-keyboard-on-a-tty.nix does.
{ pkgs, ttyDesktopTest, ... }:
let
  page = pkgs.writeTextDir "index.html"
    (builtins.readFile ./a-web-page-hears-nothing-typed-on-the-lock-screen.html);
  pageEval = pkgs.writers.writePython3Bin "page-eval" {
    libraries = [ pkgs.python3Packages.websockets ];
  } (builtins.readFile ./page-eval.py);
in
ttyDesktopTest {
  name = "a-web-page-hears-nothing-typed-on-the-lock-screen";
  script = ./a-web-page-hears-nothing-typed-on-the-lock-screen.py;
  input = ./a-web-page-hears-nothing-typed-on-the-lock-screen.input.py;
  # The shell as shipped. A `.tsx` config is bundled behind a splash, which
  # gives no window the keyboard.
  desktop = "manganese";
  environment = {
    DOMICILE_ENGINE_ARGS = "--remote-debugging-port=9222 --log-level=0";
    RUST_LOG = "domicile_compositor=debug";
  };
  qemuOptions = [ "-vga none" "-device virtio-gpu-pci,id=video0,xres=1280,yres=800" ];
  machine = {
    # The password the lock screen checks. Without one the desktop never locks.
    users.users.alice.password = "vmpass";
    environment.systemPackages = [ pageEval ];
    systemd.services.test-page = {
      wantedBy = [ "multi-user.target" ];
      serviceConfig.ExecStart =
        "${pkgs.python3}/bin/python3 -m http.server --bind 127.0.0.1 --directory ${page} 8000";
    };
  };
}

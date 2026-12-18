# A tty desktop whose engine dies at startup, before its broker sends the
# compositor its invitation: the desktop comes back on the engine the
# launcher starts next, and shows an app window.
#
# A browser that goes before its invitation never tells the compositor it
# went, and its page never said hello, so the restarted engine's first hello
# was the only sign. The compositor knows the dialed browser by its pid from
# the dial (`domicile_engine_browser_pid`), so that hello reads as another
# engine and it rejoins. Before, the screen stayed black for good.
#
# The browser is frozen the moment its broker socket exists, which is before
# it sends the invitation unless that lands within the same instant, then
# killed once the compositor has dialed it. Either way the desktop must come
# back; which way it went is printed.
#
# CPU fallback as in `tty-with-an-engine-that-fell-back-to-the-cpu.nix`, where
# this was seen. Runs the pinned engine.
{ pkgs, ttyDesktopTest, ... }:
ttyDesktopTest {
  name = "tty-whose-engine-dies-before-its-broker-answers";
  script = ./tty-whose-engine-dies-before-its-broker-answers.py;
  extraPythonPackages = python: [ python.pillow ];
  desktop = "simple";
  environment = {
    DOMICILE_SOFTWARE_COMPOSITING = "no";
    DOMICILE_ENGINE_ARGS = "--log-level=0 --vmodule=*domicile*=1";
    RUST_LOG = "domicile_compositor=debug";
  };
  machine.environment.systemPackages = [ pkgs.foot ];
}

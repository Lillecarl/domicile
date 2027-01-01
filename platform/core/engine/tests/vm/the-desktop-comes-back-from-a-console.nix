# A desktop on a tty comes back whole from another console: `Ctrl+Alt+F3`,
# then `Ctrl+Alt+F1`, and the screen shows the desktop again and draws a new
# window.
#
# logind says the session is active before it hands the card back, one device
# at a time. How long the card takes depends on the machine, so the test makes
# logind slow and the desktop always hears of the session first.
#
# CPU compositing, as in `tty-on-a-card-with-no-3d.nix`. Runs the pinned
# engine.
{ pkgs, ttyDesktopTest, ... }:
ttyDesktopTest {
  name = "the-desktop-comes-back-from-a-console";
  script = ./the-desktop-comes-back-from-a-console.py;
  extraPythonPackages = python: [ python.pillow ];
  desktop = "simple";
  environment.DOMICILE_ENGINE_ARGS = "--log-level=0 --vmodule=*ozone*=1,*domicile*=1";
  machine.environment.systemPackages = [ pkgs.foot pkgs.strace ];
}

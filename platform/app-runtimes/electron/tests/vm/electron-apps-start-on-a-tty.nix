# Real Electron apps start on the desk's engine: each goes through
# `domicile open --electron` with no network, as far as its startup
# goes. An Electron API the host doesn't have must hand the app to its
# own Electron with a reason, never crash it, and an app the host runs
# fully stays on the engine. Claude and ChatGPT aren't in nixpkgs, so
# the host's unit tests and its surface check cover them. See "Every
# API" in docs/architecture/ELECTRON-APPS.md.
#
# Runs the pinned engine, as platform/core/engine/tests/vm/tty-on-a-card-with-no-3d.nix does.
{ pkgs, nixpkgs, system, ttyDesktopTest, ... }:
let
  unfree = import nixpkgs {
    inherit system;
    config.allowUnfreePredicate = pkg: builtins.elem (pkgs.lib.getName pkg) [ "slack" ];
  };
  # Element behind a compiled wrapper, as nixpkgs' wrapGAppsHook3
  # makes one for Claude's and ChatGPT's packages (neither of which
  # this nixpkgs has for Linux): the real makeBinaryWrapper output,
  # around Element's own scripts.
  elementCompiled = pkgs.stdenv.mkDerivation {
    name = "element-desktop-compiled-wrapper";
    dontUnpack = true;
    nativeBuildInputs = [ pkgs.makeWrapper pkgs.wrapGAppsHook3 ];
    dontWrapGApps = true;
    installPhase = "mkdir -p $out/bin";
    postFixup = ''
      makeWrapper ${pkgs.element-desktop}/bin/element-desktop "$out/bin/element-desktop" \
        "''${gappsWrapperArgs[@]}" --set-default ELEMENT_WRAPPED compiled
      head -c 4 "$out/bin/element-desktop" | grep -q ELF \
        || (echo "makeWrapper wrote a script here, not a compiled wrapper" >&2; exit 1)
    '';
  };
  # Each app's `domicile open --electron` arguments, and whether it
  # must run on the engine: an app still allowed to hand itself
  # back names what it needs. All of these must stay on it.
  apps = {
    element = { open = "element-desktop.desktop"; package = pkgs.element-desktop; onTheEngine = true; };
    slack = { open = "slack.desktop"; package = unfree.slack; onTheEngine = true; };
    element-compiled = {
      open = "${elementCompiled}/bin/element-desktop -- ${elementCompiled}/bin/element-desktop";
      package = elementCompiled;
      onTheEngine = true;
    };
  };
in
ttyDesktopTest {
  name = "electron-apps-start-on-a-tty";
  script = ./electron-apps-start-on-a-tty.py;
  nix.apps = builtins.mapAttrs (_: app: { inherit (app) open onTheEngine; }) apps;
  desktop = "manganese";
  config = ./electron-apps-start-on-a-tty.domicile.json;
  # Element as a user has it once it has run: on a desktop Chromium doesn't
  # know, a first run asks in a message box whether to keep its keys in plain
  # text (which hands it back, as no window has a page yet) and stores the
  # answer.
  login = ''
    mkdir -p ~/.config/Element
    cp ${./electron-apps-start-on-a-tty.element-config.json} ~/.config/Element/electron-config.json
  '';
  memorySize = 6144;
  machine = {
    xdg.portal.enable = true;
    environment.systemPackages = map (app: app.package) (builtins.attrValues apps);
  };
}

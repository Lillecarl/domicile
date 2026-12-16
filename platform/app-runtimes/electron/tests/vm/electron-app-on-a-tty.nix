# An installed Electron app runs on the desk's engine: `electron.apps`
# lists its entry, so a link it handles starts it through
# `domicile open --electron`, its window is a page of the engine's
# with no Electron running, and it costs less memory than the same
# app on the Electron it ships. See docs/architecture/ELECTRON-APPS.md.
#
# Runs the pinned engine, as platform/core/engine/tests/vm/tty-on-a-card-with-no-3d.nix does.
{ pkgs, self, system, ttyDesktopTest, ... }:
let
  # An app laid out as an Electron install: its program beside
  # `resources/app`. The program is a script running nixpkgs'
  # Electron, as packages wrap it.
  fixture = pkgs.runCommand "electron-fixture" { } ''
    app="$out/lib/fixture/resources/app"
    mkdir -p "$app" "$out/bin" "$out/share/applications"
    cp ${./electron-app-on-a-tty.app}/* "$app/"
    cat >"$app/package.json" <<'EOF'
    {"name":"fixture","productName":"Fixture","version":"1.0.0","main":"main.js"}
    EOF
    cat >"$out/lib/fixture/fixture" <<EOF
    #!${pkgs.runtimeShell}
    exec ${pkgs.electron}/bin/electron --ozone-platform=wayland --disable-gpu "$app" "\$@"
    EOF
    chmod +x "$out/lib/fixture/fixture"
    ln -s "$out/lib/fixture/fixture" "$out/bin/fixture"
    cat >"$out/share/applications/fixture.desktop" <<EOF
    [Desktop Entry]
    Type=Application
    Name=Fixture
    Exec=$out/bin/fixture %U
    MimeType=x-scheme-handler/fixture;
    EOF
  '';
in
ttyDesktopTest {
  name = "electron-app-on-a-tty";
  script = ./electron-app-on-a-tty.py;
  nix = {
    engine = "${self.packages.${system}.engine}";
    processes = "${pkgs.writeShellScript "processes" ''
      PATH=${pkgs.lib.makeBinPath [ pkgs.procps pkgs.gawk ]}:$PATH
      ${builtins.readFile ./electron-app-on-a-tty.processes.bash}
    ''}";
    electron = "${pkgs.electron}";
    fixture = "${fixture}";
    wl-clipboard = "${pkgs.wl-clipboard}";
  };
  extraPythonPackages = python: [ python.pillow ];
  desktop = "manganese";
  config = ./electron-app-on-a-tty.domicile.json;
  environment.RUST_LOG = "domicile_compositor=debug";
  machine = {
    # Electron apps read the theme from the settings portal, as on any
    # desktop with Domicile's portal.
    xdg.portal.enable = true;
    environment.systemPackages = [ fixture ];
  };
}

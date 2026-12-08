# `distro/nix/without-electron.nix` on a package laid out as an Electron app:
# Electron's binary and the files beside it go, the app's resources, its
# wrapper and its desktop entry stay, and nothing names the original.
{ pkgs, ... }:
let
  withoutElectron = import ../../nix/without-electron.nix { inherit pkgs; };
  # Electron's binary names its own directory, as a compiled RPATH would.
  app = resources: pkgs.runCommand "electron-app" { } ''
    mkdir -p $out/lib/app/locales $out/bin $out/share/applications
    printf 'ELF\0%s/lib/app\0' "$out" >$out/lib/app/app
    chmod +x $out/lib/app/app
    echo ffmpeg >$out/lib/app/libffmpeg.so
    echo en-US >$out/lib/app/locales/en-US.pak
    ${pkgs.lib.optionalString resources ''
      mkdir -p $out/lib/app/resources $out/lib/app/launcher
      echo asar >$out/lib/app/resources/app.asar
      echo '#!/bin/sh' >$out/lib/app/launcher/app
    ''}
    printf '#!/bin/sh\nexec %s/lib/app/app "$@"\n' "$out" >$out/bin/app
    chmod +x $out/bin/app
    ln -s $out/lib/app/app $out/bin/app-link
    printf '[Desktop Entry]\nExec=app\n' >$out/share/applications/app.desktop
  '';
  original = app true;
  copy = withoutElectron { package = original; program = "lib/app/app"; keep = [ "launcher" ]; };
  # A package with no app beside its Electron isn't one to strip. The failed
  # build's log names the original, which the copy may not refer to.
  noApp = pkgs.testers.testBuildFailure
    ((withoutElectron { package = app false; program = "lib/app/app"; }).overrideAttrs { disallowedReferences = [ ]; });
in
pkgs.runCommand "without-electron" { } ''
  fail() { echo "FAIL: $*" >&2; exit 1; }
  [ -e ${copy}/lib/app/resources/app.asar ] || fail "the app's resources went"
  [ -e ${copy}/lib/app/launcher/app ] || fail "a kept directory went"
  [ -e ${copy}/share/applications/app.desktop ] || fail "the desktop entry went"
  [ ! -e ${copy}/lib/app/libffmpeg.so ] || fail "Electron's library stayed"
  [ ! -e ${copy}/lib/app/locales ] || fail "Electron's locales stayed"
  ! ${copy}/lib/app/app 2>err || fail "the stand-in for Electron ran"
  grep -q "runs on Domicile's engine" err || fail "the stand-in didn't say why: $(cat err)"
  grep -qF ${copy}/lib/app/app ${copy}/bin/app || fail "the wrapper still names the original"
  [ "$(readlink ${copy}/bin/app-link)" = ${copy}/lib/app/app ] || fail "a link still names the original"
  [ "${builtins.toString (builtins.stringLength original.outPath)}" = "${builtins.toString (builtins.stringLength copy.outPath)}" ] \
    || fail "the copy's path isn't as long as the original's"
  grep -q 'no resources/app.asar or resources/app beside lib/app/app' ${noApp}/testBuildFailure.log \
    || fail "a package with no app wasn't refused: $(cat ${noApp}/testBuildFailure.log)"
  touch $out
''

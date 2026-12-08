# An Electron app's package without the Electron it bundles, for a desktop
# that runs it on Domicile's engine (`electron.apps`, see
# docs/architecture/ELECTRON-APPS.md): the same package less Electron's
# binary and files beside it, so installing it costs the app alone.
#
#   (domicile.lib.withoutElectron pkgs) {
#     package = pkgs.slack;
#     # Electron's binary, beside the app's `resources/`.
#     program = "lib/slack/slack";
#   }
#
# The binary becomes a script that says the app runs on Domicile only. Every
# other file stays: the wrappers, the desktop entries, the icons, and in
# Electron's directory `resources/` and whatever `keep` names (VSCodium's
# `bin/` launcher). The copy keeps the package's name, so its store path is as
# long as the original's, and every mention of the original, in scripts and
# binaries alike, is rewritten in place to the copy.
{ pkgs }:
{ package, program, keep ? [ ] }:
let
  inherit (pkgs) lib;
  kept = [ "resources" ] ++ keep;
in
pkgs.runCommand package.name
  {
    # The original, Electron and all, must not ride along.
    disallowedReferences = [ package ];
    passthru = { original = package; };
    meta = package.meta // {
      description = "${package.meta.description or package.name}, without Electron: runs on Domicile's engine only";
    };
  } ''
  cp -a ${package} $out
  chmod -R u+w $out
  dir=$out/$(dirname ${lib.escapeShellArg program})
  if [ ! -e "$dir/resources/app.asar" ] && [ ! -d "$dir/resources/app" ]; then
    echo "no resources/app.asar or resources/app beside ${program}" >&2
    exit 1
  fi
  find "$dir" -mindepth 1 -maxdepth 1 \
    ${lib.concatMapStringsSep " " (name: "-not -name ${lib.escapeShellArg name}") kept} \
    -exec rm -rf {} +
  cat >$out/${lib.escapeShellArg program} <<'EOF'
  #!/bin/sh
  echo "${package.name} has no Electron here: it runs on Domicile's engine (electron.apps in the desk config)" >&2
  exit 1
  EOF
  chmod +x $out/${lib.escapeShellArg program}
  # Same-length paths, so a binary's strings are rewritten in place.
  grep -rlF ${package} $out | while IFS= read -r file; do
    sed -i "s|${package}|$out|g" "$file"
  done
  find $out -type l | while IFS= read -r link; do
    target=$(readlink "$link")
    case "$target" in
      ${package}*) ln -sfn "$out''${target#${package}}" "$link" ;;
    esac
  done
''

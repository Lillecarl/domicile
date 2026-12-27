# xdg-utils without Perl, for Electron apps: their host asks `xdg-mime` and
# `xdg-settings` for link handlers, and its `wl-copy` runs `xdg-mime`.
#
# Perl is only for `xdg-screensaver`, left out here, and `mimetype`, which
# `xdg-mime query filetype` tries before `file`. Copied rather than built, so
# an install takes it from nixpkgs' cache.
{ pkgs }:
pkgs.runCommand "domicile-xdg-utils" {
  nativeBuildInputs = [ pkgs.removeReferencesTo ];
  disallowedRequisites = [ pkgs.perl ];
  meta = {
    description = "xdg-utils without what needs Perl";
    platforms = pkgs.lib.platforms.linux;
  };
} ''
  mkdir -p "$out/bin"
  for program in ${pkgs.xdg-utils}/bin/*; do
    if [ "$(basename "$program")" != xdg-screensaver ]; then
      cp "$program" "$out/bin"
    fi
  done
  chmod -R u+w "$out"
  # They run each other by store path.
  substituteInPlace "$out"/bin/* --replace-quiet ${pkgs.xdg-utils} "$out"
  remove-references-to -t ${pkgs.perlPackages.FileMimeInfo} "$out/bin/xdg-mime"
''

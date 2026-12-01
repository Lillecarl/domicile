# `nix run github:cprussin/domicile/<ref>#site-preview`: `scripts/preview.sh`
# on <ref>'s source, which builds the site and serves it on
# http://localhost:3000 (`PORT`).
{ pkgs, self, bunAsNode }:
pkgs.writeShellApplication {
  name = "site-preview";
  runtimeInputs = [ pkgs.bun bunAsNode pkgs.coreutils ];
  text = ''
    export SITE_SOURCE=${self}
  '' + builtins.readFile ./scripts/preview.sh;
}

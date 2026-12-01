# `bin/npm-claim.sh` and `bin/npm-claim-cleanup.sh` with the tools they run,
# for `nix run`.
{ pkgs }:
pkgs.lib.genAttrs [ "npm-claim" "npm-claim-cleanup" ] (name:
  pkgs.writeShellApplication {
    inherit name;
    # npm: bun has no `dist-tag` or `unpublish`.
    runtimeInputs = [ pkgs.nodejs_24 pkgs.jq ];
    # The scripts source it beside them when run from the tree.
    text = "NPM_OTP_LIB=${./bin/npm-otp.sh}\n" + builtins.readFile ./bin/${name}.sh;
  })

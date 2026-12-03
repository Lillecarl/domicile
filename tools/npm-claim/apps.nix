# `bin/npm-claim.sh`, `npm-claim-cleanup.sh` and `npm-trust-env.sh` with the
# tools they run, for `nix run`.
{ pkgs }:
let
  inherit (pkgs) lib;
  # The names of the packages publish-packages.sh publishes, for
  # `npm-trust-env` with none given: the store has no tree to read them from.
  published = lib.pipe ../../.github/scripts/published-packages [
    builtins.readFile
    (lib.splitString "\n")
    (builtins.filter (line: line != "" && !(lib.hasPrefix "#" line)))
    (map (dir: (builtins.fromJSON (builtins.readFile ../../${dir}/package.json)).name))
  ];
in
lib.genAttrs [ "npm-claim" "npm-claim-cleanup" "npm-trust-env" ] (name:
  pkgs.writeShellApplication {
    inherit name;
    # npm: bun has no `dist-tag`, `unpublish` or `trust`. npm 11.10 is the
    # first with `trust`.
    runtimeInputs = [ pkgs.nodejs_latest pkgs.jq ];
    # The scripts source it beside them when run from the tree.
    text = ''
      NPM_OTP_LIB=${./bin/npm-otp.sh}
      export NPM_TRUST_PACKAGES=${lib.escapeShellArg (lib.concatStringsSep " " published)}
    '' + builtins.readFile ./bin/${name}.sh;
  })

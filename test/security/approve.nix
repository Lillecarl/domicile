# `nix run github:cprussin/domicile#approve -- <pull request>`: signs a
# security gate approval of its head (README.md). It shows what the gate finds
# by running this flake's gate checks, with this flake's policy, on the pull
# request's commits itself. `scripts/approve.sh` runs the same from a
# checkout.
{ pkgs, self }:
let
  root = ../..;
  # zod, the gate's one dependency, as bun.lock pins it: the rest of the
  # workspace's modules would make approve install them all.
  zodPin = builtins.head (builtins.filter builtins.isList (builtins.split
    "\"zod\": \\[\"zod@([^\"]+)\", \"\", \\{}, \"([^\"]+)\"]"
    (builtins.readFile (root + "/bun.lock"))));
  zod = pkgs.fetchurl {
    url = "https://registry.npmjs.org/zod/-/zod-${builtins.elemAt zodPin 0}.tgz";
    hash = builtins.elemAt zodPin 1;
  };
  findings = pkgs.stdenv.mkDerivation {
    pname = "domicile-gate-findings";
    version = "0.0.0";
    src = pkgs.lib.fileset.toSource {
      inherit root;
      fileset = ./src;
    };
    nativeBuildInputs = [ pkgs.bun pkgs.makeWrapper ];
    dontConfigure = true;
    # The gate's checks and zod in one file.
    buildPhase = ''
      runHook preBuild
      export HOME="$TMPDIR"
      chmod -R u+w .
      mkdir -p node_modules/zod
      tar -xzf ${zod} -C node_modules/zod --strip-components=1
      bun build test/security/src/findings.ts --target bun --outfile findings.js
      runHook postBuild
    '';
    installPhase = ''
      runHook preInstall
      install -D findings.js "$out/lib/findings.js"
      makeWrapper ${pkgs.bun}/bin/bun "$out/bin/gate-findings" \
        --add-flags "$out/lib/findings.js --checkout ${self}"
      runHook postInstall
    '';
  };
in
pkgs.writeShellApplication {
  name = "approve";
  runtimeInputs = [ pkgs.gh pkgs.git pkgs.gnupg pkgs.gnused pkgs.jq pkgs.less ];
  text = ''
    export DOMICILE_GATE_FINDINGS=${findings}/bin/gate-findings
  '' + builtins.readFile ./scripts/approve.sh;
}

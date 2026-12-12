# `nix run github:cprussin/domicile#approve -- <pull request>`: signs a
# security gate approval of its head (README.md). It shows what the gate finds
# by running this flake's gate checks, with this flake's policy, on the pull
# request's commits itself. `scripts/approve.sh` runs the same from a
# checkout.
{ pkgs, self }:
let
  root = ../..;
  # The gate's dependencies, as bun.lock pins them: the rest of the
  # workspace's modules would make approve install them all. oxc's parser comes
  # with only its binding for this system, and the grammars without their
  # install scripts, as the gate loads only their .wasm files.
  gateModules = [
    "zod"
    "oxc-parser"
    "@oxc-project/types"
    "@oxc-parser/binding-linux-x64-gnu"
    "web-tree-sitter"
    "tree-sitter-rust"
    "tree-sitter-cpp"
  ];
  # Each module's one entry in bun.lock: a whole line, at the indent of its
  # `packages`, whose version is only a version's characters, so a comment or
  # a version with `/` in it can't steer the URL. Exactly one, or it fails.
  fetchModule = name:
    let
      quoted = pkgs.lib.escapeRegex name;
      lines = builtins.filter builtins.isString
        (builtins.split "\n" (builtins.readFile (root + "/bun.lock")));
      pins = builtins.filter (pin: pin != null) (map (builtins.match
        "    \"${quoted}\": \\[\"${quoted}@([0-9A-Za-z.+-]+)\", \"\", .*\"(sha512-[A-Za-z0-9+/]+=*)\"],?")
        lines);
      pin =
        if builtins.length pins == 1 then builtins.head pins
        else throw "bun.lock has ${toString (builtins.length pins)} entries for ${name}, not one";
      version = builtins.elemAt pin 0;
      file = builtins.baseNameOf name;
    in
    {
      inherit name;
      tarball = pkgs.fetchurl {
        url = "https://registry.npmjs.org/${name}/-/${file}-${version}.tgz";
        hash = builtins.elemAt pin 1;
      };
    };
  findings = pkgs.stdenv.mkDerivation {
    pname = "domicile-gate-findings";
    version = "0.0.0";
    src = pkgs.lib.fileset.toSource {
      inherit root;
      # The policy schema lives in the SDK, the engine layer's generator in
      # its codegen, and the lists of built-in modules in the sandbox; the
      # checks import them by path.
      fileset = pkgs.lib.fileset.unions [
        ./src
        ../../platform/sdk/core/src/policy-schema.ts
        ../../platform/sdk/core/codegen/generate-engine-layer.ts
        ../../platform/core/sandbox/src/builtin-modules.ts
      ];
    };
    nativeBuildInputs = [ pkgs.makeWrapper ];
    dontConfigure = true;
    dontBuild = true;
    # The gate's checks as they are, beside their modules: the grammars and
    # oxc's binding load at run time, so nothing is bundled.
    installPhase = ''
      runHook preInstall
      mkdir -p "$out/lib"
      cp -r tools platform "$out/lib/"
      ${pkgs.lib.concatMapStrings (module: ''
        mkdir -p "$out/lib/node_modules/${module.name}"
        tar -xzf ${module.tarball} -C "$out/lib/node_modules/${module.name}" --strip-components=1
      '') (map fetchModule gateModules)}
      makeWrapper ${pkgs.bun}/bin/bun "$out/bin/gate-findings" \
        --add-flags "$out/lib/tools/security-gate/src/findings.ts --checkout ${self}"
      runHook postInstall
    '';
  };
in
pkgs.writeShellApplication {
  name = "approve";
  runtimeInputs = [ pkgs.gh pkgs.git pkgs.gnupg pkgs.gnused pkgs.jq pkgs.less ];
  text = ''
    export DOMICILE_GATE_FINDINGS=${findings}/bin/gate-findings
    DOMICILE_AUTH_LIB=${root + "/tools/auth/lib/auth.sh"}
  '' + builtins.readFile ./scripts/approve.sh;
}

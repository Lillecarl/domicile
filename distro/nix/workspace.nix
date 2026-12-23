# The bun workspace, for derivations that build it: its modules, installed from
# tarballs Nix fetched because a build has no network, and `configure`, which
# puts them in place.
{ pkgs }:
let
  root = ../..;

  # The directories the root `package.json`'s `workspaces` globs name that
  # hold a package. A `*` stands for one directory, as in bun.
  workspaceDirs =
    let
      expand = dir: segments:
        if segments == [ ] then [ dir ]
        else
          let
            segment = builtins.head segments;
            rest = builtins.tail segments;
            children = builtins.attrNames (pkgs.lib.filterAttrs
              (_: type: type == "directory") (builtins.readDir dir));
          in
          if segment == "*" then
            pkgs.lib.concatMap (child: expand (dir + "/${child}") rest) children
          else if builtins.pathExists (dir + "/${segment}") then
            expand (dir + "/${segment}") rest
          else [ ];
    in
    builtins.filter (dir: builtins.pathExists (dir + "/package.json"))
      (pkgs.lib.concatMap (glob: expand root (pkgs.lib.splitString "/" glob))
        (builtins.fromJSON (builtins.readFile (root + "/package.json"))).workspaces);

  # The workspace's manifests, lockfile and patches: all `bun install` reads, so
  # editing source does not refetch the modules.
  manifests = pkgs.lib.fileset.toSource {
    inherit root;
    fileset = pkgs.lib.fileset.unions
      ([ (root + "/package.json") (root + "/bun.lock") (root + "/bunfig.toml") (root + "/patches") ]
        ++ map (dir: dir + "/package.json") workspaceDirs);
  };

  # The tarball of each npm package in `bun.lock`, laid out as npm's registry
  # serves them. Nix checks each against the lockfile's own integrity hash, so
  # there is no other hash to update when the lockfile changes.
  tarballs =
    let
      inherit (pkgs) lib;

      # Each package is one line, `"path": ["name@version", "registry", {info},
      # "integrity"],`, with trailing commas that `fromJSON` refuses.
      section = lib.last (lib.splitString "\n  \"packages\": {\n" (builtins.readFile (root + "/bun.lock")));
      parse = line: builtins.fromJSON
        "{${lib.removeSuffix "," (builtins.replaceStrings [ ", ]" ", }" ] [ " ]" " }" ] line)}}";
      entries = lib.concatMap (line: lib.attrValues (parse line))
        (lib.filter (lib.hasPrefix "    \"") (lib.splitString "\n" section));

      # A workspace package's entry is only its name and path.
      isFetched = entry: lib.length entry > 1;
      # bun skips a package for another platform.
      runsHere = entry:
        let
          info = lib.elemAt entry 2;
          inherit (pkgs.stdenv.hostPlatform.node) arch platform;
        in
        lib.elem platform (lib.toList (info.os or platform))
        && lib.elem arch (lib.toList (info.cpu or arch));

      tarball = entry:
        let
          spec = lib.head entry;
          parts = builtins.match "(.+)@([^@]+)" spec;
          name = lib.head parts;
          path = "${name}/-/${baseNameOf name}-${lib.last parts}.tgz";
        in
        if lib.elemAt entry 1 != "" then
          throw "bun.lock takes ${spec} from outside npm's registry, which distro/nix/workspace.nix can't fetch"
        else
          lib.nameValuePair path (pkgs.fetchurl {
            url = "https://registry.npmjs.org/${path}";
            hash = lib.last entry;
          });
    in
    pkgs.linkFarm "domicile-npm-tarballs" (lib.listToAttrs
      (map tarball (lib.filter runsHere (lib.filter isFetched entries))));

  # Points `bun install` at `tarballs`, served on the build's own loopback.
  serveTarballs = ''
    ${pkgs.lib.getExe pkgs.darkhttpd} ${tarballs} --addr 127.0.0.1 --port 4873 --daemon
    export BUN_CONFIG_REGISTRY=http://127.0.0.1:4873/
  '';

  # `distro/shell-workspace.sh` and the script it lists manifests with.
  shellWorkspaceScripts = pkgs.lib.fileset.toSource {
    root = ../.;
    fileset = pkgs.lib.fileset.unions [
      ../shell-workspace.sh
      ../workspace-manifests.sh
    ];
  };
in
rec {
  # bun named `node`, so the tools whose scripts start `#!/usr/bin/env node`
  # (vite, tsc, next) run on bun. `patchShebangs` points them here.
  bunAsNode = pkgs.runCommand "bun-as-node" { } ''
    mkdir -p "$out/bin"
    ln -s ${pkgs.bun}/bin/bun "$out/bin/node"
  '';

  # What `bun install` installs. Install scripts are skipped so the result is
  # reproducible.
  nodeModules = pkgs.stdenv.mkDerivation {
    pname = "domicile-node-modules";
    version = "0.0.0";
    src = manifests;
    nativeBuildInputs = [ pkgs.bun ];
    dontConfigure = true;
    buildPhase = ''
      runHook preBuild
      export HOME="$TMPDIR"
      ${serveTarballs}
      bun install --frozen-lockfile --ignore-scripts --no-progress
      runHook postBuild
    '';
    # Copy every `node_modules`, root and per package, at its original depth.
    # Some tools (`panda`, `tsc`) live only in per-package trees, and the
    # relative symlinks inside resolve only at the same depth.
    installPhase = ''
      runHook preInstall
      rm -rf node_modules/.cache
      # Keep the output reproducible. `bun install` sometimes links an extra
      # `.bin` entry inside its internal store (about one run in six).
      # Nothing uses those directories, so drop them.
      find node_modules/.bun -mindepth 3 -maxdepth 3 \
        -type d -path '*/node_modules/.bin' -exec rm -rf {} +
      mkdir -p "$out"
      cp -a node_modules "$out/node_modules"
      find . -path ./node_modules -prune -o -type d -name node_modules -prune -print |
        while IFS= read -r tree; do
          mkdir -p "$out/$(dirname "$tree")"
          cp -a "$tree" "$out/$tree"
        done
      runHook postInstall
    '';
    dontFixup = true;
  };

  # The production modules the shell builder runs with, from
  # `distro/shell-workspace.sh modules`.
  shellModules = pkgs.stdenv.mkDerivation {
    pname = "domicile-shell-modules";
    version = "0.0.0";
    src = manifests;
    nativeBuildInputs = [ pkgs.bun ];
    dontConfigure = true;
    dontBuild = true;
    installPhase = ''
      runHook preInstall
      export HOME="$TMPDIR"
      ${serveTarballs}
      bash ${shellWorkspaceScripts}/shell-workspace.sh modules ${pkgs.bun}/bin/bun "$PWD" "$out"
      rm -rf "$out/node_modules/.cache"
      # As in `nodeModules`.
      find "$out/node_modules/.bun" -mindepth 3 -maxdepth 3 \
        -type d -path '*/node_modules/.bin' -exec rm -rf {} +
      runHook postInstall
    '';
    dontFixup = true;
  };

  # Puts `nodeModules` in place in a checkout, as `bun install` would, so
  # turbo can build it: writable modules, patched shebangs and turbo's
  # writable directories. The `configurePhase` of a derivation that builds
  # the workspace.
  configure = ''
    runHook preConfigure
    cp -a "${nodeModules}/node_modules" node_modules
    mapfile -t trees < <(cd "${nodeModules}" &&
      find . -path ./node_modules -prune -o -type d -name node_modules -prune -print)
    for tree in "''${trees[@]}"; do
      cp -a "${nodeModules}/$tree" "$tree"
    done
    chmod -R u+w node_modules "''${trees[@]}"
    # The sandbox has no `/usr/bin/env`, so `#!/usr/bin/env node` shims fail
    # with `bad interpreter`. Point them at `bunAsNode`.
    patchShebangs node_modules "''${trees[@]}"
    export HOME="$TMPDIR"
    # Stops `//#build:install-modules` from running `bun install`; there is no
    # network, and the modules are already in place.
    export CI=1
    # turbo writes a cache and telemetry state; only $TMPDIR is writable.
    export TURBO_CACHE_DIR="$TMPDIR/turbo"
    export TURBO_TELEMETRY_DISABLED=1
    runHook postConfigure
  '';
}

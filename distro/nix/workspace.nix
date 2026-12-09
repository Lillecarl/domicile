# The bun workspace, for derivations that build it: its modules, fetched as
# fixed-output derivations because a build has no network, and `configure`,
# which puts them in place.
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

  # Everything `bun install` fetches, as one fixed-output derivation. Install
  # scripts are skipped so the result is reproducible.
  #
  # Update `outputHash` whenever `bun.lock` changes (renovate-fixup.sh does on
  # Renovate's pull requests). A stale hash fails only on a store that has not
  # built this path before; elsewhere nix silently reuses the old modules. CI
  # (`.github/workflows/nix-build.yml`) builds on a cold store and catches it.
  nodeModules = pkgs.stdenv.mkDerivation {
    pname = "domicile-node-modules";
    version = "0.0.0";
    src = manifests;
    nativeBuildInputs = [ pkgs.bun ];
    dontConfigure = true;
    buildPhase = ''
      runHook preBuild
      export HOME="$TMPDIR"
      bun install --frozen-lockfile --ignore-scripts --no-progress
      runHook postBuild
    '';
    # Copy every `node_modules`, root and per package, at its original depth.
    # Some tools (`panda`, `tsc`) live only in per-package trees, and the
    # relative symlinks inside resolve only at the same depth.
    installPhase = ''
      runHook preInstall
      rm -rf node_modules/.cache
      # Keep the output hash stable. `bun install` sometimes links an extra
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
    outputHashMode = "recursive";
    outputHashAlgo = "sha256";
    outputHash = "sha256-+zO+V2deUNKkRP/dy1KC5o+h2XimBuG0Yv2kZ1odKEE=";
  };

  # The production modules the shell builder runs with, from
  # `distro/shell-workspace.sh modules`. A fixed-output derivation like
  # `nodeModules`, and its `outputHash` goes stale with the same changes.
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
      bash ${shellWorkspaceScripts}/shell-workspace.sh modules ${pkgs.bun}/bin/bun "$PWD" "$out"
      rm -rf "$out/node_modules/.cache"
      # As in `nodeModules`.
      find "$out/node_modules/.bun" -mindepth 3 -maxdepth 3 \
        -type d -path '*/node_modules/.bin' -exec rm -rf {} +
      runHook postInstall
    '';
    dontFixup = true;
    outputHashMode = "recursive";
    outputHashAlgo = "sha256";
    outputHash = "sha256-Qf5ru/4atWVDxqA547SZy0FnAPrSI8wekdAVaJ5Mne8=";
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

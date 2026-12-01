# What cargo reads: the workspace, and the engine's headers, which
# `domicile-compositor`'s build script generates its side of the ABI from
# (`domicile_engine_abi::HEADERS`). `extra` adds other files, such as the
# scripts a build runs. The crates' own `.nix` files are left out, so editing
# one rebuilds only what it builds.
{ pkgs, extra ? [ ] }:
let
  root = ../..;
  # Every crate in the cargo workspace, by its directory.
  crates = (builtins.fromTOML (builtins.readFile (root + "/Cargo.toml"))).workspace.members;
in
pkgs.lib.fileset.toSource {
  inherit root;
  fileset = pkgs.lib.fileset.difference
    (pkgs.lib.fileset.unions ([
      (root + "/Cargo.toml")
      (root + "/Cargo.lock")
      (root + "/platform/core/engine/src/components/domicile/engine/domicile_engine.h")
      (root + "/platform/core/engine/src/components/domicile/engine/domicile_engine_spike.h")
    ]
    ++ map (dir: root + "/${dir}") crates
    ++ extra))
    (pkgs.lib.fileset.fileFilter (file: file.hasExt "nix") root);
}

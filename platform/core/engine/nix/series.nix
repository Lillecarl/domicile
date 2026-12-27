/**
  The files of `platform/core/engine` that an engine build reads, as one store
  path: domicile's own sources, its patches, Node's patches and the crate list.

  A list of what goes in, because the directory also holds what a checkout
  leaves there (`node_modules`, `.turbo`), and each such file would give the
  same engine another hash.
*/
{ lib }:
lib.fileset.toSource {
  root = ../.;
  fileset = lib.fileset.unions [
    ../crates/CRATES
    ../node/patches
    ../patches
    ../src
  ];
}

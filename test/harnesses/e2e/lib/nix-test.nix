# A package's nix test, such as a NixOS VM test in `tests/vm/<name>.nix`,
# built against this checkout's flake. Run by `run_nix_test` and
# `run_vm_test` in `nix-test.sh`.
#
# The test is a function of `{ pkgs, nixpkgs, self, system }`, as
# tools/benchmarks/desktops.nix is: `self` is the flake, `pkgs` its nixpkgs.
{ root, test }:
let
  self = builtins.getFlake "git+file://${root}";
  system = builtins.currentSystem;
in
import (/. + test) {
  inherit self system;
  inherit (self.inputs) nixpkgs;
  pkgs = self.legacyPackages.${system};
}

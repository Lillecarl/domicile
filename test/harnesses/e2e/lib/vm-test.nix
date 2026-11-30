# A package's NixOS VM test, `tests/vm/<name>.nix`, built against this
# checkout's flake. Run by `run_vm_test` in `vm-test.sh`.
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

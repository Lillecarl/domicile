# A package's nix test, such as a NixOS VM test in `tests/vm/<name>.nix`,
# built against this checkout's flake. Run by `run_nix_test` and
# `run_vm_test` in `nix-test.sh`.
#
# The test is a function of `{ pkgs, nixpkgs, self, system, ttyDesktopTest }`,
# as tools/benchmarks/desktops.nix is: `self` is the flake, `pkgs` its
# nixpkgs, and `ttyDesktopTest` builds a VM test of a desktop on a tty (see
# `tty-desktop-test.nix`).
{ root, test }:
let
  self = builtins.getFlake "git+file://${root}";
  system = builtins.currentSystem;
  pkgs = self.legacyPackages.${system};
in
import (/. + test) {
  inherit self system pkgs;
  inherit (self.inputs) nixpkgs;
  ttyDesktopTest = import ./tty-desktop-test.nix { inherit pkgs self system; };
}

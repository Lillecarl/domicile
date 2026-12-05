# examples/nixos, which the install docs link: its system and home
# modules evaluate with this flake as `domicile`. Evaluation builds no
# system.
{ pkgs, nixpkgs, self, system, ... }:
let
  machine = nixpkgs.lib.nixosSystem {
    inherit system;
    specialArgs.domicile = self;
    modules = [
      ../../../examples/nixos/configuration.nix
      {
        # Stands in for the machine's hardware-configuration.nix.
        boot.loader.grub.enable = false;
        fileSystems."/" = {
          device = "nodev";
          fsType = "tmpfs";
        };
      }
    ];
  };
  home = pkgs.lib.evalModules {
    modules = [
      (import ./home-manager-stub.nix)
      ({ lib, ... }: { options.home.stateVersion = lib.mkOption { type = lib.types.str; }; })
      ../../../examples/nixos/home.nix
    ];
    specialArgs = { inherit pkgs; domicile = self; };
  };
in
pkgs.runCommandLocal "nixos-example-evaluates" { } ''
  echo ${builtins.unsafeDiscardStringContext machine.config.system.build.toplevel.drvPath}
  echo ${builtins.unsafeDiscardStringContext home.config.xdg.configFile."domicile/domicile.json".source}
  touch "$out"
''

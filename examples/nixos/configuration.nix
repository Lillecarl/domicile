{ domicile, ... }:
{
  imports = [ domicile.nixosModules.default ];

  programs.domicile.enable = true;
  services.displayManager.defaultSession = "domicile";
  services.displayManager.gdm.enable = true;

  # Download Domicile from its binary cache instead of building it.
  nix.settings = {
    substituters = [ "https://packages.domicile-desktop.com/nix" ];
    trusted-public-keys = [ "packages.domicile-desktop.com-2:+TorPPTN/N/cgo1D2/+67rXvOw9VcJXx0Uw3kWaIAqo=" ];
  };

  users.users.you = {
    isNormalUser = true;
    extraGroups = [ "domicile" ];
  };

  system.stateVersion = "25.11";
}

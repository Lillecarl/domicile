# The home-manager options Domicile's modules set, for evaluating a home
# module without home-manager. It stubs the few options the module sets outside
# its namespace, instead of adding home-manager as an input. `xdg.mimeApps` is
# left out so that setting it is an evaluation error.
{ lib, ... }: {
  options = {
    home.packages = lib.mkOption {
      type = lib.types.listOf lib.types.package;
      default = [ ];
    };
    xdg.configFile = lib.mkOption {
      type = lib.types.attrsOf (lib.types.submodule {
        options.source = lib.mkOption { type = lib.types.path; };
      });
      default = { };
    };
    # Where a removed option names its replacement.
    assertions = lib.mkOption {
      type = lib.types.listOf lib.types.unspecified;
      default = [ ];
    };
    warnings = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
    };
    xdg.portal.extraPortals = lib.mkOption {
      type = lib.types.listOf lib.types.package;
      default = [ ];
    };
    xdg.portal.configPackages = lib.mkOption {
      type = lib.types.listOf lib.types.package;
      default = [ ];
    };
    xdg.desktopEntries = lib.mkOption {
      type = lib.types.attrsOf lib.types.attrs;
      default = { };
    };
  };
}

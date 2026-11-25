# The service that runs this fork's incremental builds (nix/local-build.nix)
# as one fixed user, so the trees under /srv/domicile-engine have one owner.
# Nix builds cannot change user themselves: they run with no_new_privs.
#
# Moving an existing tree over, once, as root:
#
#   chown -R domicile-build:domicile-build /srv/domicile-engine
#
# chown keeps mtimes, so ninja and cargo stay incremental.
{ config, lib, ... }:
let
  cfg = config.services.domicile-build-runner;
in
{
  options.services.domicile-build-runner = {
    enable = lib.mkEnableOption "the runner of the domicile fork's incremental builds";
    package = lib.mkOption {
      type = lib.types.package;
      description = "domicile-build-runner, from nix/local-build.nix (`runner`).";
    };
    users = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      description = "People who may touch files in /srv/domicile-engine, such as allow-full-build.";
    };
  };

  config = lib.mkIf cfg.enable {
    users.users.domicile-build = {
      isSystemUser = true;
      group = "domicile-build";
      home = "/srv/domicile-engine";
    };
    users.groups.domicile-build.members = cfg.users;

    # What nix/local-build.nix's derivations require, so they build here.
    nix.settings.system-features = [ "domicile-build-runner" ];

    systemd.tmpfiles.rules = [ "d /srv/domicile-engine 2775 domicile-build domicile-build -" ];

    systemd.services.domicile-build-runner = {
      description = "Runner of the domicile fork's incremental builds";
      wantedBy = [ "multi-user.target" ];
      after = [ "network-online.target" ];
      wants = [ "network-online.target" ];
      # A restart would kill a job, and an engine build can run for hours.
      restartIfChanged = false;
      serviceConfig = {
        User = "domicile-build";
        Group = "domicile-build";
        ExecStart = "${cfg.package}/bin/domicile-build-runner serve";
        RuntimeDirectory = "domicile-build";
        RuntimeDirectoryMode = "0755";
        # Group-writable files, for the people in `users`.
        UMask = "0002";
        Restart = "on-failure";
        # Jobs run to their end, also when the service stops.
        KillMode = "process";
      };
    };
  };
}

# NixOS module for the machine-level parts of a Domicile desk.
#
# `distro/nix/home-manager.nix` configures the desk itself. This module
# provides the `domicile` login session and its user units, the PAM service
# the lock uses, UPower for the battery, portal routing, rtkit, and the
# `domicile` group whose sessions may raise the engine's frame threads. See
# docs/RUNNING-A-DESKTOP.md#on-nixos.
#
# The session runs whichever shell the config names. The module sets no
# default session and enables no display manager; set
# `services.displayManager.defaultSession = "domicile"` for that.
#
# Curried so `domicilePackages` can supply this flake's package defaults.
{domicilePackages}: {
  lib,
  pkgs,
  config,
  ...
}: let
  cfg = config.programs.domicile;

  # The rules files the options turn on, each by its name.
  phoneRules = let
    inherit (cfg.lockRules) phone;
    rule = name: lib.nameValuePair name (builtins.readFile (../polkit + "/${name}"));
  in
    lib.listToAttrs (
      lib.optional phone.calls (rule "phone-calls.rules")
      ++ lib.optional phone.callAudio (rule "phone-call-audio.rules")
      ++ lib.optional phone.sensors (rule "phone-sensors.rules")
      ++ lib.optional (phone.feedbackApps != []) (lib.nameValuePair "phone-feedback.rules"
        (lib.replaceStrings ["@apps@"] [(toString phone.feedbackApps)]
          (builtins.readFile ../polkit/phone-feedback.rules)))
    );
in {
  imports = [
    (lib.mkRemovedOptionModule ["programs" "domicile" "desktops"] ''
      There is one session, `domicile`, which runs the shell the config names:
      set `"shell"` in ~/.config/domicile/domicile.json (`programs.domicile.shell`
      in the home-manager module) instead.
    '')
  ];

  options.programs.domicile = {
    enable = lib.mkEnableOption "the `domicile` login session, and the PAM service a desk's lock opens through";

    package = lib.mkOption {
      description = ''
        The package providing the `domicile` session, Domicile's portal
        backend and its routing.
      '';
      type = lib.types.package;
      default = domicilePackages.domicile;
      defaultText = lib.literalExpression "domicile.packages.\${system}.domicile";
    };

    miracast = lib.mkOption {
      description = ''
        Whether to set up casting to Miracast TVs: open TCP port 7236, which
        a TV connects back to as a cast starts, and run Avahi, which finds TVs
        on the LAN.
      '';
      type = lib.types.bool;
      default = true;
    };

    lockRules = {
      users = lib.mkOption {
        description = ''
          The users whose locked desktops ask polkit's rules about a D-Bus
          call or match that Domicile itself would refuse. Empty asks for
          nobody.
        '';
        type = lib.types.listOf lib.types.str;
        default = [];
        example = ["alice"];
      };

      script = lib.mkOption {
        description = ''
          polkit rules, in JavaScript, for the actions
          `org.domicile.lock.dbus-call` and `org.domicile.lock.dbus-match`. What
          no rule answers `YES` stays refused. See docs/LOCK.md#polkit-rules.
        '';
        type = lib.types.lines;
        default = "";
        example = ''
          polkit.addRule(function(action, subject) {
            if (action.id == "org.domicile.lock.dbus-call" &&
                action.lookup("bus") == "system" &&
                action.lookup("destination") == "net.example.Light" &&
                action.lookup("interface") == "net.example.Light1" &&
                action.lookup("member") == "Set") {
              return polkit.Result.YES;
            }
          });
        '';
      };

      phone = {
        calls = lib.mkEnableOption "the polkit rule that lets a lock screen see, answer and end a modem's calls, through ModemManager";
        callAudio = lib.mkEnableOption "the polkit rule that lets a lock screen choose where a modem's call plays, through callaudiod";
        sensors = lib.mkEnableOption "the polkit rule that lets a lock screen feel an ear at the screen, through iio-sensor-proxy";
        feedbackApps = lib.mkOption {
          description = ''
            The app ids, as a shell gives them to feedbackd, that a polkit rule
            lets ring for a call and buzz for a cable on a lock screen. Empty
            allows none.
          '';
          type = lib.types.listOf (lib.types.strMatching "[A-Za-z0-9._-]+");
          default = [];
          example = ["net.example.Phone"];
        };
      };
    };
  };

  config = lib.mkIf cfg.enable {
    assertions = [
      {
        assertion = (cfg.lockRules.script == "" && phoneRules == {}) || cfg.lockRules.users != [];
        message = "programs.domicile.lockRules has no effect without programs.domicile.lockRules.users: name the users whose locked desktops ask its rules.";
      }
    ];

    security.polkit = lib.mkIf (cfg.lockRules.users != []) {
      enable = true;
      extraConfig = cfg.lockRules.script;
    };

    services.displayManager.sessionPackages = [cfg.package];

    # The compositor and the engine load the system's driver, from
    # /run/opengl-driver, with Domicile's own glibc. A driver built against a
    # newer glibc does not load, and the desktop would draw without the
    # graphics card. So the system build loads it the same way first, and
    # fails saying how to fix it. Local: it takes the whole package, which a
    # remote builder would be sent first for a second of work.
    system.checks = lib.mkIf config.hardware.graphics.enable [
      (pkgs.runCommandLocal "domicile-loads-the-graphics-driver" {} ''
        ${cfg.package}/libexec/domicile/graphics-probe \
          ${config.hardware.graphics.package}/lib/libEGL_mesa.so.0 \
          ${config.hardware.graphics.package}/lib/gbm/dri_gbm.so || {
          echo "Domicile cannot load this system's graphics driver, so it would draw" >&2
          echo "without the graphics card. This happens when Domicile is built from an" >&2
          echo "older nixpkgs than the system. Build it from yours: in your flake, set" >&2
          echo '  inputs.domicile.inputs.nixpkgs.follows = "nixpkgs";' >&2
          exit 1
        }
        touch "$out"
      '')
    ];

    # Installs `domicile-session.target`, which starts
    # `graphical-session.target` and so the portal.
    systemd.packages = [cfg.package];

    # The portal runs outside the desk and finds `domicile-mimeapps.list` only
    # on the system profile. It is read only when `XDG_CURRENT_DESKTOP` is
    # `domicile`.
    #
    # polkit reads actions and rules from the system profile too. A rules file
    # that does not parse is skipped alone, so each is its own.
    environment.systemPackages =
      [cfg.package]
      ++ lib.optionals (cfg.lockRules.users != []) ([
          (pkgs.writeTextDir
            "share/polkit-1/actions/org.domicile.lock.policy"
            (lib.replaceStrings
              ["@owners@"]
              [(lib.concatMapStringsSep " " (user: "unix-user:${user}") cfg.lockRules.users)]
              (builtins.readFile ../polkit/org.domicile.lock.policy)))
        ]
        ++ lib.mapAttrsToList
        (name: pkgs.writeTextDir "share/polkit-1/rules.d/50-domicile-${name}")
        phoneRules);

    # Read by `@domicile-desktop/system-battery`, so manganese's bar and lock
    # screen show the battery. NixOS enables it only for desktops that ask.
    services.upower.enable = lib.mkDefault true;

    # Raises the compositor's and the engine's frame threads for a user
    # outside the `domicile` group. See
    # docs/RUNNING-A-DESKTOP.md#thread-priorities.
    security.rtkit.enable = lib.mkDefault true;

    # The accessibility bus: screen readers, and `domicile accessibility`,
    # which agents read and drive native apps with. NixOS enables it only for
    # desktops that ask.
    services.gnome.at-spi2-core.enable = lib.mkDefault true;

    # `domicile-miracast`: the TV opens RTSP to this computer, and LAN TVs are
    # found over mDNS.
    networking.firewall.allowedTCPPorts = lib.mkIf cfg.miracast [7236];
    services.avahi.enable = lib.mkIf cfg.miracast (lib.mkDefault true);

    # The PAM service that unlocks a desk unless `lock.pam_service` names
    # another. Without it, a locked desk opens to nothing.
    security.pam.services.domicile = {};

    # The engine and compositor ask for nice -8 on the threads that draw and
    # present frames. The engine asks for SCHED_RR 8 on its realtime audio
    # threads, falling back to nice -10.
    # Without these limits each request goes to rtkit, which may refuse a
    # burst. Granted to a group, as NixOS's PipeWire and JACK modules do. Listed first (`mkBefore`) because a later pam_limits line for another
    # group overrides an earlier one, so a larger grant such as PipeWire's wins.
    users.groups.domicile = {};
    security.pam.loginLimits = lib.mkBefore [
      {
        domain = "@domicile";
        type = "-";
        item = "nice";
        value = -10;
      }
      {
        domain = "@domicile";
        type = "-";
        item = "rtprio";
        value = 8;
      }
    ];

    # Takes effect only when `xdg.portal.enable` is set. Domicile is the only
    # backend; `domicile-portals.conf` sends `Secret` to the keyring, which
    # the user installs.
    xdg.portal = {
      extraPortals = [cfg.package];
      configPackages = [cfg.package];
    };
  };
}

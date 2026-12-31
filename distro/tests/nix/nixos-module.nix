# The NixOS module, evaluated with real NixOS instead of a stub, since
# NixOS's own checks (such as `sessionPackages` requiring
# `providedSessions`) are what is under test. Evaluation builds no
# system.
{ pkgs, nixpkgs, self, system, ... }:
let
  machineWith = extra: pkgs.nixos {
    imports = [ self.nixosModules.domicile extra ];
    programs.domicile.enable = true;
    # The module does not enable a display manager itself.
    services.displayManager.enable = true;
    # The minimum a NixOS configuration needs to evaluate.
    boot.loader.grub.enable = false;
    fileSystems."/" = {
      device = "nodev";
      fsType = "tmpfs";
    };
    system.stateVersion = pkgs.lib.trivial.release;
    hardware.graphics.enable = true;
  };
  machine = machineWith { };
  ruled = machineWith { programs.domicile.lockRules.users = [ "alice" "bob" ]; };
  lockPolicies = machine: builtins.filter
    (package: package.name == "org.domicile.lock.policy")
    machine.config.environment.systemPackages;
  phone = machineWith {
    programs.domicile.lockRules = {
      users = [ "alice" ];
      phone = {
        calls = true;
        callAudio = true;
        sensors = true;
        feedbackApps = [ "net.example.Phone" "net.example.Lock" ];
      };
    };
  };
  # The lock rules' files that polkit finds on the system profile.
  lockRulesOf = machine: builtins.filter
    (package: pkgs.lib.hasPrefix "50-domicile-" package.name)
    machine.config.environment.systemPackages;
  rulesDirectory = pkgs.symlinkJoin {
    name = "lock-rules";
    paths = lockRulesOf phone;
  };
  failedAssertions = machine: builtins.filter (one: !one.assertion) machine.config.assertions;
  nobodys = machineWith { programs.domicile.lockRules.phone.calls = true; };
  # The check that Domicile loads the system's driver, with that
  # driver `graphics`.
  loadsDriver = graphics: pkgs.lib.findFirst
    (check: check.name == "domicile-loads-the-graphics-driver")
    (throw "the module adds no check that Domicile loads the graphics driver")
    (machineWith { hardware.graphics.package = graphics; }).config.system.checks;
  # A driver no glibc loads.
  unloadableDriver = pkgs.runCommand "unloadable-driver" { } ''
    mkdir -p "$out/lib/gbm"
    echo "not a library" > "$out/lib/libEGL_mesa.so.0"
    echo "not a library" > "$out/lib/gbm/dri_gbm.so"
  '';
  refusedDriver = pkgs.testers.testBuildFailure (loadsDriver unloadableDriver);
  # The sessions the display manager receives. NixOS rejects a
  # package missing the file its `providedSessions` names.
  inherit (machine.config.services.displayManager.sessionData) sessionNames;
  session = "${machine.config.services.displayManager.sessionData.desktops}/share/wayland-sessions/domicile.desktop";
in
pkgs.runCommand "nixos-module-evaluates" { } ''
  # One session, `domicile`; the config chooses the shell.
  [ ${pkgs.lib.escapeShellArg (toString sessionNames)} = domicile ] || {
    echo "the sessions NixOS sees are: ${toString sessionNames}" >&2
    echo "and they should have been: domicile" >&2
    exit 1
  }
  # The display manager sets `XDG_CURRENT_DESKTOP` from
  # `DesktopNames` before the compositor starts.
  for line in 'Exec=${self.packages.${system}.domicile}/bin/domicile' 'DesktopNames=domicile'; do
    grep -qxF "$line" ${session} || {
      echo "the domicile session is missing: $line" >&2
      cat ${session} >&2
      exit 1
    }
  done

  # The user units must be installed: the launcher starts
  # `domicile-session.target`, which binds
  # `graphical-session.target`, which the portal requires.
  [ ${pkgs.lib.boolToString (pkgs.lib.elem self.packages.${system}.domicile machine.config.systemd.packages)} = true ] || {
    echo "the module does not install domicile's user units" >&2
    exit 1
  }
  target=${self.packages.${system}.domicile}/lib/systemd/user/domicile-session.target
  for line in 'BindsTo=graphical-session.target' 'Before=graphical-session.target xdg-desktop-autostart.target'; do
    grep -qxF "$line" "$target" || {
      echo "domicile-session.target is missing: $line" >&2
      cat "$target" >&2
      exit 1
    }
  done
  # The shutdown target stops the graphical session even while the
  # portal runs.
  shutdown=${self.packages.${system}.domicile}/lib/systemd/user/domicile-session-shutdown.target
  grep -qxF 'Conflicts=graphical-session.target graphical-session-pre.target' "$shutdown" || {
    echo "domicile-session-shutdown.target does not conflict the session down" >&2
    cat "$shutdown" >&2
    exit 1
  }

  # D-Bus starts the Miracast service as a unit in the graphical
  # session, so it ends with the desk instead of outliving it.
  grep -qxF 'SystemdService=domicile-miracast.service' \
    ${self.packages.${system}.domicile}/share/dbus-1/services/com.domicile_desktop.Miracast.service || {
    echo "D-Bus starts domicile-miracast outside the graphical session" >&2
    exit 1
  }
  miracast=${self.packages.${system}.domicile}/lib/systemd/user/domicile-miracast.service
  for line in 'PartOf=graphical-session.target' 'Requisite=graphical-session.target' 'BusName=com.domicile_desktop.Miracast' 'ExecStart=${self.packages.${system}.domicile}/bin/domicile-miracast'; do
    grep -qxF "$line" "$miracast" || {
      echo "domicile-miracast.service is missing: $line" >&2
      cat "$miracast" >&2
      exit 1
    }
  done

  # Domicile must be on the system profile so the portal, which runs
  # outside the desktop, finds its default-browser file.
  [ ${pkgs.lib.boolToString (pkgs.lib.elem self.packages.${system}.domicile machine.config.environment.systemPackages)} = true ] || {
    echo "the module does not put domicile on the system profile" >&2
    exit 1
  }

  # The PAM service that unlocks the desk. Home-manager cannot
  # declare it, and without it a locked desk opens to nothing.
  [ ${pkgs.lib.boolToString (machine.config.security.pam.services ? domicile)} = true ] || {
    echo "the module declared no domicile PAM service" >&2
    exit 1
  }

  # polkit's rules get a say at the lock screen only on a machine that
  # names the users who may ask, and polkit takes each of them.
  [ ${toString (builtins.length (lockPolicies machine))} = 0 ] || {
    echo "the module installs the lock's polkit action unasked" >&2
    exit 1
  }
  [ "$(grep -cF '>unix-user:alice unix-user:bob</annotate>' \
    ${builtins.head (lockPolicies ruled)}/share/polkit-1/actions/org.domicile.lock.policy)" = 2 ] || {
    echo "the lock's polkit actions do not each name its users as owners" >&2
    exit 1
  }

  # The phone's rules: none unasked, each asked for as its own file, and
  # refused without a user whose desktop asks them.
  [ ${toString (builtins.length (lockRulesOf ruled))} = 0 ] || {
    echo "the module installs a phone's lock rules unasked" >&2
    exit 1
  }
  for rule in calls call-audio sensors feedback; do
    [ -f "${rulesDirectory}/share/polkit-1/rules.d/50-domicile-phone-$rule.rules" ] || {
      echo "the module does not install the lock rule phone-$rule" >&2
      exit 1
    }
  done
  grep -qF '"net.example.Phone net.example.Lock".split' \
    ${rulesDirectory}/share/polkit-1/rules.d/50-domicile-phone-feedback.rules || {
    echo "the feedback rule does not name its apps" >&2
    exit 1
  }
  [ ${toString (builtins.length (failedAssertions phone))} = 0 ] &&
    [ ${toString (builtins.length (failedAssertions nobodys))} = 1 ] || {
    echo "lock rules that nobody's desktop asks are not refused" >&2
    exit 1
  }

  # The system build loads the system's driver with Domicile's
  # glibc: this nixpkgs' mesa loads, and a driver that does not load
  # fails the build saying how to fix it.
  test -e ${loadsDriver pkgs.mesa}
  grep -qF 'cannot load ${unloadableDriver}/lib/libEGL_mesa.so.0' ${refusedDriver}/testBuildFailure.log &&
    grep -qF 'inputs.domicile.inputs.nixpkgs.follows' ${refusedDriver}/testBuildFailure.log || {
    echo "a driver Domicile cannot load did not fail the build saying why:" >&2
    cat ${refusedDriver}/testBuildFailure.log >&2
    exit 1
  }

  # UPower, which `@domicile-desktop/system-battery` reads. NixOS
  # enables it only with a desktop that asks for it.
  [ ${pkgs.lib.boolToString machine.config.services.upower.enable} = true ] || {
    echo "the module does not enable UPower, so the shell has no battery" >&2
    exit 1
  }

  # The `domicile` group's sessions may raise threads to the
  # priorities the engine asks for its frame and audio threads.
  [ ${pkgs.lib.boolToString (machine.config.users.groups ? domicile)} = true ] || {
    echo "the module declares no domicile group" >&2
    exit 1
  }
  for limit in ${pkgs.lib.escapeShellArgs (map (each: "${each.domain} ${each.type} ${each.item} ${toString each.value}") machine.config.security.pam.loginLimits)}; do
    echo "$limit"
  done >limits
  for expected in '@domicile - nice -10' '@domicile - rtprio 8'; do
    grep -qxF "$expected" limits || {
      echo "the module's login limits are missing: $expected" >&2
      cat limits >&2
      exit 1
    }
  done

  # `domicile-portals.conf` routes every portal call to Domicile but
  # `Secret`, which goes to the keyring.
  found=
  for package in ${toString machine.config.xdg.portal.configPackages}; do
    conf="$package/share/xdg-desktop-portal/domicile-portals.conf"
    if [ -e "$conf" ]; then
      found="$conf"
    fi
  done
  [ -n "$found" ] || {
    echo "no configPackage holds a domicile-portals.conf" >&2
    exit 1
  }
  routes=$(grep -vE '^(#|$)' "$found")
  [ "$routes" = "$(printf '%s\n' \
    '[preferred]' \
    'default=domicile' \
    'org.freedesktop.impl.portal.Secret=gnome-keyring')" ] || {
    echo "domicile-portals.conf routes other than domicile and the keyring:" >&2
    cat "$found" >&2
    exit 1
  }
  # No gtk backend is offered.
  [ ${pkgs.lib.boolToString (pkgs.lib.elem pkgs.xdg-desktop-portal-gtk machine.config.xdg.portal.extraPortals)} = false ] || {
    echo "the module still offers xdg-desktop-portal-gtk" >&2
    exit 1
  }

  touch "$out"
''

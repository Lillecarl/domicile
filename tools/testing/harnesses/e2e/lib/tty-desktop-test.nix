# A NixOS VM test of a desktop on a tty: alice logs in on tty1 and her login
# starts the desktop, its log in `/tmp/domicile.log`. The VM's store is a disk
# image, not the host's over 9p: over 9p the engine's startup page faults
# stall behind the runner's other builds, long enough that the desk misses a
# test's timeouts.
#
# The test itself is plain files beside its `.nix`: the driver's script
# (`<name>.py`) and, where it has one, the input devices' (`<name>.input.py`).
# The `.nix` only says how to build the VM around them.
{ pkgs, self, system }:
{
  name,
  # The test driver's script. It reads the values in `nix` as the dict `NIX`.
  script,
  # Store paths and other values only nix knows, for the script.
  nix ? { },
  # The desktop's package, which names its program: `simple`, `manganese` or
  # `domicile`.
  desktop,
  # alice's `domicile.json` or `domicile.tsx`, by its file's extension.
  config ? null,
  # Exported before the desktop starts.
  environment ? { },
  # Shell run before the desktop starts.
  login ? "",
  # QEMU's display: one 2D virtio-gpu card by default.
  qemuOptions ? [ "-vga none" "-device virtio-gpu-pci,xres=1280,yres=800" ],
  memorySize ? 4096,
  # A script driving uinput devices, run as the `test-input` service before
  # alice logs in.
  input ? null,
  # Python packages for `script`.
  extraPythonPackages ? (_: [ ]),
  # More NixOS config for the VM.
  machine ? { },
}:
let
  lib = pkgs.lib;
  configName =
    if lib.hasSuffix ".tsx" (toString config) then "domicile.tsx" else "domicile.json";
  prelude = lib.optionalString (nix != { }) ''
    import json
    NIX = json.loads(${builtins.toJSON (builtins.toJSON nix)})
  '';
in
pkgs.testers.runNixOSTest {
  inherit name extraPythonPackages;
  nodes.machine = {
    imports = [ self.nixosModules.domicile machine ];
    programs.domicile.enable = true;
    virtualisation = {
      inherit memorySize;
      useNixStoreImage = true;
      cores = 2;
      qemu.options = qemuOptions;
    };
    # NixOS's test instrumentation picks `clocksource=acpi_pm`, a 24-bit
    # counter that wraps every 4.7 s. A guest that the runner stalls for longer
    # loses whole wraps or sees its clock go back, and then the desk draws
    # nothing until the time it was waiting for comes round again. KVM's own
    # clock doesn't wrap. The kernel takes the last value given.
    boot.kernelParams = lib.mkAfter [ "clocksource=kvm-clock" ];
    users.users.alice = {
      isNormalUser = true;
      uid = 1000;
      extraGroups = [ "domicile" "video" "input" ];
    };
    # A logind session on tty1, as a console login gets.
    services.getty.autologinUser = "alice";
    environment.loginShellInit = ''
      if [ "$(tty)" = /dev/tty1 ]; then
      ${lib.concatStringsSep "\n" (
        lib.optionals (config != null) [
          "mkdir -p ~/.config/domicile"
          "cp ${config} ~/.config/domicile/${configName}"
        ]
        ++ lib.optional (login != "") login
        ++ lib.mapAttrsToList (key: value: "export ${key}=${lib.escapeShellArg value}") environment
      )}
      exec ${self.packages.${system}.${desktop}}/bin/${desktop} >/tmp/domicile.log 2>&1
      fi
    '';
    hardware.uinput.enable = input != null;
    systemd.services = lib.optionalAttrs (input != null) {
      test-input = {
        wantedBy = [ "multi-user.target" ];
        before = [ "getty@tty1.service" ];
        serviceConfig.ExecStart = pkgs.writers.writePython3 "test-input"
          { libraries = [ pkgs.python3Packages.evdev ]; }
          (builtins.readFile input);
      };
    };
    fonts.enableDefaultPackages = true;
  };
  testScript = prelude + builtins.readFile script;
}

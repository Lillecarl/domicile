# Keys on a tty after every screen slept and woke: a key still reaches the
# focused window, with no press first. With every screen asleep the engine
# hides the shell page (ShellWindows::Sleep). On a phone, after the power key
# woke the screen, no key reached anything until a touch.
#
# QEMU's keyboard is a real evdev keyboard on the DRM path. The window is
# test-client, whose trace logs each wl_keyboard key it gets. The control
# is the first key, before any sleep: it must arrive, or the second one
# proves nothing.
#
# Runs this tree's engine, as `touchscreen-on-a-tty.nix` does.
{ pkgs, nixpkgs, self, system, ... }:
pkgs.testers.runNixOSTest {
  name = "keys-after-the-screens-sleep-on-a-tty";
  nodes.machine = {
    imports = [ self.nixosModules.domicile ];
    programs.domicile.enable = true;
    virtualisation = {
      memorySize = 4096;
      cores = 2;
      qemu.options = [ "-vga none" "-device virtio-gpu-pci,xres=1280,yres=800,edid=off" ];
    };
    users.users.alice = {
      isNormalUser = true;
      uid = 1000;
      extraGroups = [ "domicile" "video" "input" ];
    };
    services.getty.autologinUser = "alice";
    environment.loginShellInit = ''
      if [ "$(tty)" = /dev/tty1 ]; then
        export DOMICILE_ENGINE_ARGS="--log-level=0 --vmodule=*evdev*=1,*domicile*=1,*/domicile/*=1"
        export RUST_LOG=domicile_compositor=debug
        exec ${self.packages.${system}.manganese}/bin/manganese >/tmp/domicile.log 2>&1
      fi
    '';
    fonts.enableDefaultPackages = true;
  };
  testScript = ''
    import datetime as dt

    WAIT = dt.timedelta(seconds=300)
    AS_ALICE = "su alice -c 'XDG_RUNTIME_DIR=/run/user/1000 {}'"
    CLIENT = AS_ALICE.format(
        "WAYLAND_DISPLAY=$(basename $(ls /run/user/1000/wayland-[0-9] | head -1)) "
        "${self.packages.${system}.test-client}/bin/test-client --trace --title keys"
    ) + " >/tmp/client.log 2>&1 &"
    DOMICILE = "${self.packages.${system}.domicile}/bin/domicile"


    def keys():
        """How many key presses and releases the window got."""
        return int(machine.succeed(
            "grep -cE 'wl_keyboard@[0-9]+\\.key\\(' /tmp/client.log || true").strip())


    def a_window_has_the_keyboard():
        machine.wait_until_succeeds("ls /run/user/1000/wayland-[0-9]", timeout=WAIT)
        machine.succeed(CLIENT)
        machine.wait_until_succeeds(
            "grep -qE 'configure\\([1-9]' /tmp/client.log", timeout=WAIT)
        machine.wait_until_succeeds(
            "grep -qE 'wl_keyboard@[0-9]+\\.enter\\(' /tmp/client.log", timeout=WAIT)


    def a_key_reaches_it(why):
        before = keys()

        def landed(_):
            machine.send_key("a")
            return keys() > before

        try:
            retry(landed, timeout=dt.timedelta(seconds=20))
        except Exception:
            raise AssertionError(f"no key reached the window {why}")


    def every_screen_sleeps_and_wakes():
        machine.succeed(AS_ALICE.format(f"{DOMICILE} sleep-displays"))
        machine.wait_until_succeeds(
            "grep -qE 'shell page hides|connector=[0-9]+ crtc=[0-9]+ mode=Disabled' /tmp/domicile.log",
            timeout=dt.timedelta(seconds=30))
        machine.sleep(2)
        machine.succeed(AS_ALICE.format(f"{DOMICILE} wake-displays"))
        machine.sleep(3)


    machine.wait_for_unit("multi-user.target")
    try:
        a_window_has_the_keyboard()
        a_key_reaches_it("before any sleep (the control)")
        every_screen_sleeps_and_wakes()
        a_key_reaches_it("after every screen slept and woke")
    except Exception:
        machine.execute("systemctl stop getty@tty1.service; pkill -u alice; sleep 3")
        # The runner keeps only the tail of this output.
        for command in [
            "grep -E 'wl_keyboard@' /tmp/client.log | tail -8 | cut -c1-160 || true",
            "grep -E 'FATAL|Check failed|ERROR:.*domicile' /tmp/domicile.log | tail -4 | cut -c1-200 || true",
            "grep -iE 'sleep|wake|blank|shell page' /tmp/domicile.log | tail -10 | cut -c1-220 || true",
            "grep -E 'domicile: (widget|compositor) ' /tmp/domicile.log | tail -6 || true",
        ]:
            print(f"$ {command}")
            print(machine.execute(f"{command} 2>&1")[1])
        raise
  '';
}

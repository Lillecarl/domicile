
# A tty desktop on a card with no 3D: 2D virtio-gpu, no virgl. The
# launcher picks software compositing, the engine scans out dumb
# buffers, a `wl_shm` client's window reaches the screen, and one GPU
# process stays up under seccomp. See
# docs/architecture/A-DESKTOP-ON-A-TTY.md#software-output.
#
# Runs the pinned engine, so on a pull request that changes the fork it
# fails until engine.yml writes the release back.
{ pkgs, nixpkgs, self, system, ... }:
pkgs.testers.runNixOSTest {
  name = "tty-on-a-card-with-no-3d";
  extraPythonPackages = python: [ python.pillow ];
  nodes.machine = {
    imports = [ self.nixosModules.domicile ];
    programs.domicile.enable = true;
    virtualisation = {
      memorySize = 4096;
      # The store as a disk image, not the host's over 9p. Over 9p the
      # engine's startup page faults stall behind the runner's other
      # builds, long enough that the desk misses the test's timeouts.
      useNixStoreImage = true;
      cores = 2;
      # The only card, so it is `card0`, and 2D.
      qemu.options = [ "-vga none" "-device virtio-gpu-pci,xres=1280,yres=800" ];
    };
    users.users.alice = {
      isNormalUser = true;
      uid = 1000;
      extraGroups = [ "domicile" "video" "input" ];
    };
    # A logind session on tty1, as a console login gets.
    services.getty.autologinUser = "alice";
    environment.loginShellInit = ''
      if [ "$(tty)" = /dev/tty1 ]; then
        # What the engine does on the way to the desk, for a failure.
        export DOMICILE_ENGINE_ARGS="--log-level=0 --vmodule=*frame_sink_broker*=3,*shared_image_stub*=1,*ozone*=1,*domicile*=1,*viz*=1"
        export RUST_LOG=domicile_compositor=debug
        exec ${self.packages.${system}.simple}/bin/simple >/tmp/domicile.log 2>&1
      fi
    '';
    environment.systemPackages = [ pkgs.foot pkgs.gdb ];
    fonts.enableDefaultPackages = true;
  };
  testScript = ''
    import datetime as dt
    import os
    from PIL import Image

    def colors_on_the_screen(name):
        """Each color on the screen and its share of the pixels."""
        machine.screenshot(name)
        image = Image.open(os.path.join(machine.out_dir, f"{name}.png")).convert("RGB")
        pixels = image.width * image.height
        colors = image.getcolors(maxcolors=pixels)
        assert colors is not None
        return {color: count / pixels for count, color in colors}

    def the_desktop_shows_a_window():
        machine.wait_until_succeeds(
            "grep -q 'composites on the CPU' /tmp/domicile.log", timeout=dt.timedelta(seconds=120))
        machine.wait_until_succeeds("ls /run/user/1000/wayland-[0-9]", timeout=dt.timedelta(seconds=90))

        # The page covers the screen. The console it replaced is mostly
        # black.
        def page_is_up(_):
            shares = colors_on_the_screen("desk")
            color = max(shares, key=lambda color: shares[color])
            return shares[color] > 0.5 and color != (0, 0, 0)
        retry(page_is_up, timeout=dt.timedelta(seconds=300))

        # foot draws only in shared memory.
        machine.succeed(
            "su alice -c 'XDG_RUNTIME_DIR=/run/user/1000 "
            "WAYLAND_DISPLAY=$(basename $(ls /run/user/1000/wayland-[0-9] | head -1)) "
            # foot follows the desk's theme, so both of its palettes.
            "foot --override=colors-dark.background=3366cc "
            "--override=colors-light.background=3366cc "
            "--window-size-pixels=400x300 sleep 600' >/tmp/foot.log 2>&1 &")

        # foot's 400x300 is 12% of the 1280x800 screen.
        def window_is_up(_):
            return colors_on_the_screen("window").get((0x33, 0x66, 0xCC), 0) > 0.04
        retry(window_is_up, timeout=dt.timedelta(seconds=300))

    def the_gpu_process_stays_up_in_its_sandbox():
        # One GPU process, not one restarting forever, under seccomp
        # (`Seccomp: 2`). Mesa's GBM loads inside the sandbox
        # (patch 0169) and the CPU draws through it (patch 0135).
        def gpu_process():
            pids = machine.succeed("pgrep -u alice -f -- '--type=gpu-process' || true").split()
            assert len(pids) == 1, f"GPU processes: {pids}"
            return pids[0]
        first = gpu_process()
        machine.sleep(10)
        assert gpu_process() == first, "the GPU process restarted"
        seccomp = machine.succeed(f"grep -E '^Seccomp:' /proc/{first}/status").split()
        assert seccomp == ["Seccomp:", "2"], f"the GPU process is not under seccomp: {seccomp}"

    # When the engine imported foot's frame against the embed and the
    # fallback, for a miss: viz once found no image for it.
    def print_the_timeline():
        command = ("grep -nE 'imported buffer|embedding \"app|ProduceMemory|brokered|kept frame|composites on the CPU|"
                   "fell back|Switching to software|Exiting GPU|toplevel drew|first frame|took this app|mailbox|frame sink|viz found no image|made image|destroying image|is image' "
                   "/tmp/domicile.log | head -120 | cut -c1-230 || true")
        print(f"$ {command}")
        print(machine.execute(f"{command} 2>&1")[1])

    machine.wait_for_unit("multi-user.target")
    try:
        the_desktop_shows_a_window()
        the_gpu_process_stays_up_in_its_sandbox()
    except Exception:
        print_the_timeline()
        # What the screen showed instead: its biggest colors.
        shares = colors_on_the_screen("failed")
        screen = sorted(shares.items(), key=lambda share: -share[1])[:4]
        # The session ends first: a crashing process floods the console,
        # and CI keeps only the last 100 lines.
        machine.execute("systemctl stop getty@tty1.service; pkill -u alice; sleep 3")
        # What the launcher and the session saw, for the CI log.
        for command in [
            "grep -E 'FATAL|Check failed|ERROR:.*domicile' /tmp/domicile.log | tail -6 | cut -c1-200 || true",
            # The compositor's complaints, and how far foot's window got.
            "grep -E ' (WARN|ERROR) ' /tmp/domicile.log | tail -6 | cut -c1-200 || true",
            "grep -E 'toplevel created|brokered a frame sink|first frame' /tmp/domicile.log "
            "| tail -5 | cut -c1-200 || true",
            # Whether the page embedded the window and viz could read
            # its frame.
            "grep -E 'embedding \"app|shown by no element|shown again|ProduceMemory|mailbox|"
            "software image|Switching to software|restart GPU' /tmp/domicile.log | tail -6 | cut -c1-200 || true",
            "tail -3 /tmp/foot.log | cut -c1-160",
            # A crashing engine process: which one, and its crashing thread.
            "coredumpctl list --no-pager --no-legend 2>/dev/null | tail -2 | cut -c1-150 || true",
            "coredumpctl info --no-pager -1 2>/dev/null | grep -oE -m1 -- '--type=[a-z-]+' || true",
            "coredumpctl info --no-pager -1 2>/dev/null | grep -E -m1 -A24 'Stack trace of thread' "
            "| cut -c1-110 || true",
        ]:
            print(f"$ {command}")
            print(machine.execute(f"{command} 2>&1")[1])
        print("the screen's biggest colors:", screen)
        raise
  '';
}


# An installed Electron app runs on the desk's engine: `electron.apps`
# lists its entry, so a link it handles starts it through
# `domicile open --electron`, its window is a page of the engine's
# with no Electron running, and it costs less memory than the same
# app on the Electron it ships. See docs/architecture/ELECTRON-APPS.md.
#
# Runs the pinned engine, as platform/core/engine/tests/vm/tty-on-a-card-with-no-3d.nix does.
{ pkgs, nixpkgs, self, system, ... }:
let
  # An app laid out as an Electron install: its program beside
  # `resources/app`. The program is a script running nixpkgs'
  # Electron, as packages wrap it.
  fixture = pkgs.runCommand "electron-fixture" { } ''
    app="$out/lib/fixture/resources/app"
    mkdir -p "$app" "$out/bin" "$out/share/applications"
    cat >"$app/package.json" <<'EOF'
    {"name":"fixture","productName":"Fixture","version":"1.0.0","main":"main.js"}
    EOF
    cat >"$app/main.js" <<'EOF'
    const { app, BrowserWindow, clipboard } = require("electron");
    app.whenReady().then(() => {
      const window = new BrowserWindow({ width: 640, height: 480 });
      window.loadFile("index.html");
      clipboard.writeText("copied by fixture");
    });
    EOF
    cat >"$app/index.html" <<'EOF'
    <!doctype html><title>Fixture</title>
    <style>html, body { margin: 0; height: 100%; background: #3366cc; }</style>
    EOF
    cat >"$out/lib/fixture/fixture" <<EOF
    #!${pkgs.runtimeShell}
    exec ${pkgs.electron}/bin/electron --ozone-platform=wayland --disable-gpu "$app" "\$@"
    EOF
    chmod +x "$out/lib/fixture/fixture"
    ln -s "$out/lib/fixture/fixture" "$out/bin/fixture"
    cat >"$out/share/applications/fixture.desktop" <<EOF
    [Desktop Entry]
    Type=Application
    Name=Fixture
    Exec=$out/bin/fixture %U
    MimeType=x-scheme-handler/fixture;
    EOF
  '';
  # Each of alice's processes, one a line: its pid, its program,
  # its proportional memory in KiB and its command line. A process
  # that exits while this reads it is left out.
  processes = pkgs.writeShellScript "processes" ''
    for pid in $(${pkgs.procps}/bin/pgrep -u alice); do
      exe=$(readlink "/proc/$pid/exe") || continue
      pss=$(${pkgs.gawk}/bin/awk '/^Pss:/ { print $2 }' "/proc/$pid/smaps_rollup" 2>/dev/null) || continue
      [ -n "$pss" ] || continue
      args=$(tr '\0\t\n' '   ' <"/proc/$pid/cmdline" 2>/dev/null) || continue
      printf '%s\t%s\t%s\t%s\n' "$pid" "$exe" "$pss" "$args"
    done
  '';
in
pkgs.testers.runNixOSTest {
  name = "electron-app-on-a-tty";
  extraPythonPackages = python: [ python.pillow ];
  nodes.machine = {
    imports = [ self.nixosModules.domicile ];
    programs.domicile.enable = true;
    # Electron apps read the theme from the settings portal, as
    # on any desktop with Domicile's portal.
    xdg.portal.enable = true;
    virtualisation = {
      memorySize = 4096;
      # See platform/core/engine/tests/vm/tty-on-a-card-with-no-3d.nix.
      useNixStoreImage = true;
      cores = 2;
      qemu.options = [ "-vga none" "-device virtio-gpu-pci,xres=1280,yres=800" ];
    };
    users.users.alice = {
      isNormalUser = true;
      uid = 1000;
      extraGroups = [ "domicile" "video" "input" ];
    };
    services.getty.autologinUser = "alice";
    environment.loginShellInit =
      let
        config = pkgs.writeText "domicile.json" (builtins.toJSON {
          electron.apps = [ "fixture.desktop" ];
        });
      in
      ''
        if [ "$(tty)" = /dev/tty1 ]; then
          mkdir -p ~/.config/domicile
          cp ${config} ~/.config/domicile/domicile.json
          export RUST_LOG=domicile_compositor=debug
          exec ${self.packages.${system}.manganese}/bin/manganese >/tmp/domicile.log 2>&1
        fi
      '';
    environment.systemPackages = [ fixture ];
    fonts.enableDefaultPackages = true;
  };
  testScript = ''
    import datetime as dt
    import os
    import re
    import time
    from PIL import Image

    WAIT = dt.timedelta(seconds=300)
    BLUE = (0x33, 0x66, 0xCC)


    def blue_share(name):
        machine.screenshot(name)
        image = Image.open(os.path.join(machine.out_dir, f"{name}.png")).convert("RGB")
        pixels = image.width * image.height
        colors = image.getcolors(maxcolors=pixels)
        assert colors is not None
        return sum(count for count, color in colors if color == BLUE) / pixels


    def in_the_desk(command):
        """`command`, as alice, in the environment the desk's apps get."""
        return (
            "su alice -c 'env $(tr \"\\0\" \"\\n\" "
            "</proc/$(pgrep -u alice -o -f bin/domicile-compositor)/environ "
            "| grep -E \"^(DOMICILE_|XDG_|DBUS_|PATH=|WAYLAND_)\") "
            f"{command}'"
        )


    ENGINE = "${self.packages.${system}.engine}/"
    # Each process's command line, by pid, as `processes` last read it.
    COMMANDS = {}


    def processes():
        """pid: (what it is, proportional memory in KiB, the engine's
        own process that isn't a page's)."""
        found = {}
        for line in machine.succeed("${processes}").splitlines():
            pid, exe, pss, args = line.split("\t", 3)
            typed = re.search(r"--type=(\S+)", args)
            kind = typed.group(1) if typed else "main"
            if exe.startswith(ENGINE):
                name = f"engine {kind}"
            elif "app-runtimes/electron/src/main.ts" in args:
                name = "electron-host"
            else:
                name = os.path.basename(exe) + ("" if kind == "main" else f" {kind}")
            found[int(pid)] = (name, int(pss), exe.startswith(ENGINE) and kind != "renderer")
            COMMANDS[int(pid)] = args
        assert any(name.startswith("engine ") for name, _, _ in found.values()), (
            f"no process runs {ENGINE}: {sorted(set(n for n, _, _ in found.values()))}")
        return found


    def settled():
        """`processes()` once they hold still: the same processes in three
        reads 2 s apart, their memory in all three within 1% of each
        other. Each side's cost is read so, not as it is still growing."""
        deadline = time.monotonic() + WAIT.total_seconds()
        reads = [processes()]
        while True:
            machine.sleep(2)
            reads = (reads + [processes()])[-3:]
            totals = [sum(pss for _, pss, _ in read.values()) for read in reads]
            if (len(reads) == 3 and all(set(read) == set(reads[-1]) for read in reads)
                    and max(totals) - min(totals) <= max(totals) // 100):
                return reads[-1]
            assert time.monotonic() < deadline, f"memory never settled: {totals} KiB"


    def cost(before, after, on_the_engine):
        """What starting the app cost, in KiB, and each process's part.

        Every process that started counts whole. On the engine, so
        do the engine's own processes (its browser, GPU and service
        processes, not its pages), by what they grew or gave up as
        they exited: they hold the app's windows. On its own
        Electron the app has nothing of the engine's, so none of
        the engine's processes count there, even one that starts,
        such as a spare page. The desk's other processes, such as
        the compositor, the shell's pages and the daemons, hold the
        desk rather than the app and change for reasons of their
        own, so neither side counts them.
        """
        parts = []
        for pid, (name, pss, engine_own) in after.items():
            if not on_the_engine and name.startswith("engine "):
                continue
            if pid not in before:
                parts.append((f"{name} {pid} (started)", pss))
            elif on_the_engine and engine_own:
                parts.append((f"{name} {pid} (grew)", pss - before[pid][1]))
        for pid, (name, pss, engine_own) in before.items():
            if on_the_engine and pid not in after and engine_own:
                parts.append((f"{name} {pid} (exited)", -pss))
        parts.sort(key=lambda part: -part[1])
        return sum(kib for _, kib in parts), parts


    # Switches every engine process gets, which say nothing about
    # which page a renderer holds.
    COMMON = {"--type", "--enable-features", "--disable-features",
              "--field-trial-handle", "--variations-seed-version",
              "--shared-files", "--metrics-shmem-handle", "--lang",
              "--num-raster-threads", "--enable-main-frame-before-activation",
              "--change-stack-guard-on-fork", "--crashpad-handler-pid",
              "--enable-crash-reporter", "--trace-process-track-uuid",
              "--time-ticks-at-unix-epoch", "--launch-time-ticks",
              "--seatbelt-client", "--ozone-platform", "--user-data-dir",
              "--force-device-scale-factor", "--log-file", "--enable-logging",
              "--v", "--vmodule"}


    def engine_renderers(before, after):
        """The engine renderers that started, each with the switches
        that set it apart, so a failure says which pages they are."""
        lines = []
        for pid, (name, pss, _) in sorted(after.items()):
            if pid in before or name != "engine renderer":
                continue
            switches = [word[:80] for word in COMMANDS.get(pid, "").split()
                        if word.startswith("--") and word.split("=")[0] not in COMMON]
            lines.append(f"{pid} ({pss // 1024} MiB): {' '.join(switches) or 'no other switches'}")
        return "; ".join(lines) or "none"


    def measured(side, kib, parts):
        return f"{kib // 1024} MiB {side}: " + ", ".join(
            f"{name} {part // 1024} MiB" for name, part in parts)


    def the_desk_is_up():
        machine.wait_until_succeeds("ls /run/user/1000/wayland-[0-9]", timeout=WAIT)
        machine.wait_until_succeeds("pgrep -u alice -f bin/domicile-compositor", timeout=WAIT)
        # The compositor wrote the copy of the listed entry.
        machine.wait_until_succeeds(
            "grep -l 'domicile open --electron fixture.desktop' "
            "/run/user/1000/domicile*/share/applications/fixture.desktop",
            timeout=WAIT)
        settled()


    def a_link_starts_the_app_on_the_engine():
        before = processes()
        machine.succeed(in_the_desk("domicile open fixture://hello") + " >/tmp/open.log 2>&1 &")
        retry(lambda _: blue_share("on-the-engine") > 0.1, timeout=WAIT)
        machine.succeed("pgrep -u alice -f 'app-runtimes/electron/src/main.ts'")
        machine.fail("pgrep -u alice -f '${pkgs.electron}'")
        # The app's clipboard works with no `wl-clipboard` installed.
        machine.fail("command -v wl-copy")
        machine.wait_until_succeeds(
            in_the_desk(
                "WAYLAND_DISPLAY=$(basename $(ls /run/user/1000/wayland-[0-9] | head -1)) "
                "${pkgs.wl-clipboard}/bin/wl-paste"
            )
            + " | grep -qx 'copied by fixture'",
            timeout=60,
        )
        after = settled()
        host = {pid for pid in set(after) - set(before) if after[pid][0] == "electron-host"}
        assert host, "electron-host was not running when measured"
        windows = machine.execute(in_the_desk("domicile list-windows --json") + " 2>&1")[1]
        print(f"windows with the app on the engine: {windows}", flush=True)
        return (*cost(before, after, on_the_engine=True), host,
                engine_renderers(before, after))


    def the_same_app_on_its_own_electron(host):
        machine.succeed("pkill -u alice -f 'app-runtimes/electron/src/main.ts'")
        retry(lambda _: blue_share("closed") < 0.01, timeout=WAIT)
        # The host is gone, so it is not left to count here. The
        # engine's processes don't count on this side, so what the
        # engine gives back as the app closes doesn't either.
        retry(lambda _: not host & set(processes()), timeout=WAIT)
        before = processes()
        # The desk names its socket to the apps it starts, not in
        # its own environment, so name it as they get it.
        machine.succeed(
            in_the_desk(
                "WAYLAND_DISPLAY=$(basename $(ls /run/user/1000/wayland-[0-9] | head -1)) fixture"
            )
            + " >/tmp/electron.log 2>&1 &"
        )
        retry(lambda _: blue_share("on-electron") > 0.1, timeout=WAIT)
        after = settled()
        return (*cost(before, after, on_the_engine=False), engine_renderers(before, after))


    machine.wait_for_unit("multi-user.target")
    try:
        the_desk_is_up()
        on_the_engine, engine_parts, host, engine_pages = a_link_starts_the_app_on_the_engine()
        on_electron, electron_parts, uncounted_pages = the_same_app_on_its_own_electron(host)
        memory = (measured("on the engine", on_the_engine, engine_parts) + "; "
                  + measured("on its own Electron", on_electron, electron_parts)
                  + f". Engine renderers that started with the app on the engine: {engine_pages}"
                  + f". Engine renderers that started with it on Electron, not counted: {uncounted_pages}")
        print(f"memory: {memory}", flush=True)
        assert on_the_engine < on_electron, f"the app cost more on the engine: {memory}"
    except Exception:
        machine.execute("systemctl stop getty@tty1.service; pkill -u alice; sleep 3")
        for command in [
            "tail -8 /tmp/open.log | cut -c1-200",
            "tail -30 /tmp/electron.log | cut -c1-200",
            "ls /run/user/1000; pgrep -a -u alice -f electron | cut -c1-200",
            "grep -iE 'electron' /tmp/domicile.log | tail -8 | cut -c1-200 || true",
            "grep -E 'FATAL|Check failed|ERROR:.*domicile' /tmp/domicile.log | tail -4 | cut -c1-200 || true",
        ]:
            print(f"$ {command}")
            print(machine.execute(f"{command} 2>&1")[1])
        raise
  '';
}

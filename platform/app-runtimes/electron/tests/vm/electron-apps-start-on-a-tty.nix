
# Real Electron apps start on the desk's engine: each goes through
# `domicile open --electron` with no network, as far as its startup
# goes. An Electron API the host doesn't have must hand the app to its
# own Electron with a reason, never crash it, and an app the host runs
# fully stays on the engine. Claude and ChatGPT aren't in nixpkgs, so
# the host's unit tests and its surface check cover them. See "Every
# API" in docs/architecture/ELECTRON-APPS.md.
#
# Runs the pinned engine, as platform/core/engine/tests/vm/tty-on-a-card-with-no-3d.nix does.
{ pkgs, nixpkgs, self, system, ... }:
let
  unfree = import nixpkgs {
    inherit system;
    config.allowUnfreePredicate = pkg: builtins.elem (pkgs.lib.getName pkg) [ "slack" ];
  };
  # Element behind a compiled wrapper, as nixpkgs' wrapGAppsHook3
  # makes one for Claude's and ChatGPT's packages (neither of which
  # this nixpkgs has for Linux): the real makeBinaryWrapper output,
  # around Element's own scripts.
  elementCompiled = pkgs.stdenv.mkDerivation {
    name = "element-desktop-compiled-wrapper";
    dontUnpack = true;
    nativeBuildInputs = [ pkgs.makeWrapper pkgs.wrapGAppsHook3 ];
    dontWrapGApps = true;
    installPhase = "mkdir -p $out/bin";
    postFixup = ''
      makeWrapper ${pkgs.element-desktop}/bin/element-desktop "$out/bin/element-desktop" \
        "''${gappsWrapperArgs[@]}" --set-default ELEMENT_WRAPPED compiled
      head -c 4 "$out/bin/element-desktop" | grep -q ELF \
        || (echo "makeWrapper wrote a script here, not a compiled wrapper" >&2; exit 1)
    '';
  };
  # Each app's `domicile open --electron` arguments, and whether it
  # must run on the engine: an app still allowed to hand itself
  # back names what it needs. All of these must stay on it.
  apps = {
    element = { open = "element-desktop.desktop"; package = pkgs.element-desktop; onTheEngine = true; };
    slack = { open = "slack.desktop"; package = unfree.slack; onTheEngine = true; };
    element-compiled = {
      open = "${elementCompiled}/bin/element-desktop -- ${elementCompiled}/bin/element-desktop";
      package = elementCompiled;
      onTheEngine = true;
    };
  };
in
pkgs.testers.runNixOSTest {
  name = "electron-apps-start-on-a-tty";
  nodes.machine = {
    imports = [ self.nixosModules.domicile ];
    programs.domicile.enable = true;
    xdg.portal.enable = true;
    virtualisation = {
      memorySize = 6144;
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
          electron.apps = [ "element-desktop.desktop" "slack.desktop" ];
        });
        # Element as a user has it once it has run: on a desktop
        # Chromium doesn't know, a first run asks in a message box
        # whether to keep its keys in plain text (which hands it
        # back, as no window has a page yet) and stores the answer.
        elementConfig = pkgs.writeText "electron-config.json" (builtins.toJSON {
          safeStorageBackend = "basic_text";
        });
      in
      ''
        if [ "$(tty)" = /dev/tty1 ]; then
          mkdir -p ~/.config/domicile ~/.config/Element
          cp ${config} ~/.config/domicile/domicile.json
          cp ${elementConfig} ~/.config/Element/electron-config.json
          exec ${self.packages.${system}.manganese}/bin/manganese >/tmp/domicile.log 2>&1
        fi
      '';
    environment.systemPackages = map (app: app.package) (builtins.attrValues apps);
    fonts.enableDefaultPackages = true;
  };
  testScript = ''
    import datetime as dt
    import json
    import re
    import time

    WAIT = dt.timedelta(seconds=300)
    # How long an app holds its host and window still to count as started:
    # one that crashes or relaunches itself as it starts (Element did, on
    # every start) changes them first.
    STEADY = 10
    APPS = json.loads(${pkgs.lib.escapeShellArg (builtins.toJSON (builtins.mapAttrs (_: app: { inherit (app) open onTheEngine; }) apps))})
    HOST = "app-runtimes/electron/src/main.ts"


    def engine():
        """The pid of the desk's engine's browser process."""
        return machine.execute("pgrep -u alice -f -- '--app=domicile://shell/'")[1].strip()


    def in_the_desk(command):
        """`command`, as alice, in the environment the desk's apps get."""
        return (
            "su alice -c 'env $(tr \"\\0\" \"\\n\" "
            "</proc/$(pgrep -u alice -o -f bin/domicile-compositor)/environ "
            "| grep -E \"^(DOMICILE_|XDG_|DBUS_|PATH=|WAYLAND_)\") "
            f"{command}'"
        )


    def windows():
        """The ids of the windows open now."""
        listed = machine.execute(in_the_desk("domicile list-windows --json") + " 2>/dev/null")[1]
        try:
            return {window["id"] for window in json.loads(listed)}
        except ValueError:
            return set()


    def host():
        """The pid of the host running an app on the engine, or nothing."""
        return machine.execute(f"pgrep -u alice -o -f {HOST}")[1].strip()


    def steadies(windows_before, on_the_engine):
        """Whether the app opens a window, then keeps it, and its host's
        pid on the engine, for STEADY seconds."""
        deadline = time.monotonic() + WAIT.total_seconds()
        held, since = None, time.monotonic()
        while time.monotonic() < deadline:
            now = (host() if on_the_engine else "", frozenset(windows() - windows_before))
            if now != held:
                held, since = now, time.monotonic()
            elif now[1] and (now[0] or not on_the_engine) and time.monotonic() - since >= STEADY:
                return True
            machine.sleep(1)
        return False


    def starts(entry, open, on_the_engine):
        log = f"/tmp/{entry}.log"
        engine_before = engine()
        assert engine_before, "the desk's engine isn't running"
        windows_before = windows()
        machine.succeed(in_the_desk(f"domicile open --electron {open}") + f" >{log} 2>&1 &")
        steady = steadies(windows_before, on_the_engine)
        said = machine.succeed(f"cat {log}")
        print(f"--- {entry}\n{said}")
        # A crash, not a hand-back: what fell through to the app.
        for crash in ["TypeError", "ReferenceError", "is not a function", "Unhandled"]:
            assert crash not in said, f"{entry} crashed on the engine: {crash}\n{said[-3000:]}"
        # A read of a name Electron doesn't have on Linux is logged,
        # not refused: apps probe for macOS's (Slack reads app.dock),
        # and a call of one hands the app back with a reason.
        # Found through its wrappers, scripts or compiled, and run
        # with what they set.
        assert "doesn't look like an Electron app" not in said, f"{entry} wasn't found:\n{said[-3000:]}"
        assert "without what its wrappers set" not in said, f"{entry} lost its wrappers:\n{said[-3000:]}"
        # An app that relaunches itself on every start (Element
        # migrating its safeStorage did) never settles on lyra.
        for loop in ["Relaunching", "safeStorage migration"]:
            assert loop not in said, f"{entry} restarts itself: {loop}\n{said[-3000:]}"
        # The schemes it registered, which the next start brings.
        print(machine.execute("cat /home/alice/.local/state/domicile/electron-schemes.json 2>&1")[1])
        hosted = machine.execute(f"pgrep -u alice -f {HOST}")[0] == 0
        # CI keeps only the end of the log, so a failure carries
        # what the app said.
        tail = "\n".join(said.splitlines()[-30:])
        running = machine.execute("pgrep -a -u alice -f 'electron|element|slack' | cut -c1-160")[1]
        assert steady, (
            f"{entry} never held its window and host still for {STEADY}s:\n{tail}\nrunning:\n{running}"
        )
        if on_the_engine:
            assert hosted, f"{entry} left the engine:\n{tail}\nrunning:\n{running}"
            lacks = [line for line in said.splitlines() if "Domicile's Electron doesn't have yet" in line]
            assert not lacks, f"{entry} reached for what Domicile's Electron lacks:\n" + "\n".join(lacks)
        else:
            # Every hand-back names what the engine lacks.
            assert hosted or re.search(
                r"Domicile's (Electron doesn't have|engine can't|engine doesn't|engine registers only)", said
            ), (
                f"{entry} left the engine without saying why:\n{tail}\nrunning:\n{running}"
            )
        # An app handed back runs on its own Electron: stopped too, so
        # the next app's single-instance lock is its own.
        # Nothing of the engine's: each of its processes names
        # `slack-webapp-dev` in its schemes switch, and killing one
        # ends the engine as the next app connects to it.
        machine.execute(
            f"pkill -u alice -f {HOST}; "
            "for p in $(pgrep -u alice -f -- '--type=renderer|element|slack'); do "
            "grep -q chrome-unwrapped /proc/$p/cmdline || kill $p; done"
        )
        machine.wait_until_fails(f"pgrep -u alice -f {HOST}", timeout=dt.timedelta(seconds=60))
        retry(lambda _: windows() <= windows_before, timeout=dt.timedelta(seconds=60))
        assert engine() == engine_before, f"stopping {entry} ended the desk's engine"


    machine.wait_for_unit("multi-user.target")
    try:
        machine.wait_until_succeeds("ls /run/user/1000/wayland-[0-9]", timeout=WAIT)
        machine.wait_until_succeeds("pgrep -u alice -f bin/domicile-compositor", timeout=WAIT)
        # The desk lists its windows once its engine is up.
        retry(lambda _: engine() and machine.execute(
            in_the_desk("domicile list-windows --json"))[0] == 0, timeout=WAIT)
        for entry, app in APPS.items():
            starts(entry, app["open"], app["onTheEngine"])
    except Exception:
        machine.execute("systemctl stop getty@tty1.service; pkill -u alice; sleep 3")
        for command in [
            "grep -iE 'electron' /tmp/domicile.log | tail -8 | cut -c1-200 || true",
            "grep -E 'FATAL|Check failed|ERROR:.*domicile' /tmp/domicile.log | tail -4 | cut -c1-200 || true",
        ]:
            print(f"$ {command}")
            print(machine.execute(f"{command} 2>&1")[1])
        raise
  '';
}

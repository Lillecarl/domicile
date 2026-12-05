# Meta+drag over a browser window, with Meta pressed in the same instant as
# the button, as a user does. Real input: a uinput mouse and keyboard, read by
# libinput in the engine, which DevTools' `Input.dispatchMouseEvent` skips (it
# hit-tests to a widget itself, past RenderWidgetHostInputEventRouter).
#
# The page has the keyboard, so Meta reaches the shell late, over IPC, and the
# press lands before manganese draws the sheet that catches a Meta drag.
# Checks, on a floating browser window:
#
# - a plain click reaches the page (the control: the pointer is over it);
# - Meta+right-drag resizes the window from its top left corner, and the
#   page gets no press (engine patch 0312 sends it to the shell;
#   `WindowFrame`'s `onModifierPress` starts the grab);
# - Meta+drag moves it, the page again getting no press.
#
# Runs the pinned engine, as platform/core/engine/tests/vm/tty-on-a-card-with-no-3d.nix does.
{ pkgs, nixpkgs, self, system, ... }:
let
  page = pkgs.writeTextDir "index.html" ''
    <!doctype html>
    <title>ready</title>
    <body style="margin: 0; height: 100vh; background: #3366cc"></body>
    <script>
      let presses = 0;
      addEventListener("pointerdown", (event) => {
        presses += 1;
        document.title = `pressed ''${presses}''${event.metaKey ? " meta" : ""}`;
      });
      addEventListener("contextmenu", (event) => event.preventDefault());
    </script>
  '';
in
pkgs.testers.runNixOSTest {
  name = "meta-drag-over-a-browser-window-on-a-tty";
  extraPythonPackages = python: [ python.pillow ];
  nodes.machine = {
    imports = [ self.nixosModules.domicile ];
    programs.domicile.enable = true;
    virtualisation = {
      memorySize = 4096;
      # Not over 9p; see platform/core/engine/tests/vm/tty-on-a-card-with-no-3d.nix.
      useNixStoreImage = true;
      cores = 2;
      qemu.options = [ "-vga none" "-device virtio-gpu-pci,id=video0,xres=1280,yres=800" ];
    };
    users.users.alice = {
      isNormalUser = true;
      uid = 1000;
      extraGroups = [ "domicile" "video" "input" ];
    };
    services.getty.autologinUser = "alice";
    environment.loginShellInit =
      let
        # A flat mouse, so a move of N units is N pixels.
        config = pkgs.writeText "domicile.tsx" ''
          import { runManganese } from "@domicile-desktop/manganese";

          export const input = { mouse: { accel_profile: "flat" } };
          export const Shell = runManganese();
        '';
      in
      ''
        if [ "$(tty)" = /dev/tty1 ]; then
          mkdir -p ~/.config/domicile
          cp ${config} ~/.config/domicile/domicile.tsx
          export DOMICILE_ENGINE_ARGS="--log-level=0 --vmodule=*domicile*=1,*/domicile/*=1"
          export RUST_LOG=domicile_compositor=debug
          exec ${self.packages.${system}.domicile}/bin/domicile >/tmp/domicile.log 2>&1
        fi
      '';
    systemd.services.test-page = {
      wantedBy = [ "multi-user.target" ];
      serviceConfig.ExecStart =
        "${pkgs.python3}/bin/python3 -m http.server --bind 127.0.0.1 --directory ${page} 8000";
    };
    # A mouse and a keyboard the test drives through `/run/input`, one command
    # a line: `move DX DY`, `click`, or `meta drag left|right DX DY`, which
    # presses Meta and the button in the same instant, drags, and lets go.
    hardware.uinput.enable = true;
    systemd.services.test-input = {
      wantedBy = [ "multi-user.target" ];
      before = [ "getty@tty1.service" ];
      serviceConfig.ExecStart = pkgs.writers.writePython3 "test-input"
        { libraries = [ pkgs.python3Packages.evdev ]; } ''
        import os
        import time

        from evdev import UInput, ecodes as e

        mouse = UInput(
            {
                e.EV_REL: [e.REL_X, e.REL_Y],
                e.EV_KEY: [e.BTN_LEFT, e.BTN_RIGHT],
            },
            name="test mouse",
        )
        keyboard = UInput({e.EV_KEY: [e.KEY_LEFTMETA]}, name="test keyboard")
        BUTTONS = {"left": e.BTN_LEFT, "right": e.BTN_RIGHT}


        def move(dx, dy):
            mouse.write(e.EV_REL, e.REL_X, dx)
            mouse.write(e.EV_REL, e.REL_Y, dy)
            mouse.syn()


        def button(code, down):
            mouse.write(e.EV_KEY, code, 1 if down else 0)
            mouse.syn()


        def meta(down):
            keyboard.write(e.EV_KEY, e.KEY_LEFTMETA, 1 if down else 0)
            keyboard.syn()


        def meta_drag(code, dx, dy):
            """Meta and the button at once, then the drag in ten steps."""
            meta(True)
            button(code, True)
            for _ in range(10):
                time.sleep(0.016)
                move(dx // 10, dy // 10)
            time.sleep(0.1)
            button(code, False)
            meta(False)


        os.mkfifo("/run/input")
        # A writer of its own, never written to, so the reader never sees end
        # of file between the test's writers. See two-monitors-on-a-tty.nix.
        os.open("/run/input", os.O_RDWR | os.O_NONBLOCK)
        with open("/run/input") as commands:
            for command in commands:
                match command.split():
                    case ["move", dx, dy]:
                        move(int(dx), int(dy))
                    case ["click"]:
                        button(e.BTN_LEFT, True)
                        time.sleep(0.05)
                        button(e.BTN_LEFT, False)
                    case ["meta", "drag", which, dx, dy]:
                        meta_drag(BUTTONS[which], int(dx), int(dy))
      '';
    };
    fonts.enableDefaultPackages = true;
  };
  testScript = ''
    import datetime as dt
    import json
    import os
    import tempfile
    import time
    from PIL import Image, ImageChops

    BLUE = (0x33, 0x66, 0xCC)
    WAIT = dt.timedelta(seconds=300)


    def in_the_desk(command):
        """`command`, as alice, in the environment the desk's apps get."""
        return (
            "su alice -c 'env $(tr \"\\0\" \"\\n\" "
            "</proc/$(pgrep -u alice -o -f bin/domicile-compositor)/environ "
            "| grep -E \"^(DOMICILE_|XDG_|DBUS_|PATH=|WAYLAND_)\") "
            f"{command}'"
        )


    def say(command):
        machine.succeed(f"echo '{command}' >/run/input")


    def the_page():
        """The browser window showing the test page, from `list-windows`."""
        windows = json.loads(machine.succeed(in_the_desk("domicile list-windows --json")))
        pages = [w for w in windows if (w.get("url") or "").startswith("http://127.0.0.1:8000")]
        assert len(pages) == 1, f"not one test page: {windows}"
        return pages[0]


    def size():
        width, height = the_page()["size"]
        return int(width), int(height)


    def blue_box(name):
        """The page's blue on screen: left, top, right, bottom."""
        with tempfile.TemporaryDirectory() as directory:
            dump = os.path.join(directory, "screen.ppm")
            machine.send_monitor_command(f"screendump {dump} video0 0")
            image = Image.open(dump).convert("RGB")
        image.save(os.path.join(machine.out_dir, f"{name}.png"))
        off = ImageChops.difference(image, Image.new("RGB", image.size, BLUE))
        return off.convert("L").point(lambda v: 255 if v == 0 else 0).getbbox()


    def settled_box(name):
        """The blue box once two looks a second apart agree."""
        last = None
        for _ in range(30):
            box = blue_box(name)
            if box is not None and box == last:
                return box
            last = box
            time.sleep(1)
        raise AssertionError(f"the page never settled on screen: {last}")


    def point_at(x, y):
        """The pointer to `x`, `y`: into the corner, then out, 1:1 (flat)."""
        for _ in range(10):
            say("move -500 -500")
        say(f"move {x} {y}")


    def titled(title):
        try:
            return the_page()["title"] == title
        except AssertionError:
            return False


    def a_floating_browser_window():
        machine.wait_until_succeeds("ls /run/user/1000/wayland-[0-9]", timeout=WAIT)
        machine.wait_until_succeeds("pgrep -u alice -f bin/domicile-compositor", timeout=WAIT)
        machine.wait_until_succeeds(
            "grep -q 'composites on the CPU' /tmp/domicile.log", timeout=WAIT)
        machine.wait_for_open_port(8000)
        # The engine answers once it has started, a while after the desk.
        machine.wait_until_succeeds(
            in_the_desk("domicile open http://127.0.0.1:8000/") + " >/tmp/open.log 2>&1",
            timeout=WAIT)
        retry(lambda _: titled("ready"), timeout=WAIT)
        settled_box("tiled")
        machine.succeed(in_the_desk("domicile send-shell floating toggle"))
        time.sleep(1)
        return settled_box("floating")


    def a_click_reaches_the_page(box):
        left, top, right, bottom = box
        # In the top left quarter, so a resize takes that corner: the float
        # opens nearly as big as the screen, so it shrinks.
        point_at((3 * left + right) // 4, (3 * top + bottom) // 4)
        say("click")
        try:
            retry(lambda _: titled("pressed 1"), timeout=dt.timedelta(seconds=30))
        except Exception:
            raise AssertionError(f"a plain click missed the page: {the_page()['title']}")


    def meta_right_drag_resizes(box):
        before = size()
        say("meta drag right 120 80")

        def shrank(_):
            width, height = size()
            return width <= before[0] - 60 and height <= before[1] - 40

        try:
            retry(shrank, timeout=dt.timedelta(seconds=30))
        except Exception:
            raise AssertionError(f"Meta+right-drag did not resize: {before} -> {size()}")
        assert titled("pressed 1"), f"the page got the Meta press: {the_page()['title']}"
        return settled_box("resized")


    def meta_drag_moves(box):
        left, top, right, bottom = box
        point_at((left + right) // 2, (top + bottom) // 2)
        say("meta drag left -100 -60")

        def moved(_):
            now = blue_box("moved")
            return now is not None and now[0] <= box[0] - 50 and now[1] <= box[1] - 30

        try:
            retry(moved, timeout=dt.timedelta(seconds=30))
        except Exception:
            raise AssertionError(f"Meta+drag did not move: {box} -> {blue_box('moved')}")
        assert titled("pressed 1"), f"the page got the Meta press: {the_page()['title']}"


    machine.wait_for_unit("multi-user.target")
    try:
        box = a_floating_browser_window()
        a_click_reaches_the_page(box)
        box = meta_right_drag_resizes(box)
        meta_drag_moves(box)
    except Exception:
        machine.execute("systemctl stop getty@tty1.service; pkill -u alice; sleep 3")
        for command in [
            "cat /tmp/open.log",
            "grep -E 'FATAL|Check failed|ERROR:.*domicile' /tmp/domicile.log | tail -6 | cut -c1-200 || true",
            "grep -E ' (WARN|ERROR) ' /tmp/domicile.log | tail -8 | cut -c1-200 || true",
            "grep -iE 'input device|evdev|test mouse|test keyboard' /tmp/domicile.log | tail -8 | cut -c1-200 || true",
        ]:
            print(f"$ {command}")
            print(machine.execute(f"{command} 2>&1")[1])
        raise
  '';
}

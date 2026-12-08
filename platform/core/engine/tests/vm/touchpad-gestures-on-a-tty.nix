
# A touchpad on a tty: libinput in the engine reads a uinput
# multitouch pad, and a native window under the pointer gets its
# two-finger swipe as finger scrolling with axis stops, and its pinch
# as `zwp_pointer_gestures_v1`. Covers the acquisition the nested
# guards cannot. See docs/architecture/GESTURES.md. Also hides the
# pointer on typing and after a pause, and shows it on a move,
# keeping the window's pointer focus.
#
# Runs the pinned engine, as `tty-on-a-card-with-no-3d.nix` does.
{ pkgs, nixpkgs, self, system, ... }:
pkgs.testers.runNixOSTest {
  name = "touchpad-gestures-on-a-tty";
  nodes.machine = {
    imports = [ self.nixosModules.domicile ];
    programs.domicile.enable = true;
    virtualisation = {
      memorySize = 4096;
      # Not over 9p; see `tty-on-a-card-with-no-3d.nix`.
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
          theme = {
            cursor_hide_after_ms = 5000;
            cursor_hide_when_typing = true;
          };
        });
      in
      ''
        if [ "$(tty)" = /dev/tty1 ]; then
          mkdir -p ~/.config/domicile
          cp ${config} ~/.config/domicile/domicile.json
          export DOMICILE_ENGINE_ARGS="--log-level=0 --vmodule=*evdev*=1,*domicile*=1,libinput_seat=4"
          export RUST_LOG=domicile_compositor=debug,domicile_compositor::client_requests=trace
          exec ${self.packages.${system}.simple}/bin/simple >/tmp/domicile.log 2>&1
        fi
      '';
    # Screenshots with and without the pointer.
    environment.systemPackages = [ pkgs.grim ];
    # A mouse to put the pointer over the window, a keyboard, and a
    # multitouch pad libinput takes for a touchpad. The test writes a
    # command per line to `/run/input`: `move DX DY`, `key a`, `key
    # shift`, `swipe`, `pinch`, `meta pinch` or `meta scroll`.
    hardware.uinput.enable = true;
    systemd.services.test-input = {
      wantedBy = [ "multi-user.target" ];
      before = [ "getty@tty1.service" ];
      serviceConfig.ExecStart = pkgs.writers.writePython3 "test-input"
        { libraries = [ pkgs.python3Packages.evdev ]; } ''
        import os
        import time

        from evdev import AbsInfo, UInput, ecodes as e

        # 100 x 65 mm at 40 units a millimeter.
        WIDTH, HEIGHT, RESOLUTION = 4000, 2600, 40
        mouse = UInput(
            {
                e.EV_REL: [e.REL_X, e.REL_Y],
                e.EV_KEY: [e.BTN_LEFT, e.BTN_RIGHT],
            },
            name="test mouse",
        )
        keyboard = UInput(
            {e.EV_KEY: [e.KEY_A, e.KEY_LEFTSHIFT, e.KEY_LEFTMETA]},
            name="test keyboard",
        )
        KEYS = {"a": e.KEY_A, "shift": e.KEY_LEFTSHIFT}
        pad = UInput(
            {
                e.EV_KEY: [
                    e.BTN_LEFT, e.BTN_TOUCH, e.BTN_TOOL_FINGER,
                    e.BTN_TOOL_DOUBLETAP, e.BTN_TOOL_TRIPLETAP,
                    e.BTN_TOOL_QUADTAP,
                ],
                e.EV_ABS: [
                    (e.ABS_X, AbsInfo(0, 0, WIDTH, 0, 0, RESOLUTION)),
                    (e.ABS_Y, AbsInfo(0, 0, HEIGHT, 0, 0, RESOLUTION)),
                    (e.ABS_MT_SLOT, AbsInfo(0, 0, 4, 0, 0, 0)),
                    (e.ABS_MT_TRACKING_ID, AbsInfo(0, 0, 65535, 0, 0, 0)),
                    (e.ABS_MT_POSITION_X, AbsInfo(0, 0, WIDTH, 0, 0, RESOLUTION)),
                    (e.ABS_MT_POSITION_Y, AbsInfo(0, 0, HEIGHT, 0, 0, RESOLUTION)),
                ],
            },
            name="test touchpad",
            input_props=[e.INPUT_PROP_POINTER, e.INPUT_PROP_BUTTONPAD],
        )
        tracking = 0
        # When each frame of the current gesture went out, for the
        # gesture's line in `/tmp/input.log`.
        sent = []


        def frame(fingers):
            """Each finger's `(x, y)`, one slot each, then a report."""
            for slot, (x, y) in enumerate(fingers):
                pad.write(e.EV_ABS, e.ABS_MT_SLOT, slot)
                pad.write(e.EV_ABS, e.ABS_MT_POSITION_X, x)
                pad.write(e.EV_ABS, e.ABS_MT_POSITION_Y, y)
            pad.write(e.EV_ABS, e.ABS_X, fingers[0][0])
            pad.write(e.EV_ABS, e.ABS_Y, fingers[0][1])
            pad.syn()
            sent.append(time.monotonic())
            time.sleep(0.012)


        def log_gesture(name):
            """How long the gesture's frames took to go out, and the
            longest wait between two of them: a stalled VM shows as one
            gap far over the 12 ms between frames."""
            gaps = [b - a for a, b in zip(sent, sent[1:])]
            longest = max(range(len(gaps)), key=gaps.__getitem__)
            with open("/tmp/input.log", "a") as log:
                log.write(
                    f"{name}: {len(sent)} frames over"
                    f" {(sent[-1] - sent[0]) * 1000:.0f} ms, longest gap"
                    f" {gaps[longest] * 1000:.0f} ms after frame {longest}\n")
            sent.clear()


        def two_fingers(path):
            """Two fingers down, through `path`'s frames, then up."""
            global tracking
            for slot in range(2):
                tracking += 1
                pad.write(e.EV_ABS, e.ABS_MT_SLOT, slot)
                pad.write(e.EV_ABS, e.ABS_MT_TRACKING_ID, tracking)
            pad.write(e.EV_KEY, e.BTN_TOUCH, 1)
            pad.write(e.EV_KEY, e.BTN_TOOL_DOUBLETAP, 1)
            frame(path[0])
            for fingers in path[1:]:
                frame(fingers)
            for slot in range(2):
                pad.write(e.EV_ABS, e.ABS_MT_SLOT, slot)
                pad.write(e.EV_ABS, e.ABS_MT_TRACKING_ID, -1)
            pad.write(e.EV_KEY, e.BTN_TOUCH, 0)
            pad.write(e.EV_KEY, e.BTN_TOOL_DOUBLETAP, 0)
            pad.syn()
            time.sleep(0.2)


        def swipe():
            """Side by side, 15 mm apart, 40 mm to the right."""
            two_fingers([
                [(1000 + 40 * step, 1300), (1600 + 40 * step, 1300)]
                for step in range(40)
            ])


        def pinch():
            """25 mm apart across and 10 mm down, spreading to 85 mm
            across.

            libinput takes two fingers less than 7 mm apart down the pad
            and 40 mm across for a scroll when 150 ms of event time pass
            before both move, and stops correcting it to a pinch at 300
            ms. Side by side, a pinch whose frames the VM stalled after
            the touch became a scroll whose fingers cancel out, so the
            window got nothing. 10 mm apart down the pad, only the
            fingers' directions decide, however late they move."""
            two_fingers([
                [(1500 - 30 * step, 1100), (2500 + 30 * step, 1500)]
                for step in range(40)
            ])


        def scroll():
            """Side by side, 15 mm apart, 30 mm down."""
            two_fingers([
                [(1700, 800 + 30 * step), (2300, 800 + 30 * step)]
                for step in range(40)
            ])


        def with_meta(gesture):
            """`gesture` with the left Meta key held."""
            keyboard.write(e.EV_KEY, e.KEY_LEFTMETA, 1)
            keyboard.syn()
            time.sleep(0.05)
            gesture()
            keyboard.write(e.EV_KEY, e.KEY_LEFTMETA, 0)
            keyboard.syn()


        os.mkfifo("/run/input")
        # A writer of its own, never written to, so the reader never
        # sees end of file between the test's writers: alone, it closed
        # and reopened after each, and a writer that opened in that gap
        # got EPIPE. The reader stays read-only text, which hands each
        # line over as it arrives.
        os.open("/run/input", os.O_RDWR | os.O_NONBLOCK)
        while True:
            with open("/run/input") as commands:
                for command in commands:
                    match command.split():
                        case ["move", dx, dy]:
                            mouse.write(e.EV_REL, e.REL_X, int(dx))
                            mouse.write(e.EV_REL, e.REL_Y, int(dy))
                            mouse.syn()
                        case ["key", name]:
                            keyboard.write(e.EV_KEY, KEYS[name], 1)
                            keyboard.syn()
                            time.sleep(0.05)
                            keyboard.write(e.EV_KEY, KEYS[name], 0)
                            keyboard.syn()
                        case ["swipe"]:
                            swipe()
                            log_gesture("swipe")
                        case ["pinch"]:
                            pinch()
                            log_gesture("pinch")
                        case ["meta", "pinch"]:
                            with_meta(pinch)
                            log_gesture("meta pinch")
                        case ["meta", "scroll"]:
                            with_meta(scroll)
                            log_gesture("meta scroll")
      '';
    };
    fonts.enableDefaultPackages = true;
  };
  testScript = ''
    import datetime as dt

    WAIT = dt.timedelta(seconds=300)
    CLIENT = (
        "su alice -c 'XDG_RUNTIME_DIR=/run/user/1000 "
        "WAYLAND_DISPLAY=$(basename $(ls /run/user/1000/wayland-[0-9] | head -1)) "
        "${self.packages.${system}.test-client}/bin/test-client --trace --title gestures' "
        ">/tmp/client.log 2>&1 &"
    )


    def say(command):
        machine.succeed(f"echo '{command}' >/run/input")


    def traced(pattern):
        """Whether the client's trace has a line matching `pattern`."""
        return machine.execute(f"grep -qE '{pattern}' /tmp/client.log")[0] == 0


    def the_window_has_the_pointer():
        machine.wait_until_succeeds("ls /run/user/1000/wayland-[0-9]", timeout=WAIT)
        machine.succeed(CLIENT)
        # Sized, so the shell has placed it on the monitor. The first
        # configure comes before the engine has a display, when the
        # pointer has nowhere to move.
        machine.wait_until_succeeds(
            "grep -qE 'configure\\([1-9]' /tmp/client.log", timeout=WAIT)

        def entered(_):
            # The simple shell opens the first window at the top left,
            # 320 by 240. Into the corner, then a little way back out,
            # each try.
            machine.succeed("for _ in $(seq 40); do echo 'move -100 -100' >/run/input; done")
            machine.succeed("for _ in $(seq 10); do echo 'move 8 8' >/run/input; done")
            return traced(r"wl_pointer@[0-9]+\.enter\(")

        retry(entered, timeout=dt.timedelta(seconds=60))


    def a_swipe_scrolls_with_fingers_and_stops():
        say("swipe")
        # `wl_pointer.axis_source` finger is 1, and the horizontal axis
        # is 1.
        retry(lambda _: traced(r"axis_source\(1\)"), timeout=dt.timedelta(seconds=30))
        assert traced(r"\baxis\([0-9]+, 1, "), "no horizontal finger scrolling"
        # The stop comes when the fingers lift, after the whole swipe's
        # scrolling has reached the client.
        try:
            retry(lambda _: traced(r"axis_stop\([0-9]+, 1\)"), timeout=dt.timedelta(seconds=30))
        except Exception:
            raise AssertionError("the horizontal axis never stopped")
        assert not traced(r"axis_discrete\("), "a finger scroll came with wheel steps"


    def the_pointer_is_drawn():
        """Whether a screenshot with the pointer differs from one without."""
        shoot = (
            "su alice -c 'XDG_RUNTIME_DIR=/run/user/1000 "
            "WAYLAND_DISPLAY=$(basename $(ls /run/user/1000/wayland-[0-9] | head -1)) "
            "grim {flag} /tmp/{name}.png'"
        )
        machine.succeed(shoot.format(flag="-c", name="with"))
        machine.succeed(shoot.format(flag="", name="without"))
        return machine.execute("cmp -s /tmp/with.png /tmp/without.png")[0] != 0


    def leaves():
        return int(machine.succeed(
            "grep -cE 'wl_pointer@[0-9]+\\.leave\\(' /tmp/client.log || true").strip())


    def the_pointer_hides_while_typing_and_after_a_pause():
        left = leaves()
        say("move 1 1")
        say("key shift")
        assert the_pointer_is_drawn(), "Shift alone hid the pointer"
        say("key a")
        try:
            retry(lambda _: not the_pointer_is_drawn(), timeout=dt.timedelta(seconds=10))
        except Exception:
            raise AssertionError("typing never hid the pointer")
        say("move 1 1")
        try:
            retry(lambda _: the_pointer_is_drawn(), timeout=dt.timedelta(seconds=10))
        except Exception:
            raise AssertionError("a move never showed the pointer")
        # `cursor_hide_after_ms` is 5000.
        try:
            retry(lambda _: not the_pointer_is_drawn(), timeout=dt.timedelta(seconds=30))
        except Exception:
            raise AssertionError("the pointer never hid after a pause")
        assert leaves() == left, "hiding the pointer took it off the window"


    def pinch_trace():
        """The client's pinch events, for a failure to show."""
        return machine.succeed(
            "grep -E 'pinch_(begin|update|end)\\(' /tmp/client.log | head -5 || true")


    def a_pinch_reaches_the_window():
        say("pinch")
        retry(lambda _: traced(r"pinch_begin\([0-9]+, 2\)"), timeout=dt.timedelta(seconds=30))
        # The updates follow the begin over the gesture's frames, so the trace
        # can hold the begin alone for a moment. Wait for an update as for the
        # begin.
        try:
            retry(lambda _: traced(r"pinch_update\("), timeout=dt.timedelta(seconds=10))
        except Exception:
            raise AssertionError(f"the pinch never updated:\n{pinch_trace()}")
        retry(lambda _: traced(r"pinch_end\([0-9]+, 0\)"), timeout=dt.timedelta(seconds=10))


    def counted(pattern):
        """How many of the client's trace lines match `pattern`."""
        return int(machine.succeed(
            f"grep -cE '{pattern}' /tmp/client.log || true").strip())


    def the_screen():
        """A screenshot without the pointer, to compare."""
        machine.succeed(
            "su alice -c 'XDG_RUNTIME_DIR=/run/user/1000 "
            "WAYLAND_DISPLAY=$(basename $(ls /run/user/1000/wayland-[0-9] | head -1)) "
            "grim /tmp/screen.png' && cp /tmp/screen.png /tmp/before.png")


    def the_screen_changed():
        machine.succeed(
            "su alice -c 'XDG_RUNTIME_DIR=/run/user/1000 "
            "WAYLAND_DISPLAY=$(basename $(ls /run/user/1000/wayland-[0-9] | head -1)) "
            "grim /tmp/screen.png'")
        return machine.execute("cmp -s /tmp/screen.png /tmp/before.png")[0] != 0


    def meta_magnifies_the_desk_instead(gesture, events):
        """Meta+`gesture` over the window magnifies the desk, and the
        window gets none of its `events`."""
        before = counted(events)
        say("move 1 1")
        the_screen()
        say(f"meta {gesture}")
        try:
            retry(lambda _: the_screen_changed(), timeout=dt.timedelta(seconds=30))
        except Exception:
            raise AssertionError(f"Meta+{gesture} never magnified the desk")
        assert counted(events) == before, f"Meta+{gesture} reached the window"


    machine.wait_for_unit("multi-user.target")
    try:
        the_window_has_the_pointer()
        a_swipe_scrolls_with_fingers_and_stops()
        a_pinch_reaches_the_window()
        the_pointer_hides_while_typing_and_after_a_pause()
        meta_magnifies_the_desk_instead("pinch", r"pinch_begin\(")
        meta_magnifies_the_desk_instead("scroll", r"\baxis\(")
    except Exception:
        machine.execute("systemctl stop getty@tty1.service; pkill -u alice; sleep 3")
        # The runner keeps only the tail of this output, so the
        # compositor and engine lines come last.
        for command in [
            "grep -vE 'frame\\(|motion\\(|release\\(|global\\(' /tmp/client.log | tail -15 | cut -c1-160",
            # Where a scroll's stop got lost: the engine's axis events as the
            # compositor took them, then as the client got them.
            "echo engine axes: $(grep -c 'pointer axis -> client' /tmp/domicile.log)"
            " stops: $(grep 'pointer axis -> client' /tmp/domicile.log | grep -c 'stop_[xy]=true')",
            "grep 'pointer axis -> client' /tmp/domicile.log | tail -8 | cut -c1-200",
            "echo client axes: $(grep -c 'axis(' /tmp/client.log) stops: $(grep -c 'axis_stop(' /tmp/client.log)",
            "grep -E 'axis' /tmp/client.log | tail -8 | cut -c1-120",
            "echo motions: $(grep -c 'motion(' /tmp/client.log)",
            "grep -E 'FATAL|Check failed|ERROR:.*domicile' /tmp/domicile.log | tail -4 | cut -c1-200 || true",
            "grep -vE '^\\[' /tmp/domicile.log | grep -v 'pointer axis -> client'"
            " | grep -iE 'pointer|focus|toplevel|seat|window' | tail -15 | cut -c1-200 || true",
            "grep -E '^\\[' /tmp/domicile.log | grep -iE 'pointer|cursor|test mouse|touchpad' | tail -12 | cut -c1-200 || true",
            "grep -E 'hides the pointer' /tmp/domicile.log | tail -3 | cut -c1-200 || true",
            # What libinput made of each gesture, and when the test sent it.
            "cat /tmp/input.log || true",
            "grep -E 'libinput: .*gesture: ' /tmp/domicile.log | tail -12 | cut -c1-200 || true",
        ]:
            print(f"$ {command}")
            print(machine.execute(f"{command} 2>&1")[1])
        raise
  '';
}

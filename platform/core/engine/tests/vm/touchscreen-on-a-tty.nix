
# A touchscreen on a tty: the engine's evdev touch path reads a uinput
# multitouch screen bound to the display in `input.pointers`, and a
# native window under the finger gets it as `wl_touch`. In Manganese,
# which binds swipes in from the side edges: a finger along the edge
# is replayed to the window, and one in from the left edge is the
# shell's and goes back to the workspace before. See
# docs/architecture/GESTURES.md#touchscreen.
#
# Runs the pinned engine, as `tty-on-a-card-with-no-3d.nix` does.
{ pkgs, nixpkgs, self, system, ... }:
pkgs.testers.runNixOSTest {
  name = "touchscreen-on-a-tty";
  nodes.machine = {
    imports = [ self.nixosModules.domicile ];
    programs.domicile.enable = true;
    virtualisation = {
      memorySize = 4096;
      cores = 2;
      # No EDID, so the head is named by its connector, `Virtual-1`,
      # as the config binds it.
      qemu.options = [ "-vga none" "-device virtio-gpu-pci,xres=1280,yres=800,edid=off" ];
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
          input.pointers = [ { device = "test touchscreen"; display = "Virtual-1"; } ];
        });
      in
      ''
        if [ "$(tty)" = /dev/tty1 ]; then
          mkdir -p ~/.config/domicile
          cp ${config} ~/.config/domicile/domicile.json
          export DOMICILE_ENGINE_ARGS="--log-level=0 --vmodule=*evdev*=1,*domicile*=1,*/domicile/*=1"
          export RUST_LOG=domicile_compositor=trace
          exec ${self.packages.${system}.manganese}/bin/manganese >/tmp/domicile.log 2>&1
        fi
      '';
    # A multitouch screen the engine takes for a touchscreen. The test
    # writes `tap X Y` or `drag X Y DX DY [STEPS]`, in the display's
    # pixels, a command per line to `/run/input`. Each drag's timing goes
    # to `/tmp/input.log`.
    hardware.uinput.enable = true;
    systemd.services.test-input = {
      wantedBy = [ "multi-user.target" ];
      before = [ "getty@tty1.service" ];
      serviceConfig.ExecStart = pkgs.writers.writePython3 "test-input"
        { libraries = [ pkgs.python3Packages.evdev ]; } ''
        import os
        import struct
        import time

        from evdev import AbsInfo, UInput, ecodes as e

        # The display, 1280 by 800, in 4096 units a side.
        WIDTH, HEIGHT, RANGE = 1280, 800, 4095
        screen = UInput(
            {
                e.EV_KEY: [e.BTN_TOUCH],
                e.EV_ABS: [
                    (e.ABS_X, AbsInfo(0, 0, RANGE, 0, 0, 0)),
                    (e.ABS_Y, AbsInfo(0, 0, RANGE, 0, 0, 0)),
                    (e.ABS_MT_SLOT, AbsInfo(0, 0, 9, 0, 0, 0)),
                    (e.ABS_MT_TRACKING_ID, AbsInfo(0, 0, 65535, 0, 0, 0)),
                    (e.ABS_MT_POSITION_X, AbsInfo(0, 0, RANGE, 0, 0, 0)),
                    (e.ABS_MT_POSITION_Y, AbsInfo(0, 0, RANGE, 0, 0, 0)),
                ],
            },
            name="test touchscreen",
            input_props=[e.INPUT_PROP_DIRECT],
        )
        tracking = 0
        # When each write of the current drag went out.
        sent = []


        def drag(x, y, dx, dy, steps):
            """One finger down at `x`, `y`, through `dx`, `dy` in `steps`,
            then up.

            The finger lands and takes its first step in one write. The
            engine gives a finger at an edge 250 ms to come 6% of the
            display in before it is the page's, and the VM can stall for
            longer, as in `touchpad-gestures-on-a-tty.nix`. Across a
            stall between two writes the finger sits still at the edge,
            so a swipe in from the edge takes its first step past 6%:
            then it is the shell's however late the rest of it comes."""
            global tracking
            tracking += 1
            path = [
                frame(x + dx * step / steps, y + dy * step / steps)
                for step in range(1, steps + 1)
            ]
            send([
                (e.EV_ABS, e.ABS_MT_SLOT, 0),
                (e.EV_ABS, e.ABS_MT_TRACKING_ID, tracking),
                (e.EV_KEY, e.BTN_TOUCH, 1),
                *frame(x, y),
            ], *path[:1])
            for events in path[1:]:
                send(events)
            send([
                (e.EV_ABS, e.ABS_MT_TRACKING_ID, -1),
                (e.EV_KEY, e.BTN_TOUCH, 0),
                (e.EV_SYN, e.SYN_REPORT, 0),
            ])
            log(f"drag {x} {y} {dx} {dy} {steps}")
            time.sleep(0.2)


        def frame(x, y):
            """The finger at the display's pixel `x`, `y`, as one frame's
            events."""
            x, y = at(x, y)
            return [
                (e.EV_ABS, e.ABS_MT_POSITION_X, x),
                (e.EV_ABS, e.ABS_MT_POSITION_Y, y),
                (e.EV_ABS, e.ABS_X, x),
                (e.EV_ABS, e.ABS_Y, y),
                (e.EV_SYN, e.SYN_REPORT, 0),
            ]


        def at(x, y):
            """The display's pixel `x`, `y` in the screen's units."""
            return round(x * RANGE / WIDTH), round(y * RANGE / HEIGHT)


        def send(*frames):
            """`frames` in one write, so the test's own sleeps and
            scheduling never come between them."""
            os.write(screen.fd, b"".join(
                struct.pack("llHHi", 0, 0, *event)
                for events in frames for event in events))
            sent.append(time.monotonic())
            time.sleep(0.012)


        def log(name):
            """How long a drag's writes took, and the longest wait between
            two: a stalled VM shows as one gap far over 12 ms."""
            longest = max(b - a for a, b in zip(sent, sent[1:]))
            with open("/tmp/input.log", "a") as out:
                out.write(
                    f"{name}: {len(sent)} writes over"
                    f" {(sent[-1] - sent[0]) * 1000:.0f} ms, longest gap"
                    f" {longest * 1000:.0f} ms\n")
            sent.clear()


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
                        case ["tap", x, y]:
                            drag(int(x), int(y), 0, 0, 0)
                        case ["drag", x, y, dx, dy]:
                            drag(int(x), int(y), int(dx), int(dy), 20)
                        case ["drag", x, y, dx, dy, steps]:
                            drag(int(x), int(y), int(dx), int(dy), int(steps))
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
        "${self.packages.${system}.test-client}/bin/test-client --trace --title touch' "
        ">/tmp/client.log 2>&1 &"
    )


    def say(command):
        machine.succeed(f"echo '{command}' >/run/input")


    def touch(command):
        """Says `command`, and waits until the screen has sent all of it:
        a step that went on while its finger still moved would race it."""
        sent = drags()
        say(command)
        retry(lambda _: drags() > sent, timeout=dt.timedelta(seconds=10))


    def drags():
        """How many drags the screen has sent, each a line of its log."""
        return int(machine.succeed(
            "if [ -e /tmp/input.log ]; then wc -l </tmp/input.log; else echo 0; fi").strip())


    def traced(pattern):
        """Whether the client's trace has a line matching `pattern`."""
        return machine.execute(f"grep -qE '{pattern}' /tmp/client.log")[0] == 0


    def downs():
        """How many fingers the client has had down."""
        return len(touched("down"))


    def a_finger_is_down():
        """Whether the client's last finger went down and is still there:
        neither lifted (`up`) nor taken back (`cancel`, which ends every
        point at once, with no up)."""
        last = machine.succeed(
            "grep -E 'wl_touch@[0-9]+\\.(down|up|cancel)\\(' /tmp/client.log | tail -1 || true")
        return ".down(" in last


    def touched(event):
        """The arguments of each `wl_touch` `event` the client heard."""
        lines = machine.succeed(
            f"grep -E 'wl_touch@[0-9]+\\.{event}\\(' /tmp/client.log || true")
        return [line.split("(", 1)[1].rstrip(")").split(", ")
                for line in lines.splitlines()]


    def downs_at_the_left():
        """Downs within the client's first 20 pixels. It draws 320 wide,
        stretched over the 1240-pixel window: a finger 10 pixels into the
        window lands about 2 in, one at the middle about 150."""
        return sum(1 for down in touched("down") if float(down[3]) < 20)


    def a_window_is_up():
        machine.wait_until_succeeds("ls /run/user/1000/wayland-[0-9]", timeout=WAIT)
        machine.succeed(CLIENT)
        # Sized, so the shell has placed it: Manganese tiles the
        # first window over the monitor, 20 pixels in from its sides.
        machine.wait_until_succeeds(
            "grep -qE 'configure\\([1-9]' /tmp/client.log", timeout=WAIT)


    def a_finger_reaches_the_window_as_touch():
        # Tried until one lands: the engine binds the screen to its
        # display once the compositor has sent the displays.
        def landed(_):
            touch("drag 600 400 60 40")
            return traced(r"wl_touch@[0-9]+\.up\(")

        retry(landed, timeout=dt.timedelta(seconds=60))
        assert traced(r"wl_touch@[0-9]+\.down\("), "no touch down"
        assert traced(r"wl_touch@[0-9]+\.touch_motion\("), "the finger never moved"
        assert traced(r"wl_touch@[0-9]+\.touch_frame\(\)"), "no touch frame"
        assert not traced(r"wl_pointer@[0-9]+\.button\("), "the finger was a click too"


    def a_finger_along_the_edge_is_the_windows():
        # Lands in the left edge's band, over the window past the
        # gap, and goes down along the edge: withheld, then replayed.
        # Its own down, at the window's left: a drag before it can
        # still be on its way when it is sent, and counting every down
        # would take that one's for it.
        before = downs_at_the_left()
        touch("drag 30 300 0 200")
        retry(lambda _: downs_at_the_left() > before, timeout=dt.timedelta(seconds=10))
        # Its finger up before the next step presses Meta: one that
        # lands while Meta is held is the shell's, to drag the window.
        # The edge drag came last, so nothing is left on its way.
        retry(lambda _: not a_finger_is_down(), timeout=dt.timedelta(seconds=10))


    def resumed():
        return int(machine.succeed(
            "grep -cE '\\.suspended\\(false\\)' /tmp/client.log || true").strip())


    def a_finger_in_from_the_edge_is_the_shells():
        # An empty workspace 2 hides the window. In from the left edge
        # is the workspace before, which shows it again, and the
        # window never has the finger: `workspace prev_on_output`
        # needs a workspace to step to, as sway's does. Its first step
        # is 100 pixels, past the 6% of the display that makes it a
        # swipe, so a stall in the VM cannot hold it at the edge.
        machine.send_key("meta_l-2")
        retry(lambda _: traced(r"\.suspended\(true\)"), timeout=dt.timedelta(seconds=30))
        before, shown = downs(), resumed()
        touch("drag 4 400 300 0 3")
        try:
            retry(lambda _: resumed() > shown, timeout=dt.timedelta(seconds=10))
        except Exception:
            raise AssertionError("the swipe did not change the workspace")
        assert downs() == before, "the window had the shell's finger"


    machine.wait_for_unit("multi-user.target")
    try:
        a_window_is_up()
        a_finger_reaches_the_window_as_touch()
        a_finger_along_the_edge_is_the_windows()
        a_finger_in_from_the_edge_is_the_shells()
    except Exception:
        machine.execute("systemctl stop getty@tty1.service; pkill -u alice; sleep 3")
        # The runner keeps only the tail of this output, so the
        # compositor and engine lines come last.
        for command in [
            "grep -E 'wl_(pointer|touch)@' /tmp/client.log | tail -10 | cut -c1-160 || true",
            "grep -E 'FATAL|Check failed|ERROR:.*domicile' /tmp/domicile.log | tail -4 | cut -c1-200 || true",
            "grep -E 'chrome -> host' /tmp/domicile.log | grep -v activity | tail -6 | cut -c1-200 || true",
            "grep -iE 'pointers|touchscreens bound' /tmp/domicile.log | tail -6 | cut -c1-200 || true",
            "grep -E 'suspended' /tmp/client.log | tail -4 | cut -c1-160 || true",
            "grep -iE 'gesture|workspace' /tmp/domicile.log | tail -6 | cut -c1-200 || true",
            "grep -E '^\\[' /tmp/domicile.log | grep -iE 'touch|finger|evdev' | tail -12 | cut -c1-200 || true",
            # When the test sent each drag: a stall shows as a long gap.
            "cat /tmp/input.log || true",
            # Whole, last: a page whose resize is never acked, and
            # what holds it. The cut lines above lose the reason.
            "grep -E 'domicile: (widget|compositor) ' /tmp/domicile.log | tail -8 || true",
        ]:
            print(f"$ {command}")
            print(machine.execute(f"{command} 2>&1")[1])
        raise
  '';
}

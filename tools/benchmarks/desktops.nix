# The benchmark's desktops: one NixOS VM test driver per desktop, each VM
# identical but for the desktop, plus the scripts that run them. See
# tools/benchmarks/README.md.
{ pkgs, nixpkgs, system, self }:
let
  inherit (pkgs) lib;
  unfree = import nixpkgs {
    inherit system;
    config.allowUnfreePredicate = pkg: builtins.elem (lib.getName pkg) [ "slack" ];
  };
  # From `unfree`, which allows Slack: the copy keeps its license.
  withoutElectron = self.lib.withoutElectron unfree;

  # The apps every desktop but Domicile installs: a browser, and Slack and
  # VSCodium on their own Electron.
  installs = [ pkgs.chromium unfree.slack pkgs.vscodium ];

  # The first is the page the browser shows, the same on every desktop (the
  # run checks): a still one, so no desktop redraws a page every frame where
  # another doesn't. Chromium shows the first page it's given, Domicile the
  # last it opens, so Domicile opens them in reverse.
  pages = [
    "https://news.ycombinator.com/"
    "https://en.wikipedia.org/wiki/Wayland_(protocol)"
    # One commit's tree, not the repository's front page, which changes
    # with every push (mid-night too).
    "https://github.com/cprussin/domicile/tree/59ced816861d7a44df86809e78d8607d788d3199"
  ];
  # Which engine build Domicile's VM gets (see engine-pin.nix): `official`,
  # optimized with PGO as Chrome ships, or `checked`, with DCHECKs on and no
  # PGO, which would slow Domicile down. Each run records it, and a run on
  # crux refuses the checked one.
  engineBuild =
    let
      checked = import ../../platform/core/engine/engine-release.nix;
      official = import ../../platform/core/engine/engine-official.nix;
    in
    if official.identity == checked.identity then "official" else "checked";

  # A small TypeScript project for the editor to open.
  project = ../../shells/manganese/window-management;

  # One reading of the whole VM, as JSON: memory in use, CPU ticks, load,
  # and the proportional memory of every process and of alice's.
  sample = pkgs.writeShellApplication {
    name = "bench-sample";
    runtimeInputs = [ pkgs.coreutils pkgs.gawk ];
    text = ''
      used=$(awk '/^MemTotal:/ { t = $2 } /^MemAvailable:/ { a = $2 } END { print t - a }' /proc/meminfo)
      read -r _ user nice system idle iowait irq softirq steal _ </proc/stat
      # The harness's own CPU at the same moment: the cgroup this sampler
      # runs in (the test driver's shell, with the page-work readers and
      # the apps' root parents), so the summary takes the harness's cost,
      # this walk's included, out of the VM's. The walk below costs more
      # with more processes, and a desktop mustn't be charged for it.
      harnessCgroup=$(cut -d: -f3 /proc/self/cgroup)
      # As a JSON string: systemd escapes unit names with backslashes.
      harnessCgroupJson=''${harnessCgroup//\\/\\\\}
      harnessCgroupJson=''${harnessCgroupJson//\"/\\\"}
      harness=$(awk '$1 == "usage_usec" { print $2 }' "/sys/fs/cgroup$harnessCgroup/cpu.stat")
      if [ -z "$harness" ]; then
        echo "bench-sample: read no CPU for the harness's cgroup" >&2
        exit 1
      fi
      # Steal is time the host gave to its other work (crux runs CI beside
      # the benchmark): not the desktop's, so not busy, but kept apart to
      # show how contended a run was.
      busy=$((user + nice + system + irq + softirq))
      total=$((busy + idle + iowait + steal))
      load=$(cut -d' ' -f1 /proc/loadavg)
      # Kernel threads have no memory to read, and a process can exit
      # between the glob and the read: getline skips both, where reading
      # them as awk's input files would end awk at the first.
      # Whose a process is comes from its real uid in `status`, not from
      # who owns its /proc directory: a process that made itself
      # non-dumpable, as Chromium's sandboxed processes do, has a
      # directory root owns.
      # PSS split by what backs it as well: anonymous memory, files
      # (programs' and libraries' code and data, which the kernel can drop
      # and read again, so MemAvailable counts it as available) and shared
      # memory.
      read -r all mine allAnon allFile allShmem mineAnon mineFile mineShmem < <(
        awk 'BEGIN {
          for (i = 1; i < ARGC; i++) {
            dir = ARGV[i]; uid = ""; pss = ""; anon = ""; file = ""; shmem = ""
            while ((getline line < (dir "/status")) > 0) {
              if (line ~ /^Uid:/) { split(line, field); uid = field[2] }
            }
            close(dir "/status")
            while ((getline line < (dir "/smaps_rollup")) > 0) {
              split(line, field)
              if (line ~ /^Pss:/) pss = field[2]
              else if (line ~ /^Pss_Anon:/) anon = field[2]
              else if (line ~ /^Pss_File:/) file = field[2]
              else if (line ~ /^Pss_Shmem:/) shmem = field[2]
            }
            close(dir "/smaps_rollup")
            if (pss == "") continue
            # A kernel without the split would table nothing as none.
            if (anon == "" || file == "" || shmem == "") {
              print "bench-sample: " dir "/smaps_rollup has no Pss_Anon, Pss_File or Pss_Shmem" > "/dev/stderr"
              exit 1
            }
            all += pss; allAnon += anon; allFile += file; allShmem += shmem
            if (uid == 1000) { mine += pss; mineAnon += anon; mineFile += file; mineShmem += shmem }
          }
          printf "%d %d %d %d %d %d %d %d\n", all, mine, allAnon, allFile, allShmem, mineAnon, mineFile, mineShmem
          exit
        }' /proc/[0-9]*
      )
      # Where the rest of the VM's memory is: the kernel's own, shared
      # memory no process maps (tmpfs files, graphics buffers), page tables.
      meminfo=$(awk -F'[: ]+' '
        $1 ~ /^(MemFree|Buffers|Cached|AnonPages|Mapped|Shmem|KReclaimable|Slab|SReclaimable|SUnreclaim|KernelStack|PageTables|SecPageTables|Unevictable|Mlocked|VmallocUsed|Percpu|Hugetlb|CmaTotal)$/ {
          printf "%s\"%s\":%d", sep, $1, $2; sep = ","
        }' /proc/meminfo)
      if [ "$all" -le 0 ]; then
        echo "bench-sample: read no process's memory" >&2
        exit 1
      fi
      printf '{"busyTicks":%d,"harnessCgroup":"%s","harnessUsec":%d,"stealTicks":%d,"totalTicks":%d,"usedKib":%d,"load1":%s,"pssKib":%d,"sessionPssKib":%d,"pssSplitKib":{"anon":%d,"file":%d,"shmem":%d},"sessionPssSplitKib":{"anon":%d,"file":%d,"shmem":%d},"meminfoKib":{%s}}\n' \
        "$busy" "$harnessCgroupJson" "$harness" "$steal" "$total" "$used" "$load" "$all" "$mine" "$allAnon" "$allFile" "$allShmem" "$mineAnon" "$mineFile" "$mineShmem" "$meminfo"
    '';
  };

  # The 25 programs holding the most proportional memory, as JSON: by name,
  # Chromium's processes by their type, and Domicile's Node hosts by the
  # script they run (Domicile runs each Electron app's main process, and its
  # children, on its engine's Node), so a sum says which part holds it.
  top = pkgs.writeShellApplication {
    name = "bench-top";
    runtimeInputs = [ pkgs.coreutils pkgs.gawk pkgs.gnugrep pkgs.gnused pkgs.jq ];
    text = ''
      for dir in /proc/[0-9]*; do
        # PSS, and the part of it files don't back (anonymous and shared
        # memory).
        read -r pss own < <(awk '
          /^Pss:/ { pss = $2 }
          /^Pss_(Anon|Shmem):/ { own += $2; seen++ }
          # "-" when the kernel has no split, so none is recorded.
          END { if (pss != "") print pss, (seen == 2 ? own : "-") }' "$dir/smaps_rollup" 2>/dev/null) || continue
        name=$(cat "$dir/comm" 2>/dev/null) || continue
        args=$(tr '\0' ' ' <"$dir/cmdline" 2>/dev/null) || continue
        type=$(grep -o -- '--type=[^ ]*' <<<"$args" | head -1 | cut -d= -f2) || true
        # A utility process by its service: the network, storage, audio.
        service=$(grep -o -- '--utility-sub-type=[^ ]*' <<<"$args" | head -1 | cut -d= -f2) || true
        type="$type''${service:+:$service}"
        # Node processes: Domicile's Electron hosts and the processes they
        # fork (the engine's program run as Node names its main thread
        # node-MainThread), and any other Electron run as Node; bun, for
        # runs from before the hosts moved off it.
        if [ "$name" = bun ] || [ "$name" = node-MainThread ]; then
          # The script it runs, not the sandbox loader it imports.
          type=$(sed -E 's/--import=[^ ]*//g' <<<"$args" | grep -oE '[^ /]+\.(ts|js|mjs|cjs)( |$)' | tail -1 | tr -d ' ') || true
          # Whose: Domicile's Slack host and editor host both run main.ts.
          app=$(grep -oE -m1 'slack|codium|vscode' <<<"$args" | head -1) || true
          type="$type''${app:+:$app}"
        fi
        [ -n "$pss" ] && printf '%s\t%s\t%s\n' "$pss" "$own" "$name''${type:+[$type]}"
      done |
        awk -F'\t' '{ sum[$3] += $1; if ($2 == "-") unsplit[$3] = 1; else own[$3] += $2 } END { for (name in sum) printf "%d\t%s\t%s\n", sum[name], (name in unsplit ? "-" : own[name] + 0), name }' |
        sort -rn | head -25 |
        jq -R -s 'split("\n") | map(select(length > 0) | split("\t") | { pssKib: (.[0] | tonumber), name: .[2] } + (if .[1] == "-" then {} else { ownKib: (.[1] | tonumber) } end))'
    '';
  };

  # Every thread's CPU ticks so far, one per line: a key, a label (program,
  # Chromium's process type, thread), and utime + stime. Read at each end of
  # the window, it says which threads spent the CPU. Also, per process, what
  # its children that exited spent (a program run every few seconds shows up
  # there, under whoever reaped it), and the kernel's interrupt time.
  threads = pkgs.writeShellApplication {
    name = "bench-threads";
    runtimeInputs = [ pkgs.coreutils pkgs.gnugrep ];
    text = ''
      for dir in /proc/[0-9]*; do
        program=$(cat "$dir/comm" 2>/dev/null) || continue
        # Chromium's children rewrite their command line as one string, so
        # the type is found among spaces as well as NULs.
        type=$(tr '\0' ' ' <"$dir/cmdline" 2>/dev/null | grep -o -- '--type=[^ ]*' | head -1) || true
        label="$program''${type:+[''${type#--type=}]}"
        if [ "$program" = bun ] || [ "$program" = node-MainThread ]; then
          # Whose, as bench-top tells them: Domicile's Slack host and editor
          # host are both the engine's Node (bun before).
          app=$(tr '\0' ' ' <"$dir/cmdline" 2>/dev/null | grep -oE -m1 'slack|codium|vscode' | head -1) || true
          label="$program''${app:+[$app]}"
        fi
        for task in "$dir"/task/[0-9]*; do
          stat=$(cat "$task/stat" 2>/dev/null) || continue
          thread=$(cat "$task/comm" 2>/dev/null) || continue
          # The fields after the name, which can hold spaces: state is the
          # first, so utime and stime are the 12th and 13th, and the
          # children's (process-wide) the 14th and 15th.
          read -r -a fields <<<"''${stat##*) }"
          printf '%s\t%s/%s\t%d\n' "$task" "$label" "$thread" "$((fields[11] + fields[12]))"
        done
        stat=$(cat "$dir/stat" 2>/dev/null) || continue
        read -r -a fields <<<"''${stat##*) }"
        printf '%s/children\t%s/(exited children)\t%d\n' "$dir" "$label" "$((fields[13] + fields[14]))"
      done
      read -r _ _ _ _ _ _ irq softirq _ </proc/stat
      printf 'kernel/irq\t(kernel)/irq\t%d\nkernel/softirq\t(kernel)/softirq\t%d\n' "$irq" "$softirq"
    '';
  };

  # Every process but kernel threads, one per line: its pid, start (clock
  # ticks after boot), uid, cgroup, program and command line (cut to 300).
  # Read at each end of the window, it says which lasting processes ended or
  # started again (benchmark.py's `process_changes`).
  processes = pkgs.writeShellApplication {
    name = "bench-processes";
    runtimeInputs = [ pkgs.coreutils pkgs.gnused ];
    text = ''
      for dir in /proc/[0-9]*; do
        stat=$(cat "$dir/stat" 2>/dev/null) || continue
        args=$(tr '\0' ' ' <"$dir/cmdline" 2>/dev/null) || continue
        # Kernel threads have no command line.
        [ -n "$args" ] || continue
        comm=$(cat "$dir/comm" 2>/dev/null) || continue
        cgroup=$(sed -n 's/^0:://p' "$dir/cgroup" 2>/dev/null) || continue
        uid=
        while read -r key value _; do
          if [ "$key" = Uid: ]; then uid=$value; break; fi
        done <"$dir/status" 2>/dev/null || continue
        [ -n "$uid" ] || continue
        # The fields after the name, which can hold spaces: state is the
        # first, so the start time is the 20th.
        read -r -a fields <<<"''${stat##*) }"
        # One line each: tabs and newlines in a name or argument as spaces.
        args=''${args//[$'\t\n']/ }
        comm=''${comm//[$'\t\n']/ }
        printf '%s\t%s\t%s\t%s\t%s\t%s\n' "''${dir#/proc/}" "''${fields[19]}" "$uid" "$cgroup" "$comm" "''${args:0:300}"
      done
    '';
  };

  # The errors and warnings a DevTools page has logged so far, given its
  # WebSocket address: one line each, its message whole (cut short only
  # once masked, by benchmark.py) and its first
  # frame's file (query left off, which can hold tokens) and line. Enabling
  # Runtime and Log replays what the page logged before anyone listened.
  # A logged function is named, never shown: its description is its source.
  console = pkgs.writeShellApplication {
    name = "bench-console";
    runtimeInputs = [ pkgs.coreutils pkgs.jq pkgs.websocat ];
    text = ''
      { printf '%s\n' '{"id":1,"method":"Runtime.enable"}' '{"id":2,"method":"Log.enable"}'; sleep 3; } |
        timeout 10 websocat -t -B 16777216 "$1" |
        jq -r '
          def where(url; line): " at \((url // "?") | sub("\\?.*"; "")):\(line // "?")";
          def short: tostring | split("\n")[0];
          if .method == "Runtime.exceptionThrown" then
            .params.exceptionDetails
            | "exception: \((.exception.description // .text) | short)"
              + where(.stackTrace.callFrames[0].url // .url; .stackTrace.callFrames[0].lineNumber // .lineNumber)
          elif .method == "Runtime.consoleAPICalled" and (.params.type == "error" or .params.type == "warning") then
            .params
            | "console.\(.type): \(.args | map(if .type == "function" then "function" else .value // .description // "" end | short) | join(" "))"
              + where(.stackTrace.callFrames[0].url; .stackTrace.callFrames[0].lineNumber)
          elif .method == "Log.entryAdded" and (.params.entry.level == "error" or .params.entry.level == "warning") then
            .params.entry | "log.\(.level): \(.text | short)" + where(.url; .lineNumber)
          else empty end' || true
    '';
  };

  # GNOME Shell takes screenshots and runs `Eval` only from callers it allows
  # by bus name, and gnome-screenshot hung. Its unsafe mode, which GNOME's
  # own tests use, allows any: this extension turns it on.
  gnomeUnsafeMode = pkgs.runCommand "bench-unsafe-mode" { } ''
    dir=$out/share/gnome-shell/extensions/bench-unsafe-mode@domicile-desktop.com
    mkdir -p $dir
    cat >$dir/metadata.json <<'JSON'
    {
      "uuid": "bench-unsafe-mode@domicile-desktop.com",
      "name": "Benchmark unsafe mode",
      "description": "Lets the benchmark take screenshots and focus windows.",
      "shell-version": ["${lib.versions.major pkgs.gnome-shell.version}"]
    }
    JSON
    cat >$dir/extension.js <<'JS'
    export default class {
      enable() {
        global.context.unsafe_mode = true;
      }

      disable() {
        global.context.unsafe_mode = false;
      }
    }
    JS
  '';

  # A screenshot on GNOME, from the Shell's own D-Bus call.
  gnomeScreenshot = pkgs.writeShellApplication {
    name = "bench-gnome-screenshot";
    runtimeInputs = [ pkgs.glib ];
    text = ''
      reply=$(gdbus call --session --dest org.gnome.Shell.Screenshot \
        --object-path /org/gnome/Shell/Screenshot \
        --method org.gnome.Shell.Screenshot.Screenshot false false "$1")
      case "$reply" in
        "(true,"*) ;;
        *) echo "the Shell took no screenshot: $reply" >&2; exit 1 ;;
      esac
    '';
  };

  # Gives the keyboard to the window whose class holds `$1`, on GNOME: it
  # doesn't focus a window started without an activation token.
  gnomeFocus = pkgs.writeShellApplication {
    name = "bench-gnome-focus";
    runtimeInputs = [ pkgs.coreutils pkgs.glib ];
    # `global.get_current_time()` is 0 outside an event, and mutter's focus
    # stealing prevention ignores an activation at time 0, so this takes a
    # current timestamp instead, then checks which window has the focus.
    text = ''
      shell_eval() {
        gdbus call --session --dest org.gnome.Shell \
          --object-path /org/gnome/Shell --method org.gnome.Shell.Eval "$1"
      }
      reply=$(shell_eval "global.display.list_all_windows().find((w) => (w.get_wm_class() ?? \"\").toLowerCase().includes(\"$1\")).activate(global.display.get_current_time_roundtrip())")
      case "$reply" in
        "(true,"*) ;;
        *) echo "couldn't focus $1: $reply" >&2; exit 1 ;;
      esac
      sleep 0.5
      focused=$(shell_eval "global.display.focus_window?.get_wm_class() ?? 'nothing'")
      case "''${focused,,}" in
        "(true,"*"$1"*) ;;
        *) echo "activated $1, but the focus is on $focused" >&2; exit 1 ;;
      esac
    '';
  };

  # Lays the apps' windows side by side in equal columns over the work area,
  # in the order they opened, on the desktops that would otherwise open them
  # at their own sizes and overlap: a covered window isn't drawn, which would
  # spare that desktop work the tiling desktops do. Prints how many it laid.
  gnomeArrange = pkgs.writeShellApplication {
    name = "bench-gnome-arrange";
    runtimeInputs = [ pkgs.glib ];
    text = ''
      gdbus call --session --dest org.gnome.Shell \
        --object-path /org/gnome/Shell --method org.gnome.Shell.Eval '
          const windows = global.display.list_all_windows()
            .filter((w) => w.get_window_type() === 0 /* Meta.WindowType.NORMAL */)
            .sort((a, b) => a.get_stable_sequence() - b.get_stable_sequence());
          const area = global.workspace_manager.get_active_workspace()
            .get_work_area_for_monitor(global.display.get_primary_monitor());
          const width = Math.floor(area.width / windows.length);
          windows.forEach((w, i) => {
            // Mutter 49 dropped the flags; before it, 3 is both directions.
            if (w.is_maximized ? w.is_maximized() : w.get_maximized()) {
              try { w.unmaximize(); } catch { w.unmaximize(3); }
            }
            w.move_resize_frame(true, area.x + i * width, area.y, width, area.height);
          });
          windows.length' >/dev/null
      # Where the windows ended up, once their clients took the new sizes:
      # the run checks none overlaps another or leaves the screen. Eval
      # answers its value as JSON already.
      sleep 2
      reply=$(gdbus call --session --dest org.gnome.Shell \
        --object-path /org/gnome/Shell --method org.gnome.Shell.Eval '
          global.display.list_all_windows()
            .filter((w) => w.get_window_type() === 0)
            .map((w) => { const r = w.get_frame_rect(); return [r.x, r.y, r.width, r.height]; })')
      case "$reply" in
        "(true, '"*) printf '%s\n' "$reply" | sed -E "s/^\(true, '(.*)'\)$/\1/" ;;
        *) echo "Shell gave no window places: $reply" >&2; exit 1 ;;
      esac
    '';
  };

  # Hides GNOME Shell's overview, which it opens at login and which holds
  # the keyboard and shows the windows as thumbnails: a user leaves it on
  # their first click. Waits until it's gone.
  gnomeReady = pkgs.writeShellApplication {
    name = "bench-gnome-ready";
    runtimeInputs = [ pkgs.glib pkgs.coreutils ];
    text = ''
      for _ in $(seq 60); do
        reply=$(gdbus call --session --dest org.gnome.Shell \
          --object-path /org/gnome/Shell --method org.gnome.Shell.Eval \
          'Main.overview.hide(); Main.overview.visible || Main.overview.animationInProgress')
        if [ "$reply" = "(true, 'false')" ]; then
          exit 0
        fi
        sleep 1
      done
      echo "GNOME Shell's overview won't close: $reply" >&2
      exit 1
    '';
  };

  plasmaArrange = pkgs.writeShellApplication {
    name = "bench-plasma-arrange";
    runtimeInputs = [ pkgs.glib pkgs.gnused pkgs.coreutils pkgs.systemd pkgs.jq ];
    text = ''
      script=$(mktemp --suffix .js)
      cat >"$script" <<'JS'
      const windows = workspace.windowList().filter((w) => w.normalWindow);
      const area = workspace.clientArea(KWin.MaximizeArea, workspace.activeScreen, workspace.currentDesktop);
      const width = Math.floor(area.width / windows.length);
      windows.forEach((w, i) => {
        w.setMaximize(false, false);
        w.frameGeometry = { x: area.x + i * width, y: area.y, width, height: area.height };
      });
      JS
      reply=$(gdbus call --session --dest org.kde.KWin --object-path /Scripting \
        --method org.kde.kwin.Scripting.loadScript "$script" "bench-arrange-$$")
      # gdbus prints an int32 bare: "(0,)".
      id=$(printf '%s' "$reply" | sed -E 's/^\((int32 )?(-?[0-9]+),\)$/\2/')
      case "$id" in
        ""|-*|*[!0-9]*) echo "KWin didn't load the script: $reply" >&2; exit 1 ;;
      esac
      gdbus call --session --dest org.kde.KWin --object-path "/Scripting/Script$id" \
        --method org.kde.kwin.Script.run >/dev/null
      # Where the windows ended up, once their clients took the new sizes:
      # the run checks none overlaps another or leaves the screen. KWin's
      # window runner lists the normal windows, by `<action>_<uuid>`.
      sleep 2
      places=$(busctl --user --json=short call org.kde.KWin /WindowsRunner org.kde.krunner1 Match s window |
        jq -r '.data[0][][0] | sub("^[0-9]+_"; "")' |
        while read -r uuid; do
          busctl --user --json=short call org.kde.KWin /KWin org.kde.KWin getWindowInfo s "$uuid"
        done |
        jq -c -s 'map(.data[0] | [.x.data, .y.data, .width.data, .height.data])')
      # Unloaded once it has run, so KWin keeps no script engine for it
      # through the window.
      gdbus call --session --dest org.kde.KWin --object-path /Scripting \
        --method org.kde.kwin.Scripting.unloadScript "bench-arrange-$$" >/dev/null
      printf '%s\n' "$places"
    '';
  };

  # Opens Domicile's browser pages, all from one command in the session, as
  # Chromium elsewhere gets all of its pages in one: the first, then, once
  # its window has the keyboard, splits it out beside Slack if open (manganese
  # would tab it with Slack's window), then the rest, as tabs of its group.
  # Waits in the VM, polling tightly, so the browser's launch time holds
  # none of the test driver's round trips.
  domicileOpenPages = pkgs.writeShellApplication {
    name = "bench-domicile-open-pages";
    runtimeInputs = [ pkgs.jq pkgs.coreutils ];
    text = ''
      first=$1
      shift
      domicile open "$first"
      until domicile list-windows --json |
        jq -e --arg page "$first" 'any(.[]; .focused and ((.url // "") | startswith($page)))' >/dev/null; do
        if ((SECONDS > 120)); then
          echo "$first's window never had the keyboard" >&2
          exit 1
        fi
        sleep 0.05
      done
      domicile send-shell split h
      for page in "$@"; do
        domicile open "$page"
      done
    '';
  };

  # Hyprland's default dwindle layout gives the first window half the screen
  # and stacks the rest, where the other desktops give each app an equal
  # column: this floats each window into the equal column its default
  # gaps and borders would give it tiled below the bar's reserved strip
  # (the example config's gaps_out 20,
  # gaps_in 5, border_size 2: 20 px from the screen's edges, 10 between
  # columns, a 2 px border drawn around each window), through Hyprland's
  # Lua API (`hl.dsp.window.*`, 0.55 and on), then answers each window's
  # place, as the GNOME and Plasma helpers do.
  hyprlandArrange = pkgs.writeShellApplication {
    name = "bench-hyprland-arrange";
    runtimeInputs = [ pkgs.hyprland pkgs.jq pkgs.coreutils ];
    text = ''
      # The bar's reserved strip at the top, which tiling keeps clear.
      top=$(hyprctl --instance 0 monitors -j | jq -e '.[0].reserved[1]')
      if [ "$top" -le 0 ]; then
        echo "Hyprland reserves no room for its bar: $top" >&2
        exit 1
      fi
      hyprctl --instance 0 eval "local top = $top"'; local windows = {}; for _, w in ipairs(hl.get_windows()) do if w.mapped and not w.hidden then table.insert(windows, w) end end; local outer, inner, border = 20, 5, 2; local column = (1920 - 2 * outer - (#windows - 1) * 2 * inner) / #windows; for i, w in ipairs(windows) do hl.dispatch(hl.dsp.window.float({ action = "enable", window = w })); hl.dispatch(hl.dsp.window.resize({ x = math.floor(column - 2 * border), y = 1080 - top - 2 * outer - 2 * border, window = w })); hl.dispatch(hl.dsp.window.move({ x = math.floor(outer + (i - 1) * (column + 2 * inner) + border), y = top + outer + border, window = w })) end' >&2
      sleep 2
      clients=$(hyprctl --instance 0 clients -j)
      # The Lua said nothing back if it failed: every window must be floated.
      if ! jq -e '[.[] | select(.mapped and (.hidden | not)) | .floating] | all' <<<"$clients" >/dev/null; then
        echo "Hyprland didn't float every window: $clients" >&2
        exit 1
      fi
      jq -c '[.[] | select(.mapped and (.hidden | not)) | [.at[0], .at[1], .size[0], .size[1]]]' <<<"$clients"
    '';
  };

  # Starts an app the way GNOME Shell's own launcher does, with an activation
  # token from Shell: mutter gives the keyboard only to a window that brings
  # one, and the other desktops here focus a new window anyway.
  gnomeLaunch = pkgs.writeShellApplication {
    name = "bench-gnome-launch";
    runtimeInputs = [ pkgs.glib pkgs.gnused ];
    text = ''
      # The app, past `bench-stamp <file>` when the benchmark times it.
      app=$1
      if [ "$1" = bench-stamp ]; then app=$3; fi
      reply=$(gdbus call --session --dest org.gnome.Shell \
        --object-path /org/gnome/Shell --method org.gnome.Shell.Eval \
        "global.create_app_launch_context(0, -1).get_startup_notify_id(Gio.AppInfo.get_all().find((a) => (a.get_executable() ?? \"\").split(\"/\").pop() === \"$app\"), [])")
      case "$reply" in
        "(true, '\""*) ;;
        *) echo "Shell gave no activation token for $app: $reply" >&2; exit 1 ;;
      esac
      token=$(printf '%s' "$reply" | sed -E "s/^\(true, '\"(.*)\"'\)$/\1/")
      export XDG_ACTIVATION_TOKEN="$token" DESKTOP_STARTUP_ID="$token"
      exec "$@"
    '';
  };

  # Evaluates a JavaScript expression in a DevTools page, given its WebSocket
  # address, awaiting a promise, and prints the value as JSON. With `--front`
  # in place of the expression it instead brings the page's tab to the front
  # and gives it the browser's own focus. With `--profile <seconds>` it prints
  # a JS CPU profile of the page over that many seconds (a .cpuprofile).
  # With `--work <file>` it prints how much the page did until that file
  # exists: DevTools' Performance metrics' growth (task, script, layout and
  # style time; layout and style counts).
  evaluate = pkgs.writers.writePython3Bin "bench-eval" {
    libraries = [ pkgs.python3Packages.websockets ];
  } ''
    import asyncio
    import json
    import os
    import sys
    import time

    from websockets.asyncio.client import connect


    async def profile(address, seconds):
        async with connect(address, max_size=None) as page:
            calls = [
                ("Profiler.enable", {}),
                ("Profiler.setSamplingInterval", {"interval": 100}),
                ("Profiler.start", {}),
            ]
            for number, (method, params) in enumerate(calls, 1):
                request = {"id": number, "method": method, "params": params}
                await page.send(json.dumps(request))
                while json.loads(await page.recv()).get("id") != number:
                    pass
            await asyncio.sleep(seconds)
            await page.send(json.dumps({"id": 9, "method": "Profiler.stop"}))
            while True:
                answer = json.loads(await page.recv())
                if answer.get("id") == 9:
                    break
        if "error" in answer:
            raise RuntimeError(answer["error"])
        print(json.dumps(answer["result"]["profile"]))


    WORK = (
        "TaskDuration",
        "ScriptDuration",
        "LayoutDuration",
        "RecalcStyleDuration",
        "LayoutCount",
        "RecalcStyleCount",
    )


    async def work(address, stop):
        async with connect(address, max_size=None) as page:
            async def call(number, method):
                await page.send(json.dumps({"id": number, "method": method}))
                while True:
                    answer = json.loads(await page.recv())
                    if answer.get("id") == number:
                        break
                if "error" in answer:
                    raise RuntimeError(answer["error"])
                return answer["result"]

            def read(result):
                return {m["name"]: m["value"] for m in result["metrics"]}

            await call(1, "Performance.enable")
            before = read(await call(2, "Performance.getMetrics"))
            start = time.monotonic()
            # Ready: the run starts its window once every reader is.
            open(stop + "-ready-" + str(os.getpid()), "w").close()
            while not os.path.exists(stop):
                # Drains the page's events, so none back up the socket.
                try:
                    await asyncio.wait_for(page.recv(), 0.5)
                except TimeoutError:
                    pass
            after = read(await call(3, "Performance.getMetrics"))
            seconds = time.monotonic() - start
        grown = {name: round(after[name] - before[name], 3) for name in WORK}
        print(json.dumps({"seconds": round(seconds, 2), **grown}))


    async def main(address, expression):
        if expression == "--profile":
            await profile(address, float(sys.argv[3]))
            return
        if expression == "--work":
            await work(address, sys.argv[3])
            return
        if expression == "--front":
            request = {"id": 1, "method": "Page.bringToFront"}
        elif expression == "--gpu":
            # On a browser's own endpoint: what its GPU process does in
            # hardware, from chrome://gpu's feature status.
            request = {"id": 1, "method": "SystemInfo.getInfo"}
        else:
            request = {
                "id": 1,
                "method": "Runtime.evaluate",
                "params": {
                    "expression": expression,
                    "awaitPromise": True,
                    "returnByValue": True,
                },
            }
        async with connect(address, max_size=None) as page:
            await page.send(json.dumps(request))
            while True:
                answer = json.loads(await page.recv())
                if answer.get("id") == 1:
                    break
        if "error" in answer:
            raise RuntimeError(answer["error"])
        result = answer["result"]
        if expression == "--front":
            return
        if expression == "--gpu":
            print(json.dumps(result["gpu"]["featureStatus"]))
            return
        if "exceptionDetails" in result:
            raise RuntimeError(result["exceptionDetails"])
        print(json.dumps(result["result"].get("value")))


    asyncio.run(main(sys.argv[1], sys.argv[2]))
  '';

  # Writes the time to a file, then runs the command: the launch clock
  # starts here, after any of the desktop's own steps before an app starts
  # (GNOME's activation token), so those steps don't count.
  stamp = pkgs.writeShellApplication {
    name = "bench-stamp";
    runtimeInputs = [ pkgs.coreutils ];
    text = ''
      date +%s.%N >"$1"
      shift
      exec "$@"
    '';
  };

  # Runs a command in the session's environment: the compositor's own as
  # it started (not what some compositors add for their children later),
  # whole, which root copies to /tmp/session-environ
  # first (Hyprland's isn't readable by its own user), and nothing of the
  # test driver's root shell (its DISPLAY, PAGER and the like), then its
  # Wayland socket and the user bus.
  inSession = pkgs.writeShellApplication {
    name = "in-session";
    runtimeInputs = [ pkgs.coreutils ];
    text = ''
      vars=()
      bus=unix:path=/run/user/1000/bus
      path=/run/current-system/sw/bin
      while IFS= read -r -d "" var; do
        case "$var" in
          # The compositor's own: a socket or fd handed to it alone.
          WAYLAND_SOCKET=* | NOTIFY_SOCKET=* | LISTEN_*) ;;
          DBUS_SESSION_BUS_ADDRESS=*) bus=''${var#*=} ;;
          PATH=*) path=''${var#*=} ;;
          *) vars+=("$var") ;;
        esac
      done </tmp/session-environ
      sockets=(/run/user/1000/wayland-[0-9])
      # XDG_SESSION_TYPE: a tty login says `tty`, and Chromium's ozone hint
      # then picks X11: the apps would run in Xwayland rather than on the
      # desktop. NIXOS_OZONE_WL: nixpkgs' Chromium, Slack and VSCodium
      # wrappers run on Wayland with it.
      exec env -i "''${vars[@]}" \
        XDG_RUNTIME_DIR=/run/user/1000 \
        XDG_SESSION_TYPE=wayland \
        DBUS_SESSION_BUS_ADDRESS="$bus" \
        WAYLAND_DISPLAY="$(basename "''${sockets[0]}")" \
        NIXOS_OZONE_WL=1 \
        PATH="/etc/profiles/per-user/alice/bin:/run/current-system/sw/bin:$path" \
        "$@"
    '';
  };

  # What every desktop's apps are run with when Domicile isn't the desktop.
  ownApps = let
  slackCommand = [ "slack" "-s" "--password-store=basic" "--user-data-dir=/home/alice/.local/share/bench/slack"
                   "--remote-debugging-port=9223" ];
  apps = {
    # Each app gets its own profile: Slack refuses to launch with
    # --remote-debugging-port on its default profile, and Chromium-based apps
    # are moving the same way, so none of them rely on the default.
    browser = [
      ([ "chromium" "--no-first-run" "--no-default-browser-check" "--password-store=basic"
         "--user-data-dir=/home/alice/.local/share/bench/chromium"
         # As Domicile's engine starts: without it, Chromium starts its
         # on-device model service about 3 minutes in, inside the measured
         # window, to rate the GPU for models no page here uses.
         "--optimization-guide-performance-class=8"
         # No component updates, as the engine gets too: the engine's
         # patch 0291 still updates 7 components a page may need about a
         # minute in, and Chromium would update more.
         "--disable-component-update"
         # What the engine's patch 0291 turns off: no network time from
         # Google, no preconnect to the search engine, no AI Mode check.
         # A name this Chromium doesn't know is ignored.
         "--disable-features=NetworkTimeServiceQuerying,PreconnectToSearch,AimEnabled"
         "--remote-debugging-port=9222" ] ++ pages)
    ];
    browserDevtoolsPort = 9222;
    # `-s` as nixpkgs' slack.desktop gives it, which is what Domicile runs
    # (its `domicile open --electron slack.desktop` runs that entry's
    # command), so Slack gets the same flags of its own on every desktop.
    slack = slackCommand;
    # The sign-in link, handed to the running Slack (benchmark.py's
    # sign_in_slack): a second Slack process passes it to the first.
    slackLink = slackCommand ++ [ "@LINK@" ];
    # Slack's main process, which the hand-off must leave alone: in any
    # control group (`cgroup`, a regex; null for any).
    slackMain = { has = [ "--user-data-dir=/home/alice/.local/share/bench/slack" ]; lacks = [ "--type=" ]; cgroup = null; };
    # The control groups the hand-off's processes land in (regexes) besides
    # its own scope (benchmark.py's HAND_OFF_SCOPE), which holds the second
    # Slack and all it forks.
    slackLinkScopes = [ ];
    slackDevtoolsPort = 9223;
    editor = [ "codium" "--disable-workspace-trust" "--password-store=basic"
               "--user-data-dir=/home/alice/.local/share/bench/codium"
               "--remote-debugging-port=9224" "${project}" ];
    editorDevtoolsPort = 9224;
    # The other desktops show every window they open, so there's nothing to
    # arrange.
    split = null;
  }; in apps // {
    # Every flag each app is given, by its DevTools port: the run fails if
    # the process holding the port wasn't started with all of them.
    # The apps run on their own Electron: no Electron hosts.
    hostFlags = { };
    flags = let given = lib.filter (lib.hasPrefix "-"); in {
      "9222" = given (lib.head apps.browser);
      "9223" = given apps.slack;
      "9224" = given apps.editor;
    };
  };

  # The config NixOS gives sway (/etc/sway/config), its bar's clock to the
  # minute: a line printed only when the minute changes (swaybar redraws on
  # each line), from one read of the clock; and mako started.
  swayConfig = default: let
    seconds = "    status_command while date +'%Y-%m-%d %X'; do sleep 1; done";
    minutes = pkgs.writeText "sway-bar-clock" "    status_command while t=$(date +'%-S %Y-%m-%d %H:%M'); do echo \${t#* }; sleep $((60 - \${t%% *})); done\n";
  in pkgs.runCommand "sway-config" { } ''
    grep -qxF ${lib.escapeShellArg seconds} ${default} \
      || { echo "sway's default bar clock changed: update swayConfig" >&2; exit 1; }
    while IFS= read -r line; do
      if [ "$line" = ${lib.escapeShellArg seconds} ]; then
        cat ${minutes}
      else
        printf '%s\n' "$line"
      fi
    done <${default} >$out
    # A notification server, as GNOME, Plasma and Domicile have their own
    # (and the run gives Hyprland mako too).
    echo "exec ${pkgs.mako}/bin/mako --config ${makoConfig}" >>$out
  '';

  # mako for sway and Hyprland: its defaults, but that a notification goes
  # after 5 seconds, as Plasma's popups do (GNOME's go after 4, Domicile's
  # after 6; mako's default keeps it until dismissed).
  makoConfig = pkgs.writeText "mako-config" "default-timeout=5000\n";

  # Hyprland's bar (see `hyprland` below).
  hyprlandBar = pkgs.writeText "hyprland-bar.lua" ''

    hl.on("hyprland.start", function ()
      hl.exec_cmd("${pkgs.waybar}/bin/waybar")
      hl.exec_cmd("${pkgs.mako}/bin/mako --config ${makoConfig}")
    end)
  '';
  waybarConfig = pkgs.writeText "waybar.jsonc" (builtins.toJSON {
    layer = "top";
    position = "top";
    modules-left = [ "hyprland/workspaces" ];
    modules-right = [ "tray" "clock" ];
    clock = { interval = 60; format = "{:%Y-%m-%d %H:%M}"; tooltip = false; };
  });

  ttyLogin = command: {
    services.getty.autologinUser = "alice";
    environment.loginShellInit = ''
      if [ "$(tty)" = /dev/tty1 ]; then
        ${command}
      fi
    '';
  };

  # `gpu`: drawn on the host's card through virgl, rather than in software.
  desktops = gpu: {
    # No desktop: what the VM itself costs.
    console = {
      compositor = null;
      apps = ownApps;
      screenshot = null;
      module = ttyLogin "true";
    };

    domicile = {
      compositor = "bin/domicile-compositor( |$)";
      # What draws the desktop on a GPU run: the engine's GPU process
      # composites the shell, the pages and the apps' windows. Elsewhere,
      # the compositor.
      drawers = [ "--type=gpu-process" ];
      apps = {
        # Every page from one command: see `domicileOpenPages`. Hacker
        # News, the page every desktop shows, last.
        browser = [ ([ "bench-domicile-open-pages" ] ++ lib.reverseList pages) ];
        browserDevtoolsPort = 9222;
        # Through the compositor, as the editor below, from its desktop
        # entry. Then the link, which the compositor hands a second,
        # short-lived host in a scope of its own, which passes it to the
        # running app.
        slack = [ "domicile" "exec" "domicile" "open" "--electron" "slack.desktop" ];
        slackLink = [ "domicile" "open" "@LINK@" ];
        # Slack's Electron host, which the hand-off must leave alone, in a
        # scope the compositor made for it: then the hand-off's host gets
        # one of its own too, which the check below can see.
        slackMain = { has = [ "electron/src/main.ts" "/lib/slack/resources" ]; lacks = [ ]; cgroup = "/app-domicile-[^/]*\\.scope$"; };
        # Besides the hand-off's own scope (`domicile open`), the
        # compositor's new scope for the second host: nothing else starts
        # through the compositor while Slack signs in.
        slackLinkScopes = [ "/app-domicile-[^/]*\\.scope$" ];
        slackDevtoolsPort = 9222;
        # Through the compositor, as its launcher starts an app: with the
        # environment it gives its clients (without the engine's libraries,
        # with its desktop name), not its own. The launch clock starts
        # before the hand-off, so that hop counts against Domicile.
        editor = [ "domicile" "exec" "domicile" "open" "--electron" "codium.desktop" "--"
                   "codium" "--disable-workspace-trust" "${project}" ];
        # Manganese opens each window as a tab of the focused group, so only
        # one would show while the other desktops show them all. Slack, the
        # browser's pages and the editor each get a group, side by side.
        editorDevtoolsPort = 9222;
        split = [ "domicile" "send-shell" "split" "h" ];
        # The engine holds every app's DevTools port; its flags, from
        # DOMICILE_ENGINE_ARGS below. The run fails without them.
        # And the ones its launcher gives it (`spawn.rs`) that stock
        # Chromium is given here too.
        flags."9222" = [ "--remote-debugging-port=9222" "--disable-field-trial-config" "--disable-component-update"
                         "--password-store=basic" "--optimization-guide-performance-class=8" ];
        # Each app's Electron host, known by its package's resources, and
        # the flags the run gives that app (Slack's `-s` from its desktop
        # entry): the run fails if no host runs with all of them.
        hostFlags = {
          slack = { resources = "/lib/slack/resources"; flags = [ "-s" ]; };
          editor = { resources = "/lib/vscode/resources"; flags = [ "--disable-workspace-trust" ]; };
        };
        windows = [ "domicile" "list-windows" "--json" ];
      };
      screenshot = [ "domicile" "screenshot" ];
      tools = [ domicileOpenPages ];
      # Its browser is the engine, and it runs Slack and VSCodium on the
      # engine too, so it installs neither Chromium nor their Electron.
      installs = [
        (withoutElectron { package = unfree.slack; program = "lib/slack/slack"; })
        (withoutElectron { package = pkgs.vscodium; program = "lib/vscode/codium"; keep = [ "bin" ]; })
      ];
      module.imports = [
        {
          imports = [ self.nixosModules.domicile ];
          programs.domicile.enable = true;
          # What NixOS gives every other desktop here (their modules turn it
          # on): PipeWire with its Pulse and ALSA servers, speech-dispatcher's
          # socket, the graphics drivers in /run/opengl-driver, xdg-utils,
          # NixOS's icons and the X11 keyboard config.
          services.graphical-desktop.enable = true;
          xdg.portal.enable = true;
          users.users.alice.extraGroups = [ "domicile" ];
          # No casting to TVs, as no other desktop here looks for them: no
          # Avahi or Miracast port, and no Miracast service for the bar's
          # cast item to start (masked, so its D-Bus start fails and the
          # item lists no TVs). Google Cast is off by policy in every
          # browser (see `machine`).
          programs.domicile.miracast = false;
          systemd.user.units."domicile-miracast.service".enable = false;
        }
        (ttyLogin (
          let
            config = pkgs.writeText "domicile.json" (builtins.toJSON {
              electron.apps = [ "slack.desktop" "codium.desktop" ];
              # No file index, as GNOME's and Plasma's are off here and sway
              # and Hyprland have none: on a fresh boot each would walk the
              # whole home during the window.
              files.omit = [ "**" ];
              # Light, as every other desktop here is by default: Domicile's
              # default is dark, which pages follow (prefers-color-scheme),
              # and a dark page is other CSS and images than a light one.
              # The run records each page's scheme and compares them.
              theme.mode = "light";
              # The browser does what stock Chromium does with its pages: no
              # ad, tracker or cookie-banner lists fetched or applied, and
              # none of the protections Chromium lacks. Those it has by
              # default (popup blocking, local IPs hidden in WebRTC) stay:
              # ad blocking stays `standard` (its default, written out) with
              # no lists, as popup blocking is off wherever ad blocking is
              # `off`. The profiles' names and colors are the defaults.
              # The same features as the other desktops, not each one's
              # defaults: a clock to the minute (GNOME's and Plasma's, and
              # sway's and Hyprland's bars here), one still wallpaper (none of the others
              # changes theirs), and no night light (GNOME and Plasma ship it
              # off; on its schedule it would tint some runs and not others,
              # by the hour each falls in).
              shell_options = {
                clock.seconds = false;
                wallpaper.rotate = false;
                nightLight.schedule = "off";
              };
              browser = {
                block_lists = [ ];
                cookie_banner_lists = [ ];
                scriptlet_resources = null;
                profiles = {
                  default = {
                    name = "Default";
                    color = "#0f766e";
                    protections = {
                      block_ads_and_trackers = "standard";
                      block_third_party_cookies = false;
                      global_privacy_control = false;
                      remove_tracking_from_links = false;
                      hide_device_details = false;
                      hide_cookie_banners = false;
                    };
                  };
                  private = { name = "Private"; color = "#a78bfa"; private = true; };
                };
              };
            });
          in
          ''
            mkdir -p ~/.config/domicile
            cp ${config} ~/.config/domicile/domicile.json
            # No field-trial testing config: Domicile's engine builds it in
            # (its experiments), and nixpkgs' Chromium leaves it out, so
            # the engine runs here with none of its studies, as Chromium does.
            # No component updates, as stock Chromium gets too.
            export DOMICILE_ENGINE_ARGS="--remote-debugging-port=9222 --disable-field-trial-config --disable-component-update"
            exec ${self.packages.${system}.manganese}/bin/manganese >/tmp/desktop.log 2>&1
          ''))
      ];
    };

    sway = {
      compositor = "(^|/)sway( |$)";
      # The compositor itself, not a helper whose name starts the same.
      drawers = [ "(^|/)sway( |$)" ];
      # The desktop's own parts besides the compositor, which must live
      # through the window as the compositor must.
      # swaybg draws the default config's wallpaper.
      # mako is the notification server the run gives it: see swayConfig.
      parts = [ "swaybar( |$)" "swaybg( |$)" "mako( |$)" ];
      apps = ownApps;
      screenshot = [ "grim" ];
      tools = [ pkgs.grim ];
      module.imports = [
        { programs.sway.enable = true; }
        # pixman: the CPU renderer, for a card with no 3D. Sway's own
        # config, but for its bar's clock (to the minute, as every clock
        # here is, where sway's prints the time each second) and mako.
        ({ config, ... }: ttyLogin ''
          mkdir -p ~/.config/sway
          cp ${swayConfig config.environment.etc."sway/config".source} ~/.config/sway/config
          ${lib.optionalString (!gpu) "WLR_RENDERER=pixman "}exec sway >/tmp/desktop.log 2>&1
        '')
      ];
    };

    hyprland = {
      compositor = "(^|/)Hyprland( |$)";
      # The bar and notification server the run gives it: see below.
      parts = [ "waybar( |$)" "mako( |$)" ];
      apps = ownApps;
      screenshot = [ "grim" ];
      tools = [ pkgs.grim hyprlandArrange ];
      arrange = [ "bench-hyprland-arrange" ];
      module.imports = [
        { programs.hyprland.enable = true; }
        # Hyprland's own example config, which is what it writes for a user
        # who has none, less the line that marks it written: with that line
        # it shows a warning bar and starts its welcome app, a first-run
        # screen with a spinner that animated through the window.
        # Started as Hyprland asks to be, by start-hyprland: started bare it
        # draws a red warning for its first 15 seconds and runs without the
        # watchdog that restarts it after a crash (in safe mode, a restart
        # the run fails on: see STALLS in vm/benchmark.py).
        # Hyprland has no bar or notification server of its own, where every
        # other desktop here has a bar or panel with a clock, and (with
        # sway's, from the run) a notification server: the example config's
        # autostart suggests both, so the run starts waybar with its
        # workspaces, a tray and a clock to the minute, as swaybar shows (waybar's
        # own example config also polls CPU, memory and more every few
        # seconds), in waybar's own style, and mako.
        (ttyLogin ''
          mkdir -p ~/.config/hypr ~/.config/waybar
          cp ${pkgs.hyprland}/share/hypr/hyprland.lua ~/.config/hypr/hyprland.lua
          chmod u+w ~/.config/hypr/hyprland.lua
          cat ${hyprlandBar} >>~/.config/hypr/hyprland.lua
          cp ${waybarConfig} ~/.config/waybar/config.jsonc
          cp ${pkgs.waybar}/etc/xdg/waybar/style.css ~/.config/waybar/style.css
          exec start-hyprland >/tmp/desktop.log 2>&1
        '')
      ];
    };

    gnome = {
      compositor = "(^|/)gnome-shell( |$)";
      # The compositor itself, not a helper whose name starts the same.
      drawers = [ "(^|/)gnome-shell( |$)" ];
      apps = ownApps;
      screenshot = [ "bench-gnome-screenshot" ];
      launch = [ "bench-gnome-launch" ];
      arrange = [ "bench-gnome-arrange" ];
      ready = [ "bench-gnome-ready" ];
      tools = [ gnomeScreenshot gnomeFocus gnomeLaunch gnomeUnsafeMode gnomeArrange gnomeReady ];
      focusBrowser = [ "bench-gnome-focus" "chromium" ];
      module = {
        services.displayManager.gdm.enable = true;
        services.displayManager.autoLogin = { enable = true; user = "alice"; };
        services.desktopManager.gnome.enable = true;
        # First-run screens a user dismisses once.
        services.gnome.gnome-initial-setup.enable = false;
        # No file index (LocalSearch, once Tracker), as on Plasma and
        # Domicile here (sway and Hyprland have none): on a fresh boot it
        # would walk the whole home during the window.
        services.gnome.localsearch.enable = false;
        # Services NixOS turns on with GNOME that no other desktop here has
        # and that a VM gives nothing to: online accounts, a modem manager,
        # Bluetooth, color management, Thunderbolt, location, media, file
        # and screen sharing (Rygel, dLeyna, remote desktop, user share),
        # and Avahi's mDNS, which finds printers, shares and TVs on the LAN.
        services.gnome.gnome-online-accounts.enable = lib.mkForce false;
        networking.modemmanager.enable = lib.mkForce false;
        hardware.bluetooth.enable = lib.mkForce false;
        services.colord.enable = lib.mkForce false;
        services.hardware.bolt.enable = lib.mkForce false;
        services.geoclue2.enable = lib.mkForce false;
        services.gnome.rygel.enable = lib.mkForce false;
        services.dleyna.enable = lib.mkForce false;
        services.gnome.gnome-remote-desktop.enable = lib.mkForce false;
        services.gnome.gnome-user-share.enable = lib.mkForce false;
        services.avahi.enable = lib.mkForce false;
        # No core apps (a web browser, a terminal, Files and the like), which
        # only fill the installed size: nothing here opens one.
        services.gnome.core-apps.enable = false;
        environment.gnome.excludePackages = [ pkgs.gnome-tour ];
        # Never blank or lock the idle screen mid-run: the other desktops
        # here don't, and a lock screen would be what we measure.
        programs.dconf.profiles.user.databases = [{
          settings = {
            "org/gnome/desktop/session".idle-delay = lib.gvariant.mkUint32 0;
            "org/gnome/desktop/screensaver".lock-enabled = false;
            "org/gnome/settings-daemon/plugins/power".sleep-inactive-ac-type = "nothing";
            "org/gnome/shell".enabled-extensions = [ "bench-unsafe-mode@domicile-desktop.com" ];
          };
        }];
      };
    };

    plasma = {
      # KWin itself, not its wrapper (`kwin_wayland_wrapper`), which starts first.
      compositor = "kwin_wayland( |$)";
      # The compositor itself, not a helper whose name starts the same.
      drawers = [ "kwin_wayland( |$)" ];
      parts = [ "plasmashell( |$)" ];
      apps = ownApps;
      # KWin lets only Spectacle read the screen. Background, no notification.
      screenshot = [ "spectacle" "-b" "-n" "-f" "-o" ];
      arrange = [ "bench-plasma-arrange" ];
      tools = [ pkgs.kdePackages.spectacle plasmaArrange ];
      module = {
        services.displayManager.sddm = { enable = true; wayland.enable = true; };
        services.displayManager.autoLogin = { enable = true; user = "alice"; };
        services.displayManager.defaultSession = "plasma";
        services.desktopManager.plasma6.enable = true;
        # A first-run screen a user dismisses once, and the apps NixOS
        # installs with Plasma that only fill the installed size, as
        # GNOME's are left out: nothing here opens one. Spectacle stays
        # (the run's screenshots), and Dolphin, which the panel pins.
        environment.plasma6.excludePackages = with pkgs.kdePackages; [
          plasma-welcome
          ark
          elisa
          gwenview
          okular
          kate
          ktexteditor
          khelpcenter
          konsole
          ffmpegthumbs
          krdp
        ];
        # No updater, as no other desktop here has one: NixOS turns on fwupd
        # for Plasma, and with it Discover's notifier, which would fetch
        # firmware metadata on each fresh boot. A VM has no firmware to
        # update.
        services.fwupd.enable = false;
        # No mail and groupware suite: NixOS turns on KDE PIM (Akonadi, its
        # MariaDB and mail agents) for Plasma, which no other desktop here
        # runs. (GNOME's Evolution Data Server stays: its clock's calendar
        # needs it. See the README.)
        programs.kde-pim.enable = false;
        # No location service, as no other desktop here has one (GNOME's is
        # off here too).
        services.geoclue2.enable = lib.mkForce false;
        # No file index, as on GNOME and Domicile here (sway and Hyprland
        # have none): on a fresh boot Baloo would walk the whole home
        # during the window.
        environment.etc."xdg/baloofilerc".text = lib.generators.toINI { } {
          "Basic Settings" = { Indexing-Enabled = false; };
        };
        # Never dim, blank or lock the idle screen mid-run: the other
        # desktops here don't, and a lock screen would be what we measure.
        environment.etc."xdg/kscreenlockerrc".text = lib.generators.toINI { } {
          Daemon = { Autolock = false; LockOnResume = false; };
        };
        environment.etc."xdg/powerdevilrc".text = ''
          [AC][Display]
          DimDisplayWhenIdle=false
          TurnOffDisplayWhenIdle=false

          [AC][SuspendAndShutdown]
          AutoSuspendAction=0
        '';
        # With autologin there's no password to open the wallet, so KWallet
        # asks for one, and Slack waits on that dialog forever to store its
        # sign-in. Someone typing their password at login never sees it.
        # (The wait is our best reading of the logs: Slack sat on
        # auth.loginMagicBulk with the wallet daemon up.)
        environment.etc."xdg/kwalletrc".text = lib.generators.toINI { } {
          Wallet = { Enabled = false; };
        };
      };
    };
  };

  # Identical for every desktop: the machine, the network, the apps (each
  # installed as that desktop runs it).
  machine = gpu: name: desktop: { lib, ... }: {
    imports = [ desktop.module ];
    hardware.graphics.enable = lib.mkIf gpu true;
    virtualisation = {
      memorySize = 8192;
      cores = 4;
      diskSize = 8192;
      # See tools/testing/harnesses/e2e/lib/tty-desktop-test.nix.
      useNixStoreImage = true;
      # With `gpu`, a 3D card that virgl draws on the host's GPU. The host
      # picks that GPU's render node at run time (bin/run.sh).
      qemu.options = [
        "-vga none"
        "-device ${if gpu then "virtio-vga-gl" else "virtio-gpu-pci"},xres=1920,yres=1080"
      ];
    };
    # QEMU's user network, eth0, out to the internet: the apps load live pages.
    networking.interfaces.eth0.ipv4.addresses = [ { address = "10.0.2.15"; prefixLength = 24; } ];
    networking.defaultGateway = lib.mkForce { address = "10.0.2.2"; interface = "eth0"; };
    networking.nameservers = lib.mkForce [ "10.0.2.3" ];
    users.users.alice = {
      isNormalUser = true;
      uid = 1000;
      extraGroups = [ "video" "input" ];
    };
    # What Domicile's engine turns off in every profile (its patch 0048:
    # no password manager, autofill or translate offers), turned off in
    # stock Chromium too, by policy, so the two browsers offer the same.
    # Safe Browsing is off in both: nixpkgs' Chromium has Google API keys
    # and would fetch its lists and check pages with Google, which the
    # engine's build has no keys for. Domicile's engine reads the same
    # policy, so both run under it. No Google Cast in either: Domicile's bar
    # would look for TVs from login, which no other desktop does.
    environment.etc."chromium/policies/managed/benchmark.json".text = builtins.toJSON {
      PasswordManagerEnabled = false;
      AutofillAddressEnabled = false;
      AutofillCreditCardEnabled = false;
      TranslateEnabled = false;
      SafeBrowsingProtectionLevel = 0;
      EnableMediaRouter = false;
    };
    # The accessibility bus on every desktop, as GNOME's, Plasma's and
    # Domicile's modules turn it on: without it NixOS sets NO_AT_BRIDGE and
    # GTK_A11Y=none for every app, so apps on the others would skip work
    # they do there.
    services.gnome.at-spi2-core.enable = true;
    # Which processes draw on the card: virtio-gpu makes a 3D context on the
    # host (VIRTIO_GPU_CMD_CTX_CREATE, 0x200) for each client that draws
    # through virgl, and none for one drawing in software (pixman,
    # llvmpipe), which uses plain buffers. Traced from before the desktop
    # starts, only that command kept, so it costs little in the window; the run
    # reads which processes made one (see `drawn_on_card`). The tracepoint's
    # filter runs on every virtio-gpu command, the same on every GPU VM.
    systemd.services.bench-gpu-contexts = lib.mkIf gpu {
      wantedBy = [ "multi-user.target" ];
      before = [ "getty@tty1.service" "display-manager.service" ];
      after = [ "sys-kernel-tracing.mount" ];
      serviceConfig = { Type = "oneshot"; RemainAfterExit = true; };
      # The driver's events exist once its module is in.
      path = [ pkgs.kmod ];
      script = ''
        modprobe virtio_gpu
        cd /sys/kernel/tracing
        echo 1 >options/record-tgid
        echo 'type == 512' >events/virtio_gpu/virtio_gpu_cmd_queue/filter
        echo 1 >events/virtio_gpu/virtio_gpu_cmd_queue/enable
      '';
    };
    # No clock changes in the middle of a run: launch times and key lag
    # take their two ends from different clocks (the kernel's realtime
    # stamp, `date`, a page's time origin), which a sync's slew or step
    # would pull apart. Off on every desktop alike.
    services.timesyncd.enable = lib.mkForce false;
    # The guest reads time from KVM's paravirtual clock, through the vDSO,
    # as a VM on real hardware does, not from the ACPI PM timer NixOS's
    # test instrumentation picks (`clocksource=acpi_pm`), each read of which
    # is a system call and a trip to QEMU: CPU would then count how often
    # each program reads the clock. The kernel takes the last value given.
    # The summary refuses runs on any clock but kvm-clock or tsc.
    boot.kernelParams = lib.mkAfter [ "clocksource=kvm-clock" ];
    # virtio-gpu has no display to wait on: from 6.19 the kernel times its
    # vblank events itself, at each output's refresh rate, where older ones
    # sent each flip's event at once, so a compositor that waits for flips
    # answered frame callbacks as fast as it drew. The newest kernel on
    # every desktop, so each is paced by the same timer, as by a display.
    boot.kernelPackages = pkgs.linuxPackages_latest;
    # The same default font families on every desktop (NixOS's own, which
    # every module but Plasma's keeps; Plasma's makes them Noto and Hack),
    # so `monospace` (VSCodium's editor), GTK's "Sans" and fallbacks draw the
    # same fonts (Chromium's own `sans-serif` and `serif` are Arial's and
    # Times New Roman's stand-ins, Liberation, on every VM anyway).
    fonts.fontconfig.defaultFonts = lib.mkForce {
      emoji = [ "Noto Color Emoji" ];
      monospace = [ "DejaVu Sans Mono" ];
      sansSerif = [ "DejaVu Sans" ];
      serif = [ "DejaVu Serif" ];
    };
    # The test VM forwards the journal to its serial console, a slow port
    # every write to which stops the VM: GNOME and Plasma log their
    # sessions there, the others to a file. Off, so no desktop pays for it.
    # The kernel's own messages too: only errors and worse (level 4 prints
    # those below it).
    boot.consoleLogLevel = lib.mkForce 4;
    environment.etc."systemd/journald.conf.d/90-benchmark.conf".text = ''
      [Journal]
      ForwardToConsole=no
    '';
    # The same scheduling limits on every VM: Domicile's NixOS module grants
    # its `domicile` group nice -10 and realtime priority 8, so the threads
    # that draw frames can raise themselves without rtkit, and Chromium and
    # Electron ask for the same raises on every desktop. Granted to the user
    # here, they're granted to every desktop's apps alike.
    security.pam.loginLimits = [
      { domain = "alice"; type = "-"; item = "nice"; value = -10; }
      { domain = "alice"; type = "-"; item = "rtprio"; value = 8; }
    ];
    environment.systemPackages = [
      sample
      top
      threads
      processes
      console
      evaluate
      pkgs.curl
      # `ss`: which process holds each DevTools port, before and after the
      # window.
      pkgs.iproute2
      # Reads the kernel's stamp of each key press, for the key lag.
      pkgs.evtest
      # Whether a clock read makes a system call (one `date`, after the
      # run), for the clock-source check.
      pkgs.strace
      # The outputs' modes and refresh rates, in the log.
      pkgs.wayland-utils
      stamp
    ]
    # The desktop's own helpers: its screenshot tool (see `screenshot` in
    # vm/benchmark.py) and the like, only on the desktop that uses them, so
    # no desktop's installed size holds another's.
    ++ desktop.tools or [ ]
    ++ desktop.installs or installs
    # For proof of what draws: `eglinfo` names the GL renderer.
    ++ lib.optional gpu pkgs.mesa-demos
    ++ lib.optional (desktop.compositor != null) inSession;
    fonts.enableDefaultPackages = true;
    system.name = "benchmark-${name}";
  };

  driver = gpu: name: desktop: (pkgs.testers.runNixOSTest {
    name = "benchmark-${name}${lib.optionalString gpu "-gpu"}";
    # The VM tests' QEMU has no OpenGL, so no virgl. egl-headless, without
    # the whole-frame readback it does on every flush for a 2D surface
    # nothing reads (see the patch).
    qemu.package = lib.mkIf gpu (pkgs.qemu_kvm.overrideAttrs (old: {
      patches = (old.patches or [ ]) ++ [ ./qemu-no-headless-readback.patch ];
    }));
    nodes.machine = machine gpu name desktop;
    testScript = builtins.replaceStrings [ "@DESKTOP@" ] [
      (builtins.toJSON ({ inherit gpu name pages; inherit (desktop) compositor screenshot; focusBrowser = desktop.focusBrowser or null; arrange = desktop.arrange or null; ready = desktop.ready or null; engineBuild = if name == "domicile" || lib.hasPrefix "domicile-" name then engineBuild else null; launch = desktop.launch or [ ]; parts = desktop.parts or [ ]; drawers = desktop.drawers or (lib.optional (desktop.compositor != null) desktop.compositor); } // desktop.apps))
    ] (builtins.readFile ./vm/benchmark.py);
  }).driver;

  # Signs in to the benchmark's Slack workspace once and prints a one-time
  # link that signs the desktop app in.
  slackMagicLink = pkgs.writeShellApplication {
    name = "slack-magic-link";
    runtimeEnv.PLAYWRIGHT_BROWSERS_PATH = "${pkgs.playwright-driver.browsers}";
    text = ''
      exec ${pkgs.python3.withPackages (ps: [ ps.playwright ])}/bin/python3 -I ${./bin/slack-magic-link.py} "$@"
    '';
  };

  run = pkgs.writeShellApplication {
    name = "benchmark";
    runtimeInputs = [ slackMagicLink pkgs.coreutils pkgs.gnused ];
    text = builtins.readFile ./bin/run.sh;
  };
in
{
  drivers = builtins.mapAttrs (driver false) (desktops false);
  # For a host with a GPU, such as crux. `domicile-overview` is Domicile under
  # the `overview` workload alone (see bin/run.sh).
  gpuDrivers = builtins.mapAttrs (driver true) (
    desktops true // { domicile-overview = (desktops true).domicile; }
  );
  inherit run slackMagicLink;
}

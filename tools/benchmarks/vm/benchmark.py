# One boot of one desktop under one workload: wait for the desktop, start the
# workload's apps, let them settle, then sample memory and CPU over a window.
# desktops.nix fills in `DESKTOP`; the rest comes from the environment
# run.sh sets. See tools/benchmarks/README.md.
from typing import Any
import base64
import datetime as dt
import glob
import json
import os
import re
import shlex
import statistics
import subprocess
import time
import traceback

DESKTOP = json.loads(r"""@DESKTOP@""")
WORKLOAD = os.environ["BENCH_WORKLOAD"]
RESULT = os.environ["BENCH_RESULT"]
RUN = int(os.environ["BENCH_RUN"])
WAIT = dt.timedelta(seconds=300)
SETTLE_SECONDS = int(os.environ.get("BENCH_SETTLE_SECONDS", "120"))
WINDOW_SECONDS = int(os.environ.get("BENCH_WINDOW_SECONDS", "300"))
# Whether Domicile logs windows and input at debug while the apps start
# (`focus_log`): a diagnostic, never set on a night to publish, as it costs
# Domicile's launches extra logging. The run records it.
FOCUS_LOG = os.environ.get("BENCH_FOCUS_LOG") == "1"
INTERVAL_SECONDS = 10
# The wait between the last reads before the window and its start.
QUIET_BEFORE_WINDOW_SECONDS = 30
# src/summary.ts's workloadApps names the same apps: keep the two alike.
WORKLOADS = {
    "rest": [],
    # The same pages as chat-and-web, with no app beside them: what a
    # browser alone costs on each desktop.
    "web": ["browser"],
    "chat-and-web": ["slack", "browser"],
    "chat-web-and-editor": ["slack", "browser", "editor"],
    # Domicile only: a trace of the overview opening and closing over six
    # windows on three workspaces. See `overview_trace`.
    "overview": [],
}
# Whether this run does log it: only Domicile has the engine's levels, and
# only a workload that starts apps has launches to log.
FOCUS_LOGGED = FOCUS_LOG and DESKTOP["engineBuild"] is not None and bool(WORKLOADS[WORKLOAD])


def session_command(argv):
    """`argv` as alice, in the environment the desktop's apps get.

    `@LINK@` stands for the Slack link in /tmp/slack-link, read in the VM so
    the one-time link stays out of the log, which prints every command.
    """
    quoted = " ".join('"$(cat /tmp/slack-link)"' if arg == "@LINK@" else f"'{arg}'" for arg in argv)
    # Root reads it: Hyprland's /proc/<pid>/environ isn't readable by alice.
    machine.succeed(
        f"cp /proc/$(pgrep -u alice -o -f '{DESKTOP['compositor']}')/environ /tmp/session-environ"
        " && chmod 644 /tmp/session-environ"
    )
    return f"runuser -u alice -- in-session {quoted}"


def in_the_session(argv, log, unit=None):
    """Starts `argv` in the session, in the background, as its launcher
    would, in the scope `unit` if named. Answers when, on the VM's wall
    clock in seconds: launch times count from there to a time a page reads
    off its own clock (`on_page`), so they don't depend on how often the run
    looks."""
    # In a scope of the user's own systemd, as a desktop's launcher starts
    # an app, not in the test driver's root service it runs from.
    named = [] if unit is None else [f"--unit={unit}"]
    scope = ["systemd-run", "--user", "--scope", "--quiet", *named, "--"]
    command = session_command(scope + DESKTOP["launch"] + ["bench-stamp", f"{log}.start"] + argv)
    # Its exit status in `{log}.exit` once it ends (`launcher_exits`): a
    # shell in the harness's cgroup waits on it (`||`, as the driver's
    # shell exits on an error).
    machine.succeed(f"rm -f {log}.start {log}.exit; (status=0; {command} || status=$?; echo $status >{log}.exit) >{log} 2>&1 &")
    machine.wait_until_succeeds(f"test -s {log}.start", timeout=WAIT)
    return float(machine.succeed(f"cat {log}.start"))


def launcher_exits():
    """Each launch command that has ended, by its log, and its exit status:
    one that failed is printed."""
    exits = {}
    for line in machine.succeed("for f in /tmp/*.log.exit; do [ -e \"$f\" ] && echo \"$f $(cat \"$f\")\"; done; true").splitlines():
        path, status = line.rsplit(" ", 1)
        exits[path.removesuffix(".exit")] = int(status)
    failed = {path: status for path, status in exits.items() if status != 0}
    if failed:
        print(f"launch commands that exited with an error: {failed}")
    return exits


def focused_window():
    """The window with the keyboard, on a desktop that lists its windows."""
    windows = json.loads(machine.succeed(session_command(DESKTOP["windows"])))
    return next((window for window in windows if window["focused"]), None)


def split_out(matches, what):
    """Moves the focused window out of its tab group, beside it, once it is
    the window `matches` picks: a desktop that tabs new windows (`split`)
    then shows each app at once, as the others do."""
    if DESKTOP["split"] is None:
        return

    def ready(_):
        window = focused_window()
        return window is not None and matches(window)

    retry(ready, timeout=WAIT)
    machine.succeed(session_command(DESKTOP["split"]))
    print(f"split {what} out beside the others")


def cdp_urls():
    """Every DevTools page's address, its query and fragment left off, which
    can hold tokens: masked whole, then cut."""
    urls = machine.execute(
        "curl -s http://127.0.0.1:9222/json/list http://127.0.0.1:9223/json/list http://127.0.0.1:9224/json/list"
        " | grep -o '\"url\": \"[^\"?#]*' | sed -e 's,slack://[^ ]*,slack://masked,g; s,magic-login/[^ ]*,magic-login/…,g' -e 's,app\\.slack\\.com/client/[^ ]*,app.slack.com/client/…,'"
        " | cut -c9-"
    )[1].split()
    return [masked(url)[:112] for url in urls]


def cdp_targets(port):
    return machine.succeed(f"curl -sf http://127.0.0.1:{port}/json/list || echo '[]'")


def evaluate(target, expression):
    """`expression`'s value in a DevTools page, a promise's awaited."""
    address = shlex.quote(target["webSocketDebuggerUrl"])
    # A frozen page may never answer: fail the run rather than hang it
    # (long enough for the slowest launch a page waits out).
    return json.loads(machine.succeed(f"timeout 600 bench-eval {address} {shlex.quote(expression)}"))


def loaded(target, expression="document.readyState === 'complete'"):
    """Whether a page has loaded, by `expression`: a page that is still
    navigating can't answer yet, which counts as not loaded."""
    address = shlex.quote(target["webSocketDebuggerUrl"])
    status, output = machine.execute(f"bench-eval {address} {shlex.quote(expression)}")
    return status == 0 and json.loads(output) is True


def pages(port, matches):
    """The DevTools documents on `port` whose address `matches`: Domicile's
    windows aren't of type `page`, so only workers are left out."""
    return [
        target
        for target in json.loads(cdp_targets(port))
        if not target.get("type", "").endswith("worker") and matches(target.get("url", ""))
    ]


# What DevTools answers when a page navigates while it's read: in its
# renderer, across renderers, or before the new page has a context.
NAVIGATED = ("Execution context was destroyed", "Inspected target navigated or closed", "Cannot find default execution context")
# How long a page's document must hold after the time read off it, by
# the page's own clock: a page that navigates again within it (a script's
# redirect after its load) is read again on its new document. The same on
# every desktop, each page by its own deadline; a navigation later than
# this isn't caught (see `on_pages` for what else isn't).
SETTLED_SECONDS = 5
# The pages read again on a later document than the first, by the address
# they had before it.
REREAD: list[str] = []
# Each page's time origin as its read held, by DevTools target ID: a later
# read of it (Hacker News's first paint) must be on that document.
HELD: dict[str, float] = {}
# Where the launch step being timed ends: at its last read (a re-read
# moves it), not after the check that the page held, which would spread
# the step's CPU over idle seconds. Set by `read_time`, which `on_pages`
# calls.
STEP_END: dict[str, Any] = {}


def read_now(target, expression):
    """`expression`'s value on a page, or None if the page navigated while
    it was read."""
    address = shlex.quote(target["webSocketDebuggerUrl"])
    status, output = machine.execute(f"timeout 600 bench-eval {address} {shlex.quote(expression)} 2>/tmp/bench-eval.err")
    if status == 0:
        return json.loads(output)
    error = machine.succeed("cat /tmp/bench-eval.err")
    if any(navigated in error for navigated in NAVIGATED):
        return None
    raise RuntimeError(f"reading {masked(target['url'])[:112]} failed ({status}): {masked(error.strip())[-300:]}")


def read_time(target, expression):
    """[its time origin, `expression`'s milliseconds after it] on a page,
    read again while the page navigates as it's read."""
    for attempt in range(5):
        if attempt > 0:
            REREAD.append(masked(target["url"])[:112])
        read = read_now(target, f"(async () => [performance.timeOrigin, await ({expression})])()")
        if read is not None:
            STEP_END.update(
                ticks=ticks(),
                used=harness_usec(),
                clock=time.monotonic(),
                load=host_load() if DESKTOP["gpu"] else None,
                wall=guest_now(),
            )
            return read
        machine.sleep(dt.timedelta(seconds=1))
    raise RuntimeError(f"{masked(target['url'])[:112]} kept navigating, or closed")


def on_pages(targets, expression):
    """A time on each page's own clock, `expression` milliseconds after its
    time origin, as the VM's wall clock in seconds. Each is read, then each
    page's document is checked at that page's own deadline, its time read
    plus SETTLED_SECONDS (by the VM's clock, which the pages' share; as soon
    after as the harness gets to it). A page whose current document began
    (its time origin, when its navigation started) before its deadline is
    read again on that document, and checked again at the new deadline;
    one that began later is a navigation the rule doesn't catch, and its
    first time stands. A navigation that began in time but hadn't committed
    by the check, or gave way to a later one before it, may go uncaught; a
    re-read that finds a document that began after the deadline fails the
    run. A navigation while a time is first read (`read_time`'s retries,
    listed in REREAD too) or between its load and that read is timed on
    its new document, whatever the deadline."""
    reads = [read_time(target, expression) for target in targets]
    # Each page is checked once per read: after the first pass only the
    # pages just read again, so one page's re-read never re-checks another.
    pending = list(range(len(targets)))
    for _ in range(5):
        ends = [(origin + value) / 1000 for origin, value in reads]
        deadlines = [end + SETTLED_SECONDS for end in ends]
        moved = []
        for i in sorted(pending, key=lambda i: deadlines[i]):
            wait = deadlines[i] - float(machine.succeed("date +%s.%N"))
            if wait > 0:
                machine.sleep(dt.timedelta(seconds=wait))
            origin = None
            for _ in range(5):
                origin = read_now(targets[i], "performance.timeOrigin")
                if origin is not None:
                    break
                machine.sleep(dt.timedelta(seconds=1))
            if origin is None:
                raise RuntimeError(f"{masked(targets[i]['url'])[:112]} kept navigating, or closed")
            if origin != reads[i][0] and origin / 1000 < deadlines[i]:
                moved.append(i)
        if not moved:
            HELD.update((target["id"], read[0]) for target, read in zip(targets, reads))
            return ends
        for i in moved:
            url = masked(targets[i]["url"])[:112]
            REREAD.append(url)
            print(f"{url} (first address) navigated again within {SETTLED_SECONDS} s of its time: read on its new page")
            read = read_time(targets[i], expression)
            if read[0] / 1000 >= deadlines[i]:
                raise RuntimeError(f"{url}'s new page gave way to a later one before it could be read")
            reads[i] = read
        pending = moved
    raise RuntimeError("a page kept navigating after its time was read")


def on_page(target, expression):
    """`on_pages` for one page."""
    return on_pages([target], expression)[0]


# When the page's load event ended: `readyState` turns complete before the
# load event runs, so this waits for its end.
LOAD_ENDED = """new Promise((resolve) => {
  const read = () => {
    const end = performance.getEntriesByType("navigation")[0].loadEventEnd;
    if (end > 0) resolve(end);
    else setTimeout(read, 50);
  };
  read();
})"""


# When VSCodium marked its workbench started, once it has.
WORKBENCH_STARTED = """new Promise((resolve) => {
  const read = () => {
    const [mark] = performance.getEntriesByName("code/didStartWorkbench");
    if (mark !== undefined) resolve(mark.startTime);
    else setTimeout(read, 50);
  };
  read();
})"""


# Once-per-run measures, by name: see `MEASURES` in src/summary.ts.
MEASURED: dict[str, float] = {}
# The raw readings behind the timed figures, so they can be derived again:
# each launch's start and end stamps (s, the VM's wall clock; the
# browser's by page), every animation frame callback's time (ms, the
# page's clock), the refresh rate, each key's kernel stamp and the page's
# answers (s, the wall clock), the network's byte counts and the card's
# busy readings.
RAW: dict[str, object] = {}
# Each app's page size and the outputs' modes.
VIEWPORTS: dict[str, list[float]] = {}
UP_TICKS: dict[str, int] = {}
# The CPU ticks, steal among them, at each end of each timed step (each
# app's launch, the smoothness and key tests): a burst of the host's other
# work in one of them would skew its timing, however short.
STEP_TICKS: dict[str, list[dict[str, int]]] = {}
# The harness's own CPU over each timed step, and the step's length.
STEP_HARNESS: dict[str, dict[str, float]] = {}
# The rest of crux over the window and each timed step: each other runner's
# and the Nix daemon's CPU and GPU, and the whole host's CPU, so a night that
# shared the machine with anything shows it.
OTHER_LOAD: dict[str, object] = {}
OTHER_LOAD_STEPS: dict[str, dict[str, object]] = {}
# What each app's shown page shows, coarsely: its title (digits as #, so
# an unread count doesn't count) and, in the editor, its open tabs. A banner
# or tab one desktop shows and another doesn't is other work.
CONTENT: dict[str, list] = {}
# The Slack workspace's name (its subdomain), masked in the log and in the
# results' text, with the name Slack's title shows: "\0" matches nothing.
# The screenshots show the test workspace, as the README says.
WORKSPACE = os.environ.get("BENCH_SLACK_WORKSPACE") or "\0"


def masked(text):
    """`text` with the Slack workspace's name masked: its subdomain, and the
    display name in a Slack window's title ("<channel> - <name> - Slack");
    any Slack token (`xoxc-…`, `xoxd-…`) or email address a page logged; and Slack's team,
    user, channel, file and app IDs, which name the workspace too."""
    text = re.sub(r"app\.slack\.com/client/[^\s\"':]*", "app.slack.com/client/…", text)
    # Any address's query or fragment, which may carry what a page sent:
    # any scheme (Slack's socket is wss://), its slashes escaped in JSON too.
    text = re.sub(r"([A-Za-z][A-Za-z0-9+.-]*:(?://|\\/\\/)[^\s?#\"']*)[?#][^\s\"']*", r"\1?…", text)
    # The sign-in link whole: `slack://<team ID>/magic-login/<token>`.
    text = re.sub(r"slack://[^\s\"']*", "slack://masked", text)
    # And any other form of it: an https:// one, or one in escaped JSON.
    text = re.sub(r"magic-login[/\\]\S*", "magic-login/…", text)
    text = re.sub(r" - [^\"\n]*? - Slack", " - … - Slack", text)
    text = re.sub(r"xox[a-z]-[^\s\"']+", "xox…", text)
    # Any email address a page logged: a person's, not the benchmark's.
    text = re.sub(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", "email…", text)
    # Team, user, channel and other Slack IDs anywhere else (a warning's
    # "(T0…)", a cache path): a capital, then 8 or more capitals and digits,
    # as run.sh's `mask` (an all-capitals word too: only readability lost).
    text = re.sub(r"(?<![A-Z0-9])[TUCDGWEBFASRK][A-Z0-9]{8,}(?![A-Z0-9])", "ID…", text)
    # JavaScriptCore (Bun's engine) puts the failing expression in an
    # error's own message: an app's bundled code, which stays private.
    # A line that quotes source (JavaScriptCore's "(evaluating '…')",
    # "(near '…')" and "(In '…')", whose subject before them is source too)
    # is masked from its error's name, or from its start, to its end: a
    # line cut short may have lost the closing quote.
    text = re.sub(r"([A-Za-z]*Error: )[^\n]*\((?:evaluating|near|In) '[^\n]*", r"\1… (source masked)", text)
    text = re.sub(r"(?m)^[^\n]*\((?:evaluating|near|In) '[^\n]*", "… (source masked)", text)
    return re.sub(re.escape(WORKSPACE), "…", text, flags=re.I)


def masked_lines(text, width):
    """`text` masked, then each line cut to `width`: cut first, a line could
    end inside a name the masks need whole (a subdomain, an ID)."""
    return [line[:width] for line in masked(text).splitlines()]


CONTENT_SHOWN = """[document.title.replace(/[0-9]+/g, "#"),
  [...document.querySelectorAll(".tabs-container .tab")].map((tab) => tab.getAttribute("aria-label") ?? tab.textContent)]"""
# Each browser page's state as the window ended, hidden tabs included:
# its visibility and whether it was frozen in the window (Chromium freezes
# some hidden pages: one frozen on one desktop and not another is less work).
HIDDEN: dict[str, object] = {}
# Notes each page's freezes and resumes, on the wall clock in ms: set on
# every browser page as soon as the browser's launch is timed, so a page
# frozen before the window reads as frozen in it.
WATCH_FREEZE = """(window.benchLifecycle === undefined && (window.benchLifecycle = [],
  ["freeze", "resume"].forEach((type) =>
    document.addEventListener(type, () => window.benchLifecycle.push([type, Date.now()])))), true)"""


def page_state(start_ms):
    """A browser page's [visibility, whether it was frozen at any time from
    `start_ms` (the window's start, on the wall clock) on, title]: frozen
    at the start, or frozen since. "unwatched" for a page whose document
    began after WATCH_FREEZE was set."""
    return f"""[document.visibilityState, (() => {{
  const events = window.benchLifecycle;
  if (events === undefined) return "unwatched";
  const before = events.filter(([, at]) => at < {start_ms});
  return before.at(-1)?.[0] === "freeze" || events.some(([type, at]) => type === "freeze" && at >= {start_ms});
}})(), document.title.replace(/[0-9]+/g, "#")]"""


# Notes a page's visibility and each change of it, on the wall clock in ms:
# set on each app's page once it has launched, so the next launches can say
# whether it was shown while they ran.
WATCH_VISIBILITY = """(window.benchShown === undefined && (window.benchShown = [[document.visibilityState, Date.now()]],
  document.addEventListener("visibilitychange", () => window.benchShown.push([document.visibilityState, Date.now()]))), true)"""


def shown_during(start, end):
    """A page's visibilities from `start` to `end` (the wall clock in s), in
    order, each change once; null if WATCH_VISIBILITY wasn't set on it."""
    return f"""(() => {{
  const log = window.benchShown;
  if (log === undefined) return null;
  const states = [...log.filter(([, at]) => at <= {start * 1000}).slice(-1),
    ...log.filter(([, at]) => at > {start * 1000} && at <= {end * 1000})].map(([state]) => state);
  return states.filter((state, i) => state !== states[i - 1]);
}})()"""


# What the apps already open did while each later app launched, by the
# launch and then by app: their pages' visibilities over the launch, and the
# animation frame callbacks each ran in a second right after it (read after
# the timed step, not in it).
LAUNCH_NEIGHBORS: dict[str, dict[str, object]] = {}
# What each app's shown page did over the window, from DevTools' Performance
# metrics (task, script, layout and style time and counts): a page that
# skipped background work on one desktop shows it.
PAGE_WORK: dict[str, dict[str, float]] = {}
# The test harness's own cost over the window, which every whole-VM figure
# holds but the guest's CPU (the summary takes it out of that, from each
# sample's own read of it): the test driver's root shell's cgroup (the sampler, the page-work
# readers, the root `runuser` parents of the apps' commands; the thread
# walks are outside the window), its CPU as % of one core and its processes' PSS at the end.
HARNESS: dict[str, float] = {}
HARNESS_PROCESSES: list[str] = []
# How long the window took on the guest's clock.
WINDOW: dict[str, float] = {}
# Each app's browser, as its DevTools says it: the Chromium it runs on.
BROWSERS: dict[str, str] = {}
# Each app's shown page's running CSS and Web Animations, which redraw it.
ANIMATIONS: dict[str, int] = {}
# Whether each app's shown page is drawn dark (prefers-color-scheme): a dark
# page is other CSS and images than a light one.
DARK: dict[str, bool] = {}
# Whether each app's shown page was asked for less motion: Domicile's engine
# takes it from its compositor, Chromium elsewhere from GTK, and a page that
# honors it animates less.
REDUCED_MOTION: dict[str, bool] = {}
# A desktop's own word that a page stalled or a part restarted, from its
# log: Domicile's (the engine's patches 0237, 0248, 0255, logged at ERROR,
# the level the engine starts at; the launcher's restart line) and
# start-hyprland's, which restarts a Hyprland that crashed. Then any
# program's crash on any desktop, from the journal: systemd-coredump's line
# for each core dumped (KWin's wrapper and Plasma's units restart theirs),
# and KCrash's, which KDE programs log as they crash.
STALLS = (
    "{ grep -aE \"domicile: (dropped |an observer dropped |frame sink |compositor )"
    "|starting the .* again|Hyprland exit not-cleanly\" /tmp/desktop.log 2>/dev/null;"
    " journalctl -b -o cat | grep -aE 'dumped core|KCrash: Application'; }"
    " | sed -E 's,slack://[^ ]*,slack://masked,g; s,magic-login/[^ ]*,magic-login/…,g; s,([A-Za-z][A-Za-z0-9+.-]*:(//|\\\\/\\\\/)[^ ?#]*)[?#][^ ]*,\\1,g' | sort -u | head -50 || true"
)
# How many animation frame callbacks a shown page runs in a second: a page
# whose compositor stopped sending begin frames runs none.
FRAMES_IN_A_SECOND = """new Promise((resolve) => {
  let count = 0;
  const start = performance.now();
  const step = (now) => {
    count += 1;
    if (now - start < 1000) requestAnimationFrame(step);
    else resolve(count);
  };
  requestAnimationFrame(step);
})"""
# Fewer callbacks in a second than this, and a page isn't drawing.
DRAWING_FRAMES = 10
# Which apps' pages had the keyboard before and after the window: a focused
# page blinks a caret and draws focus rings an unfocused one doesn't.
FOCUS: dict[str, list[str]] = {}
# The editor's extensions that failed to activate.
EXTENSION_FAILURES: list[str] = []
OUTPUTS: list[str] = []
# The VSCodium extensions its extension host activated: the same on every
# desktop, or one desktop's editor did less.
EXTENSIONS: list[str] = []
# Where the run laid each window out, on a desktop it arranges.
WINDOWS: list[list[int]] = []
# What lasting processes and services did over the window: see
# `process_changes`.
PROCESS_CHANGES: dict[str, list[str]] = {}
RAW_TARGETS_AFTER: list[str] = []
# What each app's pages draw WebGL with, on the card or in software, read
# after the window.
RENDERERS: dict[str, str] = {}
# On a GPU run, whether each process that draws the desktop (DESKTOP's
# `drawers`, a `pgrep -f` pattern each) made a 3D context on the card, and
# every process that made one.
ON_CARD: dict[str, bool] = {}
CONTEXTS: list[str] = []
# What each app's browser composites and rasters with on a GPU run, by
# chrome://gpu's names, read after the window: each should be
# `enabled...`, on the card.
GPU_FEATURES = ("gpu_compositing", "rasterization", "webgl", "2d_canvas")
FEATURES: dict[str, dict[str, str]] = {}
# The VM's screen: the card's xres and yres in desktops.nix.
SCREEN = (1920, 1080)


def the_desktop_is_up():
    if DESKTOP["compositor"] is None:
        machine.wait_until_succeeds("pgrep -u alice -x bash", timeout=WAIT)
        return
    machine.wait_until_succeeds(f"pgrep -u alice -f '{DESKTOP['compositor']}'", timeout=WAIT)
    machine.wait_until_succeeds("ls /run/user/1000/wayland-[0-9]", timeout=WAIT)
    if DESKTOP["ready"] is not None:
        # What a user does first: GNOME opens its overview at login.
        machine.wait_until_succeeds(session_command(DESKTOP["ready"]), timeout=WAIT)


# The guest's CPU, in cores, under which a desktop that is up counts as
# drawn and done starting, over QUIET_SECONDS.
QUIET_CORES = 0.5
QUIET_SECONDS = 10


def guest_now():
    """The VM's wall clock, in seconds."""
    return float(machine.succeed("date +%s.%N"))


def busy_ticks():
    """The guest's busy and total CPU ticks so far, as bench-sample counts
    them, and its cores."""
    reading = machine.succeed("head -1 /proc/stat; nproc").split()
    user, nice, system, idle, iowait, irq, softirq, steal = (int(field) for field in reading[1:9])
    busy = user + nice + system + irq + softirq
    return busy, busy + idle + iowait + steal, int(reading[-1])


# How long `quiet` waits at most: on the 12-26 night every desktop's rest
# window ran under 0.02 cores, so one not quiet in 2 minutes is recorded and
# goes on rather than spend a night's time.
QUIET_WAIT = dt.timedelta(seconds=120)


def quiet():
    """Waits until the desktop that is up has gone quiet: the guest's CPU
    under QUIET_CORES of a core over QUIET_SECONDS. The settle then starts
    from the same point on every desktop, whatever each one's sign that it
    is up (a compositor and its socket; GNOME's overview closed). One not
    quiet within QUIET_WAIT is recorded as such, and the settle starts
    anyway."""
    started = time.monotonic()
    while True:
        busy, total, cores = busy_ticks()
        machine.sleep(dt.timedelta(seconds=QUIET_SECONDS))
        busy_after, total_after, _ = busy_ticks()
        used = (busy_after - busy) / (total_after - total) * cores
        waited = time.monotonic() - started
        if used < QUIET_CORES or waited > QUIET_WAIT.total_seconds():
            RAW["desktopQuiet"] = {"seconds": round(waited, 1), "cores": round(used, 2), "quiet": used < QUIET_CORES}
            print(f"the desktop's CPU before the settle: {RAW['desktopQuiet']}")
            return


def up_ticks():
    """The CPU ticks so far, steal among them: from here to the window, the
    host's other work is read too, over the launches and the smoothness and
    key tests, not only the window's."""
    UP_TICKS.update(ticks())


def ticks() -> dict[str, int]:
    """The CPU ticks so far, steal among them."""
    reading = json.loads(machine.succeed("bench-sample"))
    return {"stealTicks": reading.get("stealTicks", 0), "totalTicks": reading["totalTicks"]}


def harness_usec() -> int:
    """The test harness's CPU so far, in microseconds: the cgroup of the
    test driver's root shell, which runs this read, the polling DevTools
    clients, the page-work readers and the apps' root `runuser` parents."""
    cgroup = "/sys/fs/cgroup" + machine.succeed("cut -d: -f3 /proc/self/cgroup").strip()
    return int(machine.succeed(f"awk '$1 == \"usage_usec\" {{ print $2 }}' {cgroup}/cpu.stat"))


def timed_step(name, step):
    """Runs `step`, recording the ticks at each end in STEP_TICKS, the
    harness's own CPU over it (its polling while an app starts) in
    STEP_HARNESS, and on crux the rest of the host's load in
    OTHER_LOAD_STEPS: all from its start to its last time read off a page
    (STEP_END), or to its end if it reads none. On crux the card's heat and
    clocks are read just outside it, before it and once it has returned.
    Answers its start and end on the VM's wall clock."""
    heat = thermal() if DESKTOP["gpu"] else None
    load = host_load() if DESKTOP["gpu"] else None
    wall = guest_now()
    start, used, clock = ticks(), harness_usec(), time.monotonic()
    STEP_END.clear()
    step()
    # At the step's last read where it has one (see STEP_END).
    end = STEP_END or {
        "ticks": ticks(),
        "used": harness_usec(),
        "clock": time.monotonic(),
        "load": host_load() if DESKTOP["gpu"] else None,
        "wall": guest_now(),
    }
    STEP_HARNESS[name] = {"cpuSeconds": (end["used"] - used) / 1e6, "seconds": end["clock"] - clock}
    STEP_TICKS[name] = [start, end["ticks"]]
    if load is not None:
        OTHER_LOAD_STEPS[name] = {**host_load_since(load, end["load"]), "thermal": {"start": heat, "end": thermal()}}
    return wall, end["wall"]


def launched_page(app):
    """The page `app` shows once launched, whether or not it is visible
    now: Slack's client, the browser's first page, the editor's workbench.
    None if it has none."""
    found = {
        "slack": slack_clients,
        "browser": lambda: [t for t in browser_pages() if t["url"].startswith(DESKTOP["pages"][0])],
        "editor": lambda: pages(DESKTOP["editorDevtoolsPort"], lambda url: "workbench" in url),
    }[app]()
    return found[0] if found else None


# The animation frame callbacks a page runs in about a second, which a
# hidden page answers too (0): a timer ends the count.
FRAMES_COUNTED = """new Promise((resolve) => {
  let count = 0;
  let done = false;
  const step = () => {
    if (!done) {
      count += 1;
      requestAnimationFrame(step);
    }
  };
  requestAnimationFrame(step);
  setTimeout(() => {
    done = true;
    resolve(count);
  }, 1000);
})"""


def watch(app):
    """Sets WATCH_VISIBILITY on `app`'s page (Slack's is set as it signs
    in), and on the browser WATCH_FREEZE on every page, hidden ones too."""
    evaluate(launched_page(app), WATCH_VISIBILITY)
    if app == "browser":
        for target in browser_pages():
            evaluate(target, WATCH_FREEZE)


def neighbors(launch, apps, span):
    """What each of `apps`, already open, did over `launch`'s timed `span`
    (LAUNCH_NEIGHBORS): read after it. A page the desktop hid (GNOME, Plasma
    and Domicile cover or tab the others) draws nothing while an app
    starts, where sway and Hyprland reflow it."""
    for app in apps:
        target = launched_page(app)
        LAUNCH_NEIGHBORS.setdefault(launch, {})[app] = None if target is None else {
            "shown": evaluate(target, shown_during(*span)),
            "framesAfter": evaluate(target, FRAMES_COUNTED),
        }
    if apps:
        print(f"apps open while {launch} launched: {LAUNCH_NEIGHBORS[launch]}")


def arrange():
    """Lays the apps out side by side, on a desktop that would overlap them,
    and checks where they ended up: one window per app, each on the screen,
    none over another."""
    places = json.loads(machine.succeed(session_command(DESKTOP["arrange"])))
    print(f"windows: {places}")
    WINDOWS.extend(places)
    apps = len(WORKLOADS[WORKLOAD])
    if len(places) != apps:
        raise RuntimeError(f"{len(places)} windows, not one for each of {apps} apps: {places}")
    for x, y, width, height in places:
        if x < 0 or y < 0 or x + width > SCREEN[0] or y + height > SCREEN[1]:
            raise RuntimeError(f"a window leaves the screen: {places}")
    # Equal columns, as laid out: an app that kept a minimum size of its own
    # would get a bigger page than on the tiling desktops.
    widths = [width for _, _, width, _ in places]
    heights = [height for _, _, _, height in places]
    if max(widths) - min(widths) > 8 or max(heights) - min(heights) > 8:
        raise RuntimeError(f"the windows aren't equal columns: {places}")
    for index, (x, y, width, height) in enumerate(places):
        for other_x, other_y, other_width, other_height in places[index + 1 :]:
            if x < other_x + other_width and other_x < x + width and y < other_y + other_height and other_y < y + height:
                raise RuntimeError(f"windows overlap: {places}")


def fresh_slack_link():
    """A new one-time link, fetched on the host right before it's used: the
    links expire within minutes, and a boot and settle take several."""
    link = os.environ["BENCH_SLACK_LINK_FILE"]
    with open(link, "w") as file:
        subprocess.run(["slack-magic-link"], check=True, stdout=file)
    machine.copy_from_host(link, "/tmp/slack-link")
    machine.succeed("chmod 644 /tmp/slack-link")


def slack_clients():
    """The workspace's client pages that have loaded, not the sign-in
    screen: the address alone shows as soon as Slack starts to load it."""
    clients = pages(DESKTOP["slackDevtoolsPort"], lambda url: "app.slack.com/client" in url)
    # The one on screen first: Slack may keep another page at the address.
    shown = [target for target in clients if loaded(target)]
    # One that navigates away as it's asked counts as not on screen.
    return sorted(shown, key=lambda target: not loaded(target, "document.visibilityState === 'visible'"))


def first_screen(url):
    """Whether `url` is Slack's first-run screen: what a Slack with no
    workspace shows first."""
    return url.startswith("https://app.slack.com/ssb/first")


def slack_first_screens():
    """Slack's first-run screen, loaded."""
    return [target for target in pages(DESKTOP["slackDevtoolsPort"], first_screen) if loaded(target)]


def one_first_screen():
    """The one first-run screen, once it has loaded; more than one fails
    the run, as the desktops could pick different ones."""
    screens = slack_first_screens()
    if len(screens) > 1:
        raise RuntimeError(masked(f"Slack shows {len(screens)} first-run screens: {cdp_urls()}"))
    return screens[0] if screens else None


# The scope the sign-in's hand-off runs in: everything it starts, however
# far forked, stays in it, and it ends once they all have.
HAND_OFF_SCOPE = "bench-slack-link"
# How long after the signed-in client's load event the next app starts, the
# same on every desktop: the hand-off's checks must pass within it, so how
# long a desktop takes to clean up after the hand-off doesn't give Slack
# more or less time to go quiet before the browser is timed.
SIGNED_IN_SECONDS = 30
# The pid of Slack's main process (Slack itself, or its Electron host on
# Domicile), from its launch: the sign-in's hand-off must leave it alone.
SLACK_MAIN: list[int] = []


def start_slack():
    """Starts Slack with no link, timed to its first screen. A link given to
    Slack as it starts can be lost to that screen, which then never opens a
    client page; given to the running app, it signs in. So every desktop
    hands it the link once that screen has loaded (`sign_in_slack`), outside
    the timed step: the sign-in waits on Slack's servers, and the hand-off is
    a second instance passing the link to the first, which a launch doesn't
    make."""
    started = in_the_session(DESKTOP["slack"], "/tmp/slack.log")
    # Until it has loaded, however long that takes: a slow launch is timed
    # as it is.
    # The screen the wait saw, kept: reading it again could miss it for a
    # moment (a slow DevTools answer on a busy VM), which failed a run once.
    seen = []

    def screen_loaded(_):
        screen = one_first_screen()
        if screen is not None:
            seen.append(screen)
        return screen is not None

    try:
        retry(screen_loaded, timeout=WAIT)
    except Exception:
        print(masked(f"Slack's first-run screen didn't load: {cdp_urls()}"))
        raise
    screen = seen[-1]
    ended = on_page(screen, LOAD_ENDED)
    RAW["slackFirstScreen"] = {"started": started, "loadEnded": ended}
    MEASURED["slackFirstScreenSeconds"] = round(ended - started, 2)
    processes = alice_processes()
    mains = slack_mains(processes)
    if len(mains) != 1:
        found = [f"{pid} {processes[pid][0]} {masked(processes[pid][1])[:160]}" for pid in mains]
        raise RuntimeError(masked(f"{len(mains)} Slack main processes after its launch, not one: {found}"))
    # Where the hand-off's check looks for its host depends on it (see
    # `slackLinkScopes`).
    want = DESKTOP["slackMain"]["cgroup"]
    if want is not None and want not in DESKTOP["slackLinkScopes"]:
        raise RuntimeError(f"Slack's main process's scope {want} isn't one the hand-off's check counts")
    if want is not None and not re.search(want, processes[mains[0]][0]):
        raise RuntimeError(masked(f"Slack's main process is in {processes[mains[0]][0]}, not a scope matching {want}"))
    SLACK_MAIN[:] = mains


def sign_in_slack():
    """Hands the running Slack the sign-in link and waits for its client to
    load, then until SIGNED_IN_SECONDS after that load, when the next app
    starts. The hand-off is a second instance on every desktop: within that
    time it must have passed the link on and left nothing of its own, the
    first Slack its one main process and the first-run screen gone."""
    before = {cgroup for cgroup, _, _ in alice_processes().values()}
    handed = in_the_session(DESKTOP["slackLink"], "/tmp/slack-link.log", HAND_OFF_SCOPE)
    clients: list[list[Any]] = [[]]

    def signed_in(_):
        clients[0] = slack_clients()
        return bool(clients[0])

    try:
        retry(signed_in, timeout=WAIT)
    except Exception:
        print(masked(f"Slack didn't sign in: {cdp_urls()}"))
        raise
    client = clients[0][0]
    # On the VM's wall clock, as the other stamps are; read again if the
    # client navigates as it's read. Not `read_time`: this isn't a timed
    # step's read.
    read = None
    for _ in range(5):
        read = read_now(client, f"(async () => [performance.timeOrigin, await ({LOAD_ENDED})])()")
        if read is not None:
            break
        machine.sleep(dt.timedelta(seconds=1))
    if read is None:
        raise RuntimeError("Slack's client kept navigating, or closed")
    origin, value = read
    loaded_at = (origin + value) / 1000
    deadline = loaded_at + SIGNED_IN_SECONDS
    wait = deadline - float(machine.succeed("date +%s.%N"))
    if wait <= 0:
        raise RuntimeError(f"Slack's client loaded more than {SIGNED_IN_SECONDS} s before it was read")
    left: list[list[str]] = [[]]

    def cleaned_up(last):
        # DevTools may take until the deadline to answer: a slow or failed
        # answer isn't a failure while there's time left, only on the last
        # try.
        within = max(0.2, deadline - float(machine.succeed("date +%s.%N")))
        left[0] = hand_off_left(before, within, strict=last)
        return not left[0]

    try:
        retry(cleaned_up, timeout=dt.timedelta(seconds=wait))
    except Exception:
        print(masked(f"What the hand-off left {SIGNED_IN_SECONDS} s after the client loaded: {left[0]}"))
        raise
    # Inside the budget, so the browser's start lags the deadline the same
    # whether the server sent a dialog or not.
    closed = close_slack_dialogs(client)
    # Inside it too: what the next launches read of Slack (`neighbors`).
    evaluate(client, WATCH_VISIBILITY)
    checked = float(machine.succeed("date +%s.%N"))
    if checked > deadline:
        raise RuntimeError(f"the hand-off's checks passed {checked - deadline:.1f} s after the next app was due")
    record: dict[str, object] = {"handedOff": handed, "loadEnded": loaded_at, "checked": checked, "dialogsClosed": closed}
    RAW["slackSignIn"] = record
    machine.sleep(dt.timedelta(seconds=deadline - checked))
    # The time above holds only if the client is still the page it was read
    # on: one that reloaded since would still be loading as the browser is
    # timed. And what the hand-off left must not have come back. These two
    # reads, like the rest of what comes before the browser's command, lag
    # its start past the deadline by about the same on every desktop.
    if read_now(client, "performance.timeOrigin") != origin:
        raise RuntimeError(f"Slack's client navigated within {SIGNED_IN_SECONDS} s of its load")
    again = hand_off_left(before, 10, strict=True)
    if again:
        raise RuntimeError(masked(f"What the hand-off left came back by the deadline: {again}"))
    record["rechecked"] = float(machine.succeed("date +%s.%N"))
    # Every other process in a control group made since the hand-off began,
    # which the checks above leave alone (a service the bus started for it,
    # say): recorded, so what one desktop kept running shows.
    record["newGroups"] = [
        f"{pid} {cgroup} {masked(args)[:160]}"
        for pid, (cgroup, args, _) in alice_processes().items()
        if cgroup not in before
    ]


# Slack's dialogs on its client page, by their label (never their text,
# which can hold names or messages): a
# dialog the workspace's server sends (the 12-17 night's "Your trial has
# ended" upsell, whose gradient redrew ~60 times a second) is work the
# page does in some runs and not others, by when the server sent it.
# Shown: laid out, not hidden, not see-through.
VISIBLE_SLACK_DIALOGS = (
    "[...document.querySelectorAll('[role=\"dialog\"]')].filter(d => {"
    " const s = getComputedStyle(d);"
    " return d.getClientRects().length > 0 && s.visibility !== 'hidden' && Number(s.opacity) > 0; })"
)
SLACK_DIALOGS = (
    f"{VISIBLE_SLACK_DIALOGS}"
    ".map(d => d.getAttribute('aria-label') || d.getAttribute('data-qa') || 'unlabeled')"
)
# Each one's shape, never its text (which can hold names or messages):
# its own and its parts' developer names (data-qa), roles and first class
# names, so a dialog without a label can be told from another.
SLACK_DIALOG_SHAPES = (
    f"{VISIBLE_SLACK_DIALOGS}"
    ".map(d => { const parts = [...d.querySelectorAll('[data-qa], [role]')];"
    " const names = (attr) => [...new Set(parts.map(e => e.getAttribute(attr) || '').filter(Boolean))].sort();"
    " return { label: d.getAttribute('aria-label') || d.getAttribute('data-qa') || 'unlabeled',"
    " qa: d.getAttribute('data-qa') || '', classes: [...d.classList].slice(0, 4),"
    " partQa: names('data-qa').slice(0, 30), partRoles: names('role').slice(0, 15) }; })"
)
# Clicks each one's own close button (the last in the dialog, not one in a
# part nested inside it), from the page's script: the same on every desktop.
CLOSE_SLACK_DIALOGS = (
    f"{VISIBLE_SLACK_DIALOGS}"
    ".map(d => [...d.querySelectorAll('button[aria-label=\"Close\"], [data-qa=\"sk_close_modal_button\"]')]"
    ".filter(b => b.closest('[role=\"dialog\"]') === d).at(-1))"
    ".filter(b => b !== undefined).map(b => (b.click(), true)).length"
)


def the_slack_client():
    """Slack's client page on screen: the run fails without one."""
    clients = slack_clients()
    if not clients:
        raise RuntimeError("Slack's client page is gone")
    return clients[0]


def slack_dialogs(client):
    """The dialogs open on Slack's client page, masked."""
    open_now = read_now(client, SLACK_DIALOGS)
    if open_now is None:
        raise RuntimeError("Slack's client navigated as its dialogs were read")
    # Masked whole, then cut: a cut first could leave part of an ID.
    return [masked(label)[:80] for label in open_now]


def slack_dialog_shape(shape):
    """One of `SLACK_DIALOG_SHAPES`, each name masked whole (a part's name
    could carry an ID), its digits collapsed, and only then cut."""
    def name(value):
        return re.sub(r"\d+", "#", masked(str(value)))[:60]

    return {
        key: [name(item) for item in value] if isinstance(value, list) else name(value)
        for key, value in shape.items()
    }


def close_slack_dialogs(client):
    """Closes whatever dialog Slack's client opened on its own after
    signing in, the same way on every desktop, and fails the run if one
    stays: the window would measure the dialog, not the desktop. Returns
    what it closed."""
    shown = slack_dialogs(client)
    if shown:
        # Each one's shape, before it closes (outside every measured
        # stretch, on every desktop alike): a dialog without a label names
        # itself only by this.
        try:
            shapes = [slack_dialog_shape(shape) for shape in read_now(client, SLACK_DIALOG_SHAPES) or []]
        except (RuntimeError, TypeError, AttributeError):
            shapes = ["unread"]
        before = RAW.get("slackDialogShapes")
        RAW["slackDialogShapes"] = (before if isinstance(before, list) else []) + shapes
        read_now(client, CLOSE_SLACK_DIALOGS)
        machine.sleep(dt.timedelta(seconds=2))
        left = slack_dialogs(client)
        if left:
            raise RuntimeError(f"Slack's dialogs stayed open: {left}")
    return shown


def alice_processes():
    """alice's processes: each pid's control group, arguments and parent."""
    processes = {}
    # A cgroup v2 path is one word ("0::/user.slice/…"). Given a width:
    # `-ww` widens only the last column, and ps cuts every other one to its
    # default width without a mark, so a bare `cgroup` reads
    # "0::/user.slice/user-1000.sl" for every session process, and no check
    # by control group could tell them apart. Masked as every list of
    # processes is (see PROCESSES): the hand-off's arguments hold the link,
    # and a failing command's output is logged.
    for line in machine.succeed(f"ps -ww -u alice -o pid=,ppid=,cgroup:4096=,args= | {MASK}").splitlines():
        pid, ppid, cgroup, args = (line.split(None, 3) + [""])[:4]
        processes[int(pid)] = (cgroup, args, int(ppid))
    return processes


def slack_mains(processes):
    """The pids of Slack's main processes, by their arguments: its host on
    Domicile, Slack itself elsewhere (`slackMain` names what they hold and
    lack)."""
    want = DESKTOP["slackMain"]
    matching = {
        pid for pid, (_, args, _) in processes.items()
        if all(part in args for part in want["has"]) and not any(part in args for part in want["lacks"])
    }
    # A child forked from one that hasn't run its own program yet still
    # shows its parent's arguments: not a main of its own.
    return sorted(pid for pid in matching if processes[pid][2] not in matching)


def hand_off_left(before, answer_within, strict):
    """What is wrong after the hand-off, as words with masked arguments
    (the hand-off's hold the link): another Slack main process; a process in a
    control group made since `before` (the cgroups alice's processes were
    in before the hand-off) that is the hand-off's scope or names Slack; or
    a first-run screen still open. A new control group is the hand-off's
    if it matches `slackLinkScopes` (the hand-off's own scope, and on
    Domicile the compositor's scope for its second host), and every process
    in it counts, whatever it is; one in any other new group counts if it
    names Slack. By control group, not by parent: a process the first Slack
    starts and that forks away stays in the first Slack's scope."""
    processes = alice_processes()
    wrong = []
    if slack_mains(processes) != SLACK_MAIN:
        wrong.append(f"Slack main processes {slack_mains(processes)}, not {SLACK_MAIN}")
    scopes = [f"/{re.escape(HAND_OFF_SCOPE)}\\.scope$", *DESKTOP["slackLinkScopes"]]
    strays = [
        f"{pid} {masked(args)[:160]}" for pid, (cgroup, args, _) in processes.items()
        if cgroup not in before
        and (any(re.search(scope, cgroup) for scope in scopes) or "slack" in args.lower())
    ]
    if strays:
        # Masked by `alice_processes`.
        wrong.append(f"the hand-off's processes are still running: {strays}")
    # Without `cdp_targets`' empty fallback: a DevTools that doesn't answer
    # is something wrong (`strict`: fails the run), never no screen left.
    port = DESKTOP["slackDevtoolsPort"]
    # Masked: a failing command's output is logged, and a cut-off answer
    # holds pages' addresses.
    listing = f"curl -sf --max-time {answer_within:.1f} http://127.0.0.1:{port}/json/list | {MASK}"
    if strict:
        answer = machine.succeed(listing)
    else:
        status, answer = machine.execute(listing)
        if status != 0:
            return wrong + [f"DevTools didn't answer (exit {status})"]
    targets = json.loads(answer)
    screens = [
        target for target in targets
        if not target.get("type", "").endswith("worker") and first_screen(target.get("url", ""))
    ]
    if screens:
        wrong.append(f"{len(screens)} first-run screens still open")
    return wrong


def browser_pages():
    return pages(
        DESKTOP["browserDevtoolsPort"], lambda url: any(url.startswith(page) for page in DESKTOP["pages"])
    )


def start_browser():
    # On Domicile one command opens every page and splits the first out
    # beside Slack, in the VM (`bench-domicile-open-pages`); elsewhere one
    # command opens Chromium with every page.
    starts = [in_the_session(argv, f"/tmp/browser-{index}.log") for index, argv in enumerate(DESKTOP["browser"][:1])]
    for index, argv in enumerate(DESKTOP["browser"][1:], 1):
        in_the_session(argv, f"/tmp/browser-{index}.log")
    [started] = starts
    def every_page_loaded(_):
        targets = browser_pages()
        return all(any(t["url"].startswith(page) for t in targets) for page in DESKTOP["pages"]) and all(
            loaded(target) for target in targets
        )

    retry(every_page_loaded, timeout=WAIT)
    targets = browser_pages()
    # Each page's load end, by its address before any re-read (query left
    # off), so which page ended the clock shows.
    ends = dict(zip([re.split(r"[?#]", t["url"])[0] for t in targets], on_pages(targets, LOAD_ENDED)))
    MEASURED["browserLaunchSeconds"] = round(max(ends.values()) - started, 2)
    # The page every desktop shows, the same one on each. Domicile opens it
    # last (see `browser` in desktops.nix), after the others and the split.
    [shown] = [t for t in targets if t["url"].startswith(DESKTOP["pages"][0])]
    origin, paint = evaluate(
        shown,
        "[performance.timeOrigin, performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null]",
    )
    if origin != HELD[shown["id"]]:
        raise RuntimeError(f"{masked(shown['url'])[:112]} navigated again before its first paint was read")
    painted = None if paint is None else origin + paint
    if painted is None:
        raise RuntimeError(f"{masked(shown['url'])[:112]} has not drawn")
    MEASURED["browserFirstPaintSeconds"] = round(painted / 1000 - started, 2)
    RAW["browserLaunch"] = {"started": started, "loadEnded": ends, "firstPaint": painted / 1000}
    steady_pages(targets)


# The title each page whose site serves variants must start with: GitHub
# now and then serves a logged-out visitor another version of a commit's
# tree (titled "cprussin/domicile · GitHub" where the usual is "GitHub -
# cprussin/domicile at …"), which would be other work on one desktop.
PAGE_TITLES = {"https://github.com/": "GitHub - "}
# How many times a page in another version is loaded again before the run
# fails: the same on every desktop, after the launch is timed and before
# the settle, so neither holds it.
PAGE_RELOADS = 3
# Expires every cookie a page can read, on its host and its site.
CLEAR_COOKIES = (
    "document.cookie.split(';').map((cookie) => cookie.split('=')[0].trim()).filter(Boolean).forEach((name) => {"
    " for (const domain of ['', '; domain=' + location.hostname.split('.').slice(-2).join('.')])"
    " document.cookie = name + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; secure' + domain; })"
)
# The pages loaded again for that, by address.
VARIANT_RELOADS: list[str] = []


def steady_pages(targets):
    """Loads each page that came in another version than `PAGE_TITLES`
    names again, up to PAGE_RELOADS times, so every desktop holds the same
    version of each page. Fails the run if one never does."""
    for target in targets:
        prefix = next((title for url, title in PAGE_TITLES.items() if target["url"].startswith(url)), None)
        if prefix is None:
            continue
        for _ in range(PAGE_RELOADS):
            if evaluate(target, "document.title").startswith(prefix):
                break
            VARIANT_RELOADS.append(masked(target["url"])[:112])
            origin = evaluate(target, "performance.timeOrigin")
            # The site's cookies the page can read go first: a site that
            # picks the version by cookie would otherwise serve the same
            # one again. Reloaded after the answer, so the read isn't cut
            # off by it.
            evaluate(target, CLEAR_COOKIES + ", setTimeout(() => location.reload(), 0), true")
            retry(
                lambda _: loaded(
                    target, f"performance.timeOrigin !== {origin!r} && document.readyState === 'complete'"
                ),
                timeout=WAIT,
            )
            # As long as a first load's title waited (`on_pages`): a page
            # that sets its title, or navigates again, after its load shows
            # it by then. One that navigated again fails the run.
            reloaded = evaluate(target, "performance.timeOrigin")
            machine.sleep(dt.timedelta(seconds=SETTLED_SECONDS))
            if evaluate(target, "performance.timeOrigin") != reloaded:
                raise RuntimeError(f"{masked(target['url'])[:112]} navigated again after it was loaded again")
        else:
            if not evaluate(target, "document.title").startswith(prefix):
                raise RuntimeError(f"{masked(target['url'])[:112]} came in another version {PAGE_RELOADS} times")


def start_editor():
    started = in_the_session(DESKTOP["editor"], "/tmp/editor.log")

    # Drawn: the workbench's activity bar is on its page.
    def drawn(_):
        workbenches = pages(DESKTOP["editorDevtoolsPort"], lambda url: "workbench" in url)
        return any(
            loaded(target, "!!document.querySelector('.monaco-workbench .part.activitybar')")
            for target in workbenches
        )

    retry(drawn, timeout=WAIT)
    [workbench] = pages(DESKTOP["editorDevtoolsPort"], lambda url: "workbench" in url)
    # VSCodium's own mark, once its workbench is laid out and restored: later
    # than the activity bar, so waited for.
    ready = on_page(workbench, WORKBENCH_STARTED)
    MEASURED["editorLaunchSeconds"] = round(ready - started, 2)
    RAW["editorLaunch"] = {"started": started, "workbenchStarted": ready}
    split_out(
        lambda window: "codium" in f"{window.get('app')} {window.get('title')}".lower(), "the editor"
    )


# Every list of processes: the one-time Slack link is on Slack's command
# line, and the log and the artifact are public.
# Up to a space or a quote, so masked JSON stays JSON.
MASK = "sed 's,slack://[^ \"]*,slack://masked,g; s,magic-login/[^ \"]*,magic-login/…,g'"
PROCESSES = f"ps -u alice -o pid=,rss=,args= | {MASK}"

STARTS = {"slack": start_slack, "browser": start_browser, "editor": start_editor}


def qemu_pid():
    """QEMU, the driver's child or a descendant of it."""
    parents = {}
    for entry in os.listdir("/proc"):
        if entry.isdigit():
            try:
                with open(f"/proc/{entry}/stat") as file:
                    parents[int(entry)] = int(file.read().rsplit(")", 1)[1].split()[1])
            except OSError:
                continue
    assert machine.process, "the machine isn't running"
    pids = [machine.process.pid]
    while pids:
        pid = pids.pop()
        with open(f"/proc/{pid}/comm") as file:
            # nixpkgs wraps it: `.qemu-system-x8`, its name cut to 15.
            if "qemu-system" in file.read():
                return pid
        pids += [child for child, parent in parents.items() if parent == pid]
    raise RuntimeError("no QEMU under the driver")


# The runner's share of the NVIDIA card, from a service on crux
# (cprussin/dotfiles: config/machines/crux/gpu-usage.nix). The runner's own
# PID namespace hides every process from `nvidia-smi pmon` here, so it reads
# them in the host's and sums them by systemd unit. QEMU is the only process
# on the card in this runner's unit. Its night view: this runs on a
# sandboxed runner, which may read the readings only while a night has
# crux's cameras stopped.
GPU_USAGE = "/run/gpu-usage-night/units.json"
# Besides the cameras, the services crux stops for a night
# (cprussin/dotfiles: config/machines/crux/benchmark-quiet.nix): one running
# in a stretch means a deploy or a hand started it again.
PAUSED = ["syncthing.service", "immich-server.service", "immich-machine-learning.service"]
# The night view's epoch as the night began (the workflow's): every reading
# must share it, so a view that closed and opened again at any point of the
# night, between runs or within one, fails the run that sees it.
GPU_EPOCH = os.environ.get("BENCH_GPU_EPOCH")


def gpu_settings():
    """The NVIDIA card's driver and the settings that set its speed: power limits,
    application clocks, persistence and compute modes."""
    result = subprocess.run(
        [
            "/run/current-system/sw/bin/nvidia-smi",
            "--query-gpu=driver_version,power.limit,enforced.power.limit,clocks.applications.graphics,clocks.applications.memory,persistence_mode,compute_mode",
            "--format=csv,noheader",
        ],
        capture_output=True,
        text=True,
        timeout=30,
    )
    if result.returncode != 0:
        raise RuntimeError(f"nvidia-smi couldn't read the card's settings: {result.stderr.strip()}")
    return result.stdout.strip()


# The card's heat and clocks at each end of each stretch: its temperature,
# performance state, shader clock and the reasons its clocks are held
# (thermal and power slowdowns among them, a bitmask).
GPU_HEAT = ("gpuTempC", "pstate", "smClockMhz", "clockEventReasons")
GPU_HEAT_FIELDS = "temperature.gpu,pstate,clocks.sm,clocks_event_reasons.active"


def thermal():
    """The card's heat and clocks (GPU_HEAT, each card's), crux's CPU
    package temperatures, and its CPUs' thermal throttle events so far
    (Intel's counts, every CPU's summed; None without them). Read only at a
    stretch's ends, outside it: the card's query runs nvidia-smi."""
    # A failed or hung read is recorded, not raised: it runs at every
    # stretch's ends, and the summary counts a run with one incomplete.
    try:
        result = subprocess.run(
            ["/run/current-system/sw/bin/nvidia-smi", f"--query-gpu={GPU_HEAT_FIELDS}", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=30,
        )
        error = (
            None
            if result.returncode == 0
            else masked(result.stderr.strip() or result.stdout.strip() or f"exit {result.returncode}")
        )
        stdout = result.stdout
    except subprocess.TimeoutExpired:
        error, stdout = "nvidia-smi timed out", ""
    except OSError as failure:
        error, stdout = f"nvidia-smi couldn't run: {failure.strerror}", ""
    counts = glob.glob("/sys/devices/system/cpu/cpu*/thermal_throttle/*_throttle_count")
    return {
        "gpus": [
            dict(zip(GPU_HEAT, (field.strip() for field in line.split(","))))
            for line in (stdout.strip().splitlines() if error is None else [])
        ],
        # coretemp's "Package id N", or k10temp's "Tctl".
        "cpuPackageC": [
            int(read_text(label.removesuffix("_label") + "_input")) / 1000
            for label in sorted(glob.glob("/sys/class/hwmon/hwmon*/temp*_label"))
            if read_text(label).startswith(("Package id", "Tctl"))
        ],
        "cpuThrottleCount": sum(int(read_text(path)) for path in counts) if counts else None,
        **({} if error is None else {"error": error}),
    }


def read_text(path, missing=None):
    """A sysfs file's text; `missing` if it isn't there (when given). One
    that can't be read fails the run."""
    try:
        with open(path) as file:
            return file.read().strip()
    except FileNotFoundError:
        if missing is None:
            raise
        return missing


def own_unit():
    with open("/proc/self/cgroup") as file:
        for line in file:
            if line.startswith("0::/system.slice/"):
                return line[len("0::/system.slice/"):].split("/")[0].strip()
    raise RuntimeError("this runner is in no system service")


def gpu_usage():
    """The usage file and this runner's entry in it, None before QEMU's
    first context on the card."""
    try:
        with open(GPU_USAGE) as file:
            usage = json.load(file)
    except FileNotFoundError:
        raise RuntimeError(
            f"no {GPU_USAGE}: is crux's gpu-usage service running, and are the cameras still stopped?"
        ) from None
    except PermissionError:
        raise RuntimeError(f"this runner may not read {GPU_USAGE}: only the CI group's (domicile-ci)") from None
    # It writes about once a second; older means it stopped or hangs.
    if time.time() - usage["time"] > 30:
        raise RuntimeError(f"{GPU_USAGE} is {time.time() - usage['time']:.0f} s old: is crux's gpu-usage service running?")
    if GPU_EPOCH is not None and usage["epoch"] != float(GPU_EPOCH):
        raise RuntimeError(
            f"{GPU_USAGE} started over during the night (epoch {usage['epoch']}, not {GPU_EPOCH}): gpu-usage restarted, or its view closed as the cameras ran"
        )
    own = own_unit()
    # A night measures on a sandboxed runner only (cprussin/dotfiles:
    # domicile-ci.nix): one on crux's owner's runners would run this
    # unsigned code as its owner.
    if not re.fullmatch(r"github-runner-domicile-pr(-two)?\.service", own):
        raise RuntimeError(f"this runs on {own}, not one of crux's sandboxed runners")
    return usage, usage["units"].get(own)


CGROUPS = "/sys/fs/cgroup/system.slice"


def cgroup_usec(unit):
    """A system service's CPU so far, in microseconds; None once it's gone."""
    try:
        with open(f"{CGROUPS}/{unit}/cpu.stat") as file:
            for line in file:
                if line.startswith("usage_usec "):
                    return int(line.split()[1])
    except FileNotFoundError:
        return None
    raise RuntimeError(f"no usage_usec in {CGROUPS}/{unit}/cpu.stat")


def build_pool():
    """The pool under crux's /build, where each boot's image and disk go
    (and /nix, on the same pool)."""
    pool = subprocess.run(
        ["/run/current-system/sw/bin/findmnt", "-no", "SOURCE", "--target", "/build"], capture_output=True, text=True, check=True
    ).stdout.strip().split("/")[0]
    if not re.fullmatch(r"[A-Za-z0-9_.:-]+", pool):
        raise RuntimeError("can't tell which pool /build is on")
    return pool


def pool_props(pool, *names):
    return subprocess.run(
        ["/run/current-system/sw/bin/zpool", "get", "-Hp", "-o", "value", ",".join(names), pool],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.split()


# crux's pool for its hand-run backup (cprussin/dotfiles:
# config/machines/crux/backup.nix's `run-backup`, a `zfs send | zfs recv`
# to it): imported for the whole of a backup, and while a person browses
# it. This runner's PID namespace hides the backup's processes.
BACKUP_POOL = "tank-backup"


def imported_pools():
    return subprocess.run(
        ["/run/current-system/sw/bin/zpool", "list", "-H", "-o", "name"], capture_output=True, text=True, check=True
    ).stdout.split()


def pool_disks(pool):
    """The kernel's names of a pool's disks, as /proc/diskstats names them:
    only read, never recorded (a disk's name can hold its serial)."""
    status = subprocess.run(
        ["/run/current-system/sw/bin/zpool", "status", "-P", "-L", pool], capture_output=True, text=True
    )
    # A pool exported since it was listed (tank-backup, say) has no disks
    # to read: none, rather than failing a run over a reading.
    if status.returncode != 0:
        return None
    return sorted({os.path.basename(path) for path in re.findall(r"^\s+(/dev/\S+)", status.stdout, re.M)})


def host_io(pools):
    """What crux's disks, network and ZFS ARC have done so far: each
    imported pool's disks' sectors read and written and their reads and
    writes (by pool, its disks unnamed); the bytes its network cards and its
    WireGuard interfaces received and sent; the ARC's hits and misses (None
    without them). A copy, sync or download on the host shows here, in
    kernel threads outside every service's CPU."""
    with open("/proc/diskstats") as file:
        disks = {fields[2]: fields for fields in (line.split() for line in file)}
    with open("/proc/net/dev") as file:
        interfaces = {
            name.strip(): [int(field) for field in counters.split()]
            for name, counters in (line.split(":", 1) for line in file if ":" in line)
        }
    arcstats = read_text("/proc/spl/kstat/zfs/arcstats", "")
    arc = {fields[0]: int(fields[2]) for fields in (line.split() for line in arcstats.splitlines()) if len(fields) == 3 and fields[2].isdigit()}

    def pool_io(names):
        # diskstats: reads completed, sectors read, writes completed,
        # sectors written.
        rows = [disks[name] for name in names]
        return {
            "ios": sum(int(row[3]) + int(row[7]) for row in rows),
            "readSectors": sum(int(row[5]) for row in rows),
            "writtenSectors": sum(int(row[9]) for row in rows),
        }

    return {
        "pools": {pool: pool_io(names) for pool, names in ((pool, pool_disks(pool)) for pool in pools) if names is not None},
        # Received and sent: QEMU's own traffic (the apps' pages) goes out
        # through the cards too.
        "netCardBytes": sum(
            counters[0] + counters[8] for name, counters in interfaces.items() if os.path.exists(f"/sys/class/net/{name}/device")
        ),
        "wireguardBytes": sum(counters[0] + counters[8] for name, counters in interfaces.items() if name.startswith("wg")),
        "arcHits": arc.get("hits"),
        "arcMisses": arc.get("misses"),
    }


def host_io_since(start, end):
    """What crux's disks, network and ARC did between two `host_io()`s:
    pools imported at both ends only (a backup's pool imported at one is in
    `backupImported`)."""
    return {
        "pools": {
            pool: {key: end["pools"][pool][key] - start["pools"][pool][key] for key in start["pools"][pool]}
            for pool in sorted(set(start["pools"]) & set(end["pools"]))
        },
        **{key: end[key] - start[key] for key in ("netCardBytes", "wireguardBytes")},
        **{
            key: None if start[key] is None or end[key] is None else end[key] - start[key]
            for key in ("arcHits", "arcMisses")
        },
    }


# ZFS's module settings that change how fast crux reads and writes: the
# ARC's size limits, how much it buffers and how often it writes, and
# prefetch.
ZFS_PARAMETERS = ("zfs_arc_max", "zfs_arc_min", "zfs_dirty_data_max", "zfs_txg_timeout", "zfs_prefetch_disable")


def speed_settings():
    """crux's settings that set how fast it runs a given load, and its
    software: each CPU policy's scaling driver, governor,
    energy/performance preference and frequency limits; the driver's
    status, turbo, performance limits and dynamic boost; SMT; the idle
    governor; every CPU's energy/performance bias; the card's driver,
    power limits, application clocks, persistence and compute modes; the
    deployed system; the /build pool's autotrim; each CPU's idle states
    turned off, transparent huge pages, KSM, ZFS's ARC and write settings
    and the kernel's `vm.*` tunables. The night's runs must
    share them. Not the speed each
    core ran at, which follows its load. Read only at a run's ends: the
    card's query runs nvidia-smi, kept out of the timed stretches."""
    # Each by name, so a change to one CPU or policy shows even where
    # another already had the value it changed to. A file a kernel has is
    # read or the run fails.
    return sorted(
        {
            f"{os.path.basename(policy)}/{name}={read_text(f'{policy}/{name}', '-')}"
            for policy in glob.glob("/sys/devices/system/cpu/cpufreq/policy*")
            for name in (
                "scaling_driver",
                "scaling_governor",
                "energy_performance_preference",
                "scaling_min_freq",
                "scaling_max_freq",
            )
        }
        | {
            f"{name}={read_text(f'/sys/devices/system/cpu/{name}')}"
            for name in (
                "intel_pstate/status",
                "intel_pstate/no_turbo",
                "intel_pstate/min_perf_pct",
                "intel_pstate/max_perf_pct",
                "intel_pstate/hwp_dynamic_boost",
                "cpufreq/boost",
                "smt/control",
                "cpuidle/current_governor",
            )
            if os.path.exists(f"/sys/devices/system/cpu/{name}")
        }
        | {
            f"{path.split('/')[5]}/energy_perf_bias={read_text(path)}"
            for path in glob.glob("/sys/devices/system/cpu/cpu*/power/energy_perf_bias")
        }
        # Idle states turned off, transparent huge pages, KSM, ZFS's ARC
        # and write limits and the kernel's memory tunables: each changes
        # how fast the same load runs.
        | {
            f"{path.split('/')[5]}/{path.split('/')[7]}/disable={read_text(path)}"
            for path in glob.glob("/sys/devices/system/cpu/cpu*/cpuidle/state*/disable")
        }
        | {
            f"{name}={read_text(f'/sys/kernel/mm/{name}')}"
            for name in ("transparent_hugepage/enabled", "transparent_hugepage/defrag", "ksm/run")
            if os.path.exists(f"/sys/kernel/mm/{name}")
        }
        | {f"zfs/{name}={read_text(f'/sys/module/zfs/parameters/{name}')}" for name in ZFS_PARAMETERS}
        # Every one this runner may read; `stat_refresh` refreshes the
        # kernel's counters when read.
        | {
            f"vm.{name}={read_text(f'/proc/sys/vm/{name}')}"
            for name in os.listdir("/proc/sys/vm")
            if name != "stat_refresh" and os.access(f"/proc/sys/vm/{name}", os.R_OK)
        }
        | {f"gpu={gpu_settings()}"}
        # The host's software: a deploy between two runs changes crux for
        # the desktops after it.
        | {f"system={os.readlink('/run/current-system')}"}
        # Whether the pool trims what it frees: the last boot's frees would
        # then send trims to its disks in the next.
        | {f"autotrim={pool_props(build_pool(), 'autotrim')[0]}"}
    )


def nfsd_served():
    """What crux's NFS server has served since it started: bytes read and
    written (its `io` line) and calls answered (its `rpc` line), so
    metadata work that moves few bytes counts too; 0, 0 on a host serving
    none."""
    try:
        with open("/proc/net/rpc/nfsd") as file:
            lines = {line.split()[0]: line.split()[1:] for line in file if line.strip()}
    except FileNotFoundError:
        # No NFS server, which crux has: a GPU run there must see it.
        if os.path.exists("/proc/fs/nfsd"):
            raise
        return 0, 0
    if "io" not in lines or "rpc" not in lines:
        raise RuntimeError("no io or rpc line in /proc/net/rpc/nfsd")
    return sum(int(field) for field in lines["io"][:2]), int(lines["rpc"][0])


def host_load(settings=False):
    """Where crux's other work stands: every other system service's CPU
    (the runners', the Nix daemon's, which builds for every runner, the
    timers'), the runners' GPU totals, this
    runner's own CPU, everyone's sessions' CPU, the rest of the card, and
    the whole host's busy CPU time."""
    # A scrub, resilver or trim of crux's pools works in kernel threads, in no
    # service: `zpool status` says whether one is under way.
    status = subprocess.run(
        ["/run/current-system/sw/bin/zpool", "status", "-t"], capture_output=True, text=True, check=True
    ).stdout
    # Only which kind, never the line: a trim's line starts with the disk's
    # name, its model and serial number.
    zfs_busy = sorted(
        {
            kind
            for kind, pattern in (
                ("scrub", r"scrub in progress"),
                ("resilver", r"resilver in progress"),
                ("trim", r"% trimmed, started at|\(trimming\)"),
            )
            if re.search(pattern, status)
        }
    )
    policies = speed_settings() if settings else None
    pools = imported_pools()
    io = host_io(pools)
    # Every counter below in one tight pass, nothing slow between them: a
    # gap at one end and not the other would move CPU between them.
    own = own_unit()
    usage, _ = gpu_usage()
    # The units' own counters next, right beside the slices' totals.
    # Every system service, not only the runners: crux's own timers (its
    # backups every 15 minutes, a ZFS scrub, Nix's garbage collection)
    # run beside a night too.
    others = sorted(
        {os.path.basename(os.path.dirname(path)) for path in glob.glob(f"{CGROUPS}/*/cpu.stat")}
        | {unit for unit in usage["units"] if unit.startswith("github-runner-domicile")}
    )
    units = {
        unit: {
            "cpuUsec": cgroup_usec(unit),
            "smPercentSum": usage["units"].get(unit, {}).get("smPercentSum", 0),
        }
        for unit in others
        if unit != own
    }
    with open("/proc/stat") as file:
        fields = [int(field) for field in file.readline().split()[1:]]
    # user nice system idle iowait irq softirq steal: everything but idle
    # and iowait, in USER_HZ.
    busy = sum(fields[:8]) - fields[3] - fields[4]
    with open("/sys/fs/cgroup/user.slice/cpu.stat") as file:
        user_usec = next(int(line.split()[1]) for line in file if line.startswith("usage_usec "))
    # Every system service's together, those that came and went included
    # (a parent cgroup keeps a removed child's use).
    # This runner's (QEMU's) right beside the services' total it is part
    # of: its use between two reads would count as a service that came
    # and went.
    own_usec = cgroup_usec(own)
    with open(f"{CGROUPS}/cpu.stat") as file:
        services_usec = next(int(line.split()[1]) for line in file if line.startswith("usage_usec "))
    if own_usec is None:
        raise RuntimeError(f"no {CGROUPS}/{own}/cpu.stat")
    # Containers (crux's home automation), outside system.slice: counted
    # with the always-on services.
    try:
        with open("/sys/fs/cgroup/machine.slice/cpu.stat") as file:
            machines_usec = next(int(line.split()[1]) for line in file if line.startswith("usage_usec "))
    except FileNotFoundError:
        machines_usec = 0
    # After the tight pass: only tabled, never subtracted from it.
    kernel = kernel_work()
    return {
        "zfsBusy": zfs_busy,
        # crux's NFS server works in kernel threads, in no service: what it
        # has served so far, in bytes read and written and calls answered.
        **dict(zip(("nfsdBytes", "nfsdCalls"), nfsd_served())),
        # crux stops its cameras for a night (dotfiles: benchmark-quiet.nix);
        # one running means a deploy or a hand started them again.
        "camerasRunning": os.path.isdir("/sys/fs/cgroup/system.slice/frigate.service"),
        # crux stops Syncthing and Immich for a night too, the same way.
        "pausedRunning": [unit for unit in PAUSED if os.path.isdir(f"/sys/fs/cgroup/system.slice/{unit}")],
        "backupImported": BACKUP_POOL in pools,
        "io": io,
        "epoch": usage["epoch"],
        "samples": usage["samples"],
        "hostBusySeconds": busy / os.sysconf("SC_CLK_TCK"),
        "ownUnit": own,
        **({"cpuPolicies": policies} if settings else {}),
        "ownCpuUsec": own_usec,
        # Everyone's sessions and user services: a person working on crux.
        "userCpuUsec": user_usec,
        "servicesCpuUsec": services_usec,
        "machinesCpuUsec": machines_usec,
        # Everything else on the card, unnamed (Frigate's decoders, a
        # session): its shader cores' and its video engines' (encode,
        # decode, JPEG) busy sums; None from a gpu-usage service too old to
        # total them.
        "othersSmPercentSum": usage["others"]["smPercentSum"] if "others" in usage else None,
        "othersVideoPercentSum": usage["others"].get("videoPercentSum") if "others" in usage else None,
        "sessionsSmPercentSum": usage["others"].get("sessionsSmPercentSum") if "others" in usage else None,
        "units": units,
        "kernel": kernel,
        "seconds": time.monotonic(),
    }


# /proc/vmstat's counters of the kernel's own memory work, which runs in
# kernel threads (kswapd, kcompactd) or in whoever faults: reclaim,
# compaction, transparent huge pages.
VMSTAT = re.compile(r"^(pgscan_kswapd|pgsteal_kswapd|pgscan_direct|compact_stall|compact_daemon_wake|thp_fault_alloc|thp_collapse_alloc)$")


def kernel_work():
    """Where crux's CPU outside every service goes, so a burst names
    itself: the root cgroup's CPU less its children's (kernel threads and
    interrupts, as the runners' sandbox can't see other processes), the CPU's modes, each
    softirq's count, the kernel's memory work and KSM's scans. Each None
    where crux doesn't have it."""
    def usage(path):
        try:
            with open(path) as file:
                return next((int(line.split()[1]) for line in file if line.startswith("usage_usec ")), None)
        except FileNotFoundError:
            return None
    root = usage("/sys/fs/cgroup/cpu.stat")
    children = [usage(path) for path in glob.glob("/sys/fs/cgroup/*/cpu.stat")]
    with open("/proc/stat") as file:
        modes = dict(zip(("user", "nice", "system", "idle", "iowait", "irq", "softirq", "steal"), (int(field) for field in file.readline().split()[1:9])))
    softirqs = {}
    with open("/proc/softirqs") as file:
        for line in file.readlines()[1:]:
            name, *counts = line.split()
            softirqs[name.rstrip(":")] = sum(int(count) for count in counts)
    vmstat = {}
    with open("/proc/vmstat") as file:
        for line in file:
            name, value = line.split()
            if VMSTAT.match(name):
                vmstat[name] = int(value)
    scans = read_text("/sys/kernel/mm/ksm/full_scans", "")
    return {
        "rootOnlyUsec": None
        if root is None or None in children
        else root - sum(child for child in children if child is not None),
        "modes": modes,
        "softirqs": softirqs,
        "vmstat": vmstat,
        "ksmFullScans": int(scans) if scans.isdigit() else None,
    }


def cgroup_cpu(path):
    """A cgroup's CPU so far, in microseconds: all, in user mode and in the
    kernel; None once it is gone."""
    try:
        with open(f"{path}/cpu.stat") as file:
            fields = dict(line.split() for line in file)
    except (OSError, ValueError):
        return None
    return {key: int(fields.get(f"{key}_usec", 0)) for key in ("usage", "user", "system")}


def crux_sample():
    """crux's CPU now, by top-level cgroup, for a burst outside every
    service to name itself over a window (`crux_intervals`): the root's and
    each top-level cgroup's, /proc/stat's line (guest time among it, which a
    VM outside the runners would make) and how many processes the root
    holds that this sandbox can see."""
    top = {}
    for path in glob.glob("/sys/fs/cgroup/*/cpu.stat"):
        name = os.path.basename(os.path.dirname(path))
        cpu = cgroup_cpu(os.path.dirname(path))
        if cpu is not None:
            top[name] = cpu
    with open("/proc/stat") as file:
        stat = [int(field) for field in file.readline().split()[1:]]
    try:
        with open("/sys/fs/cgroup/cgroup.procs") as file:
            procs = sum(1 for line in file if line.strip() not in ("", "0"))
    except OSError:
        procs = None
    sched = schedstat_cpus()
    return {
        "at": time.monotonic(),
        "root": cgroup_cpu("/sys/fs/cgroup"),
        "top": top,
        "stat": stat,
        "rootProcs": procs,
        "runNs": None if sched is None else sched["runNs"],
        "waitNs": None if sched is None else sched["waitNs"],
        "cpus": None if sched is None else sched["cpus"],
        "ownWaitUsec": own_cpu_wait_usec(),
    }


def schedstat_cpus():
    """Every CPU's time running tasks and tasks' time waiting to run so far,
    in nanoseconds, by the scheduler's own clock (/proc/schedstat's seventh
    and eighth fields on each cpu line), and which CPUs it listed; None
    without it. /proc/stat and the root cgroup count by the tick, which a
    task that wakes in step with the tick can fool; this and each cgroup's
    count are exact, so the two together say whether a burst in the root's
    own figure is real. Only online CPUs are listed, so a set that changed
    between two readings can't be compared."""
    try:
        with open("/proc/schedstat") as file:
            lines = [line.split() for line in file if line.startswith("cpu")]
    except OSError:
        return None
    try:
        return {
            "runNs": sum(int(fields[7]) for fields in lines),
            "waitNs": sum(int(fields[8]) for fields in lines),
            "cpus": sorted(fields[0] for fields in lines),
        }
    except (IndexError, ValueError):
        return None


def own_cpu_wait_usec():
    """How long this runner's tasks (its VM's) have waited for a CPU so
    far, in microseconds: its cgroup's CPU pressure, "some" (at least one
    task runnable and not running). None without it."""
    try:
        with open(f"{CGROUPS}/{own_unit()}/cpu.pressure") as file:
            for line in file:
                if line.startswith("some "):
                    return int(line.split("total=")[1].split()[0])
    except (OSError, IndexError, ValueError, RuntimeError):
        return None
    return None


def crux_intervals(readings):
    """Each interval between two `crux_sample`s: the root's own CPU (the
    root's less the top-level cgroups' there at both ends), in user mode and
    in the kernel; guest time; each top-level cgroup's; those there at one end
    only, whose use is in the root's own; and the root's processes."""
    hertz = os.sysconf("SC_CLK_TCK")
    made = []
    for before, after in zip(readings, readings[1:]):
        if before["root"] is None or after["root"] is None:
            continue
        # A cgroup made again under the same name started its count over:
        # it came and went.
        both = sorted(
            name
            for name in set(before["top"]) & set(after["top"])
            if after["top"][name]["usage"] >= before["top"][name]["usage"]
        )
        used = {name: {key: after["top"][name][key] - before["top"][name][key] for key in ("usage", "user", "system")} for name in both}
        made.append({
            "seconds": round(after["at"] - before["at"], 2),
            "rootOnly": {
                key: round((after["root"][key] - before["root"][key] - sum(cpu[key] for cpu in used.values())) / 1e6, 2)
                for key in ("usage", "user", "system")
            },
            # /proc/stat's ninth field: time in guests, counted in user too.
            "guestSeconds": round((after["stat"][8] - before["stat"][8]) / hertz, 2) if len(after["stat"]) > 8 else None,
            "top": {name: round(cpu["usage"] / 1e6, 2) for name, cpu in used.items()},
            "cameAndWent": sorted((set(before["top"]) | set(after["top"])) - set(both)),
            "rootProcs": after["rootProcs"],
            # By the scheduler's exact clock: every task's run time, and
            # that less the top-level cgroups' (the root's own tasks and
            # kernel threads, interrupts aside), beside the ticks' figures.
            **(
                {}
                if before.get("runNs") is None or after.get("runNs") is None
                else {
                    "runSeconds": round((after["runNs"] - before["runNs"]) / 1e9, 2),
                    "rootOnlyRunSeconds": round(
                        (after["runNs"] - before["runNs"]) / 1e9 - sum(cpu["usage"] for cpu in used.values()) / 1e6, 2
                    ),
                    # A CPU went offline or came back: its run time left or
                    # joined the sum, so this interval's isn't comparable.
                    "cpusChanged": before.get("cpus") != after.get("cpus"),
                    # Tasks' time waiting for a CPU, crux's and this runner's
                    # alone: a burst the ticks see but run time doesn't may
                    # still have held the VM off its CPUs.
                    **(
                        {}
                        if before.get("waitNs") is None or after.get("waitNs") is None
                        else {"waitSeconds": round((after["waitNs"] - before["waitNs"]) / 1e9, 2)}
                    ),
                    **(
                        {}
                        if before.get("ownWaitUsec") is None or after.get("ownWaitUsec") is None
                        else {"ownWaitSeconds": round((after["ownWaitUsec"] - before["ownWaitUsec"]) / 1e6, 2)}
                    ),
                    "busyTickSeconds": round(
                        (sum(after["stat"][:8]) - after["stat"][3] - after["stat"][4] - sum(before["stat"][:8]) + before["stat"][3] + before["stat"][4])
                        / hertz,
                        2,
                    ),
                }
            ),
        })
    return made


def kernel_work_since(start, end):
    """`kernel_work` from `start` to `end`: the kernel threads' and
    interrupts' CPU in seconds, the modes' in seconds, the rest as counts."""
    hertz = os.sysconf("SC_CLK_TCK")
    return {
        "threadsCpuSeconds": None
        if start["rootOnlyUsec"] is None or end["rootOnlyUsec"] is None
        else (end["rootOnlyUsec"] - start["rootOnlyUsec"]) / 1e6,
        "modesSeconds": {mode: (end["modes"][mode] - start["modes"][mode]) / hertz for mode in end["modes"]},
        "softirqs": {name: end["softirqs"][name] - start["softirqs"].get(name, 0) for name in end["softirqs"]},
        "vmstat": {name: end["vmstat"][name] - start["vmstat"].get(name, 0) for name in end["vmstat"]},
        "ksmFullScans": None
        if start["ksmFullScans"] is None or end["ksmFullScans"] is None
        else end["ksmFullScans"] - start["ksmFullScans"],
    }


# crux's always-on services, which serve its own network around the clock (a
# camera recorder, home automation, photos, chat, DNS, the GPU sampler): they
# run beside every desktop alike, so they aren't held to the summary's limit
# on other work, only totaled (`alwaysOnCpuSeconds`) and tabled. Every other
# service is held to it.
ALWAYS_ON = re.compile(
    r"^(frigate|go2rtc|podman-|zwave-js|home-assistant|immich|postgresql|redis|matrix-synapse|vaultwarden|nginx"
    r"|coredns|vsftpd|cups|mosquitto|syncthing|gpu-usage|systemd-journald|systemd-udevd|systemd-logind"
    r"|systemd-networkd|systemd-resolved|systemd-timesyncd|dbus|nscd|sshd|nvidia-persistenced|zfs-zed|wireguard"
    r"|acpid|cron|tailscaled"
    # A web service of the person's own, the kernel's network tuner (which
    # follows every host connection, QEMU's among them), the UPS monitor and
    # the NFS server's daemons.
    r"|private|bpftune|pwrstatd|nfs-|nfsdcld|rpc-|rpcbind)"
)
# The services named in the results: the runners and the Nix daemon, held to
# the limit by name. crux's other services are its owner's business: one
# over the limit is listed by a public kind, or as "another service".
NAMED = re.compile(r"^(github-runner-domicile[a-z-]*\.service|nix-daemon\.service)$")
KINDS = [
    (re.compile(r"^borgbackup-job-"), "a backup"),
    (re.compile(r"^zfs-snapshot-"), "a ZFS snapshot"),
    (re.compile(r"^(zfs-scrub|zpool-trim)"), "a ZFS scrub or trim"),
    (re.compile(r"^fstrim"), "a filesystem trim"),
    (re.compile(r"^nix-(gc|optim)"), "Nix's garbage collection"),
    (re.compile(r"^bootstrap-chromium-tree"), "the Chromium tree's sync"),
    (re.compile(r"^domicile-sandbox"), "the CI sandbox's upkeep"),
]


def service_kind(unit):
    return next((kind for pattern, kind in KINDS if pattern.search(unit)), "another service")


def host_load_since(start, end=None):
    """The rest of crux's load from `start` to `end` (a `host_load()`, by
    default now). A unit that started, stopped
    or restarted in between (its counter reset) is listed in `changed`, its
    use counted with the services that came and went."""
    end = end if end is not None else host_load()
    if start["epoch"] != end["epoch"]:
        raise RuntimeError("crux's GPU readings started over during a measurement (gpu-usage restarted, or its night view closed and reopened as the cameras ran)")
    units = {}
    services = []
    always_on = 0.0
    other_services = 0.0
    changed = []
    present = 0.0
    for unit in sorted(set(start["units"]) | set(end["units"])):
        before, after = start["units"].get(unit), end["units"].get(unit)
        cpu_before = before["cpuUsec"] if before else None
        cpu_after = after["cpuUsec"] if after else None
        if cpu_before is None and cpu_after is None:
            continue
        if cpu_before is None or cpu_after is None or cpu_after < cpu_before:
            # Its use in the stretch is in comeAndGoneCpuSeconds.
            changed.append(unit if NAMED.match(unit) else service_kind(unit))
            continue
        used = (cpu_after - cpu_before) / 1e6
        present += used
        if NAMED.match(unit):
            units[unit] = {
                "cpuSeconds": used,
                "smPercentSum": (after["smPercentSum"] if after else 0) - (before["smPercentSum"] if before else 0),
            }
        elif ALWAYS_ON.match(unit):
            always_on += used
        else:
            other_services += used
            if used >= 0.05:
                services.append({"kind": service_kind(unit), "cpuSeconds": used})
    return {
        # Any pool scrubbed, resilvered or trimmed at either end.
        "zfsBusy": sorted(set(start["zfsBusy"]) | set(end["zfsBusy"])),
        # What crux's NFS server served in the stretch, in bytes and calls
        # (all since, if it restarted in between).
        **{
            key: end[key] - start[key] if end[key] >= start[key] else end[key]
            for key in ("nfsdBytes", "nfsdCalls")
        },
        "camerasRunning": start["camerasRunning"] or end["camerasRunning"],
        "pausedRunning": sorted(set(start["pausedRunning"]) | set(end["pausedRunning"])),
        # crux's backup pool imported at either end: its hand-run backup
        # may have been copying.
        "backupImported": start["backupImported"] or end["backupImported"],
        "io": host_io_since(start["io"], end["io"]),
        "seconds": end["seconds"] - start["seconds"],
        "gpuSamples": end["samples"] - start["samples"],
        "hostBusySeconds": end["hostBusySeconds"] - start["hostBusySeconds"],
        "kernel": kernel_work_since(start["kernel"], end["kernel"]),
        # Which runner's unit measured: nights moved from the person's
        # runners to a sandboxed one (2026-12), so a claim across nights
        # can tell them apart.
        "ownUnit": end["ownUnit"],
        # The GPU readings' epoch (the night view's, on crux): the summary
        # refuses a night whose runs don't share one.
        "gpuEpoch": end["epoch"],
        # crux's speed settings and software at either end, where both
        # read them (a run's ends).
        **(
            {"cpuPolicies": sorted(set(start["cpuPolicies"]) | set(end["cpuPolicies"]))}
            if "cpuPolicies" in start and "cpuPolicies" in end
            else {}
        ),
        "ownCpuSeconds": (end["ownCpuUsec"] - start["ownCpuUsec"]) / 1e6,
        "userCpuSeconds": (end["userCpuUsec"] - start["userCpuUsec"]) / 1e6,
        # Services that weren't there at both ends (a timer's job that ran
        # between them, or one that started or stopped): all services' use
        # but this runner's and those at both ends.
        "comeAndGoneCpuSeconds": (
            end["servicesCpuUsec"]
            - start["servicesCpuUsec"]
            - (end["ownCpuUsec"] - start["ownCpuUsec"])
            - round(present * 1e6)
        )
        / 1e6,
        "alwaysOnCpuSeconds": always_on + (end["machinesCpuUsec"] - start["machinesCpuUsec"]) / 1e6,
        # Every other service with any use to speak of, by kind, and every
        # other service's use, however small, together.
        "services": services,
        "otherServicesCpuSeconds": other_services,
        "othersSmPercentSum": None
        if start["othersSmPercentSum"] is None or end["othersSmPercentSum"] is None
        else end["othersSmPercentSum"] - start["othersSmPercentSum"],
        "othersVideoPercentSum": None
        if start["othersVideoPercentSum"] is None or end["othersVideoPercentSum"] is None
        else end["othersVideoPercentSum"] - start["othersVideoPercentSum"],
        # Anyone's session on the card: a person at crux using it.
        "sessionsSmPercentSum": None
        if start["sessionsSmPercentSum"] is None or end["sessionsSmPercentSum"] is None
        else end["sessionsSmPercentSum"] - start["sessionsSmPercentSum"],
        "units": units,
        # Services that started or stopped (not held against the night:
        # their use is in comeAndGoneCpuSeconds), by kind.
        "changed": sorted(changed),
    }


def host_sample(pid):
    """QEMU's CPU ticks and its share of the host's NVIDIA card."""
    with open(f"/proc/{pid}/stat") as file:
        fields = file.read().rsplit(")", 1)[1].split()
    _, mine = gpu_usage()
    return {
        "gpuMib": mine["fbMib"] if mine else 0,
        "gpuPercent": mine["sm"] if mine else 0,
        # utime and stime, every thread's.
        "qemuTicks": int(fields[11]) + int(fields[12]),
        "seconds": time.monotonic(),
    }


def screenshot(name):
    """A picture of the screen in the run's output directory, the proof of
    what the run measured.

    Taken in the session with the desktop's own tool: under virgl, QEMU's
    `screendump` has "no surface" to read. The console has no session.
    """
    if DESKTOP["screenshot"] is None and DESKTOP["gpu"]:
        # The console's text instead, which needs no surface.
        path = f"/tmp/{name}.txt"
        machine.succeed(f"setterm --dump 1 --file {path}")
        machine.copy_from_machine(path)
        return
    if DESKTOP["screenshot"] is None:
        machine.screenshot(name)
        return
    path = f"/tmp/{name}.png"
    # The tool runs in a scope of its own, so whatever it leaves running
    # (Spectacle can stay up after a shot), which the window would count as
    # the desktop's, is stopped once the shot is taken, and logged.
    unit = f"bench-shot-{name}.scope"
    scope = ["systemd-run", "--user", "--scope", "--quiet", f"--unit={unit}", "--"]
    # A tool that hangs fails the boot now, not at the driver's timeout.
    machine.succeed(f"timeout 60 {session_command(scope + DESKTOP['screenshot'] + [path])} 2>&1")
    machine.copy_from_machine(path)
    machine.sleep(dt.timedelta(seconds=2))
    left = machine.succeed(
        session_command(
            [
                "sh",
                "-c",
                f"if systemctl --user is-active -q {unit}; then"
                f" systemd-cgls --no-pager --user-unit {unit}; systemctl --user stop {unit}; fi",
            ]
        )
    )
    if left.strip():
        print(f"screenshot {name}: stopped what the tool left running: {left.strip()}")


# Traces each frame a compositor puts on the VM's screen while the page
# animates: virtio-gpu's RESOURCE_FLUSH (0x0104, 260), which its driver
# sends for each update of a screen's plane, whoever draws and on either
# card. In a trace instance of its own, with its own filter, so the boot's
# trace of 3D contexts (`drawn_on_card`) keeps every line; on only for the
# test, outside the window.
FRAMES_TRACE = "/sys/kernel/tracing/instances/bench-frames"
PRESENTED_START = (
    "mountpoint -q /sys/kernel/tracing || mount -t tracefs tracefs /sys/kernel/tracing;"
    f" mkdir -p {FRAMES_TRACE} && cd {FRAMES_TRACE}"
    " && echo 'type == 260' >events/virtio_gpu/virtio_gpu_cmd_queue/filter"
    " && echo >trace && echo 1 >events/virtio_gpu/virtio_gpu_cmd_queue/enable"
)
PRESENTED_STOP = (
    f"cd {FRAMES_TRACE} && echo 0 >events/virtio_gpu/virtio_gpu_cmd_queue/enable"
    f" && cat trace && cd / && rmdir {FRAMES_TRACE}"
)


def presented_times(trace):
    """Each flush's time in a trace, in seconds on the trace's clock."""
    return [float(found[1]) for found in re.finditer(r"\s(\d+\.\d+): virtio_gpu_cmd_queue:", trace)]


# Animates a box on the page for 10 s and answers every frame's time.
ANIMATE = """new Promise((resolve) => {
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;left:0;top:0;width:200px;height:200px;"
    + "background:#c33;z-index:2147483647";
  document.documentElement.append(box);
  const times = [];
  const step = (now) => {
    times.push(now);
    box.style.transform = `translateX(${(now / 5) % 400}px)`;
    if (now - times[0] < 10000) requestAnimationFrame(step);
    else { box.remove(); resolve(times); }
  };
  requestAnimationFrame(step);
})"""

# Notes, on the wall clock in milliseconds, when the frame after each key
# press had run: its answer, a box that changes color, is then in a frame.
# Not from the event's own stamp: a Wayland client like Chromium stamps a
# key when its compositor hands it over, which leaves the compositor's share
# out, while Domicile's engine reads the kernel's stamp. The run times both
# from the kernel's stamp instead (`key_presses`).
LISTEN = """(() => {
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;left:0;top:0;width:50px;height:50px;"
    + "background:#33c;z-index:2147483647";
  document.documentElement.append(box);
  window.benchAnswered = [];
  window.benchRepeats = 0;
  const listener = (event) => {
    // A key held long enough to repeat answers once, for its press: a
    // repeat's later answer would count as more lag, and each desktop
    // repeats on its own delay.
    if (event.repeat) {
      window.benchRepeats += 1;
      return;
    }
    box.style.background = box.style.background === "rgb(51, 51, 204)" ? "#3c3" : "#33c";
    requestAnimationFrame(() => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () =>
        window.benchAnswered.push([event.key, performance.timeOrigin + performance.now()]);
      channel.port2.postMessage(null);
    });
  };
  addEventListener("keydown", listener, true);
  // Taken away once the keys are in, so the page holds nothing of the test
  // into the window.
  window.benchStop = () => {
    removeEventListener("keydown", listener, true);
    box.remove();
  };
})()"""


# A key's press as `evtest` prints it: the kernel's stamp, on the wall clock
# (evdev's default for a reader that doesn't ask for another).
PRESS = re.compile(r"^Event: time (\d+\.\d+), type 1 \(EV_KEY\), code \d+ \(KEY_(\w)\), value 1$")

# The letters pressed, one each: a letter, not a modifier (five presses of
# Shift turn on sticky keys on some desktops, and a function key past F12 is
# a media key a desktop may bind; nothing on the page takes a letter typed
# outside a field), and a different one each time, so each answer is matched
# to its own press and a press the page never saw is counted as missed.
KEYS = "abcdefghijklmnopqrst"


def key_presses(log):
    """Each letter's press and its kernel stamp in an `evtest` log, in
    seconds, by letter."""
    return {
        match[2].lower(): float(match[1]) for line in log.splitlines() if (match := PRESS.match(line.strip()))
    }


def lags(presses, answered):
    """Each answered letter's time from its own press to its answer, in
    seconds."""
    return [answer - presses[key] for key, answer in answered if key in presses]


def current_modes():
    """Each output's current mode, as `wayland-info` lists it, and its
    refresh rate in Hz: the line before a mode's `flags: current`."""
    listed = machine.succeed(session_command(["sh", "-c", "wayland-info -i wl_output"])).splitlines()
    modes = [
        (line.strip().rstrip(","), float(found.group(1)))
        for line, flags in zip(listed, listed[1:])
        if (found := re.search(r"refresh: ([0-9.]+) Hz", line)) and re.search(r"flags:.*\bcurrent\b", flags)
    ]
    if not modes:
        raise RuntimeError(f"wayland-info lists no current mode: {listed}")
    return modes


def drawn_on_card():
    """Which processes made a 3D context on the card since boot, from the
    VM's trace of virtio-gpu's context creation (`bench-gpu-contexts` in
    desktops.nix): a client drawing in software (pixman, llvmpipe) makes
    none. Recorded for the desktop's own drawers, whatever the workload."""
    trace = machine.succeed("cat /sys/kernel/tracing/trace")
    if "virtio_gpu_cmd_queue" not in machine.succeed("cat /sys/kernel/tracing/set_event"):
        raise RuntimeError("virtio-gpu's context creation isn't traced: bench-gpu-contexts didn't run")
    tgids = set(re.findall(r"\(\s*(\d+)\)\s+\[\d+\]", trace))
    for tgid in sorted(tgids, key=int):
        status, name = machine.execute(f"cat /proc/{tgid}/comm")
        CONTEXTS.append(name.strip() if status == 0 else "(exited)")
    for pattern in DESKTOP["drawers"]:
        pids = set(machine.execute(f"pgrep -u alice -f -- {shlex.quote(pattern)}")[1].split())
        if not pids:
            raise RuntimeError(f"no process matches {pattern}, which draws the desktop")
        ON_CARD[pattern] = bool(pids & tgids)
    print(f"3D contexts on the card: {CONTEXTS}; drawers on it: {ON_CARD}")


def smoothness():
    """The frame rate and long frames of an animated page, and the time from
    a key press to its paint, on the browser page that shows and has the
    keyboard: the last one opened, Slack and the editor beside it."""
    if DESKTOP["focusBrowser"] is not None:
        # The desktop's focus reaches the window, but Chromium can keep its
        # own off the page (on the address bar): the page's tab takes it.
        [front] = [target for target in browser_pages() if evaluate(target, "document.visibilityState") == "visible"]
        machine.succeed(f"bench-eval {shlex.quote(front['webSocketDebuggerUrl'])} --front")
        machine.succeed(session_command(DESKTOP["focusBrowser"]))
        machine.sleep(dt.timedelta(seconds=1))
    states = [
        (target, evaluate(target, "[document.visibilityState, document.hasFocus()]"))
        for target in browser_pages()
    ]
    shown = [target for target, state in states if state == ["visible", True]]
    if len(shown) != 1:
        found = [(re.split(r"[?#]", target["url"])[0], state) for target, state in states]
        raise RuntimeError(f"{len(shown)} browser pages show with the keyboard, not one: {found}")
    [target] = shown
    machine.succeed(PRESENTED_START)
    times = evaluate(target, ANIMATE)
    presented = presented_times(machine.succeed(PRESENTED_STOP))
    seconds = (times[-1] - times[0]) / 1000
    gaps = [later - earlier for earlier, later in zip(times, times[1:])]
    MEASURED["frameRate"] = round(len(gaps) / seconds, 1)
    # Frames the compositor put on screen meanwhile, counted the same way
    # on every desktop: the animation's own rate may time other events
    # (Domicile's engine runs callbacks off its own begin frames).
    if len(presented) < 2:
        raise RuntimeError(f"virtio-gpu flushed the screen {len(presented)} times while the page animated")
    MEASURED["presentedFrameRate"] = round((len(presented) - 1) / (presented[-1] - presented[0]), 1)
    RAW["presentedTimes"] = presented
    # Late: a callback at least one and a half of the output's refresh
    # periods after the last, so at least one refresh went by without one.
    # From the output's rate, not the page's own usual gap: a page held to
    # every other refresh is late on every frame, not on none.
    refreshes = {hz for _, hz in current_modes()}
    if len(refreshes) != 1:
        raise RuntimeError(f"the outputs refresh at {sorted(refreshes)}, not one rate")
    [hz] = refreshes
    if hz <= 0:
        raise RuntimeError("the output says no refresh rate, so no frame can be called late")
    period = 1000 / hz
    MEASURED["longFrames"] = round(sum(gap >= period * 1.5 for gap in gaps) * 10 / seconds, 1)
    RAW["frameTimesMs"] = times
    RAW["refreshHz"] = hz
    evaluate(target, LISTEN)
    # The keyboard QEMU's `sendkey` types on: its virtio keyboard, which the
    # NixOS test VM adds and QEMU puts first, not the PS/2 one. Read beside
    # the desktop: no reader grabs it.
    machine.succeed(
        "device=$(awk '/^N: Name=\"QEMU Virtio Keyboard\"/ { found = 1 }"
        " found && /^H: Handlers=/ { match($0, /event[0-9]+/); print substr($0, RSTART, RLENGTH); exit }'"
        " /proc/bus/input/devices) && test -n \"$device\""
        " && (stdbuf -oL evtest /dev/input/$device >/tmp/keys.log 2>&1 &)"
    )
    machine.sleep(dt.timedelta(seconds=1))
    for key in KEYS:
        machine.send_key(key)
        time.sleep(0.3)
    machine.sleep(dt.timedelta(seconds=1))
    machine.succeed("pkill -x evtest")
    presses = key_presses(machine.succeed("cat /tmp/keys.log"))
    if sorted(presses) != sorted(KEYS):
        raise RuntimeError(f"the kernel saw {''.join(sorted(presses))}, not {KEYS}")
    answered = [(key, answer / 1000) for key, answer in evaluate(target, "window.benchAnswered")]
    RAW["keyRepeats"] = evaluate(target, "window.benchRepeats")
    evaluate(target, "window.benchStop()")
    seen = {key for key, _ in answered}
    seen &= set(KEYS)
    if len(seen) < len(KEYS) * 3 // 4:
        raise RuntimeError(f"the page saw {len(seen)} of {len(KEYS)} key presses")
    MEASURED["keysAnswered"] = len(seen)
    RAW["keyPresses"] = presses
    RAW["keyAnswers"] = answered
    taken = [lag * 1000 for lag in lags(presses, answered)]
    MEASURED["inputLagMs"] = round(statistics.median(taken), 1)
    # Over the presses the page saw, within their range: a press it missed
    # is in `keysAnswered`, beside this.
    MEASURED["inputLagP95Ms"] = round(statistics.quantiles(taken, n=20, method="inclusive")[-1], 1)


# What a page draws WebGL with: the GPU's name, or SwiftShader in software.
WEBGL_RENDERER = """(() => {
  const gl = document.createElement("canvas").getContext("webgl");
  if (!gl) return "no WebGL";
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const renderer = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  // Let it go now, so the context holds no GPU memory of its own into the
  // window (initializing WebGL leaves some state in the GPU process).
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return renderer;
})()"""

# Domicile's Electron host's warnings and errors, from every log an app or the
# desktop wrote and the journal at warning and above (off the journal the
# host leaves its debug lines out), and the engine's word that an Electron
# preload didn't compile, so its page ran without it: once each, Slack's
# sign-in link masked and addresses' queries left off.
HOST_WARNINGS = (
    "{ cat /tmp/desktop.log /tmp/editor.log /tmp/slack*.log /tmp/browser-*.log;"
    " journalctl -b -p warning -o cat; } 2>/dev/null"
    " | grep -aE 'electron-host:|preload.* did not compile|preload stopped before"
    "|runs on the engine without what its wrappers set'"
    " | sed -E 's,slack://[^ ]*,slack://masked,g; s,magic-login/[^ ]*,magic-login/…,g; s,([A-Za-z][A-Za-z0-9+.-]*:(//|\\\\/\\\\/)[^ ?#]*)[?#][^ ]*,\\1,g' | sort -u | head -50 || true"
)

# The editor's processes, one line each, sorted (a Node service elsewhere
# shows its Chromium type, node.mojom.NodeService): every one of alice's
# processes whose command line runs from VSCodium's package (lib/vscode), labeled by its program and
# Chromium type, or for Domicile's Node hosts, the script it runs (not
# the sandbox loader it imports).
EDITOR_PROCESSES = (
    "for dir in /proc/[0-9]*; do"
    " grep -qE '^Uid:[[:space:]]+1000[[:space:]]' $dir/status 2>/dev/null || continue;"
    " args=$(tr '\\0' ' ' <$dir/cmdline 2>/dev/null) || continue;"
    " case $args in *vscodium*|*/lib/vscode/*) ;; *) continue;; esac;"
    " name=$(cat $dir/comm 2>/dev/null) || continue;"
    " type=$(grep -oE -- '--(type|utility-sub-type)=[^ ]*' <<<\"$args\" | tail -1 | cut -d= -f2 || true);"
    " script=$(sed -E 's/--import=[^ ]*//g' <<<\"$args\" | grep -oE '[^ /]+\\.(ts|js|mjs|cjs)( |$)' | head -1 | tr -d ' ' || true);"
    # Domicile's utility processes all run one script: each by the module
    # it was forked with, as a Node service (Electron's utilityProcess).
    " case $args in *utility-process-child.ts\\ *) rest=${args#*utility-process-child.ts };"
    " module=${rest%% *}; script=\"node-service:${module##*/}\";; esac;"
    " echo \"$name${type:+[$type]}${script:+ $script}\";"
    " done | sort"
)

# Each program's package, from the processes' executables and the paths
# in their command lines: which engine, Chromium, Slack and VSCodium, and
# which compositor and desktop parts (sway's, Hyprland's, GNOME's, Plasma's,
# Domicile's), each run had. A program started by name (`exec sway`) shows
# by its executable.
BINARIES = (
    "{ for dir in /proc/[0-9]*; do [ \"$(stat -c %u $dir 2>/dev/null)\" = 1000 ] && readlink $dir/exe; done;"
    " ps -u alice -o args=; } 2>/dev/null"
    " | grep -oE '/nix/store/[a-z0-9]{32}-[^/ ]+' | sed 's,^/nix/store/[a-z0-9]*-,,'"
    " | grep -E '^(domicile|manganese|chromium|slack|vscodium|electron|sway|hyprland|gnome-shell|mutter"
    "|kwin|plasma-workspace|xwayland|waybar-[0-9]|mako-[0-9]|bun-)' | sort -u || true"
)


# What a page shows and keeps animating: its visibility, and its running
# CSS and Web Animations, which redraw it every frame.
SHOWING = """[document.visibilityState,
  document.getAnimations().filter((a) => a.playState === "running").length]"""


def visible(target):
    """Whether a page says it is visible: a frozen hidden page may not
    answer at all, which counts as not visible rather than hanging."""
    status, output = machine.execute(
        f"timeout 10 bench-eval {shlex.quote(target['webSocketDebuggerUrl'])} {shlex.quote('document.visibilityState')}"
    )
    return status == 0 and json.loads(output) == "visible"


def app_page(app):
    """The page `app` shows: Slack's signed-in client, the browser's visible
    page, the editor's workbench. None if it has none."""
    found = {
        "slack": slack_clients,
        "browser": lambda: [t for t in browser_pages() if visible(t)],
        "editor": lambda: pages(DESKTOP["editorDevtoolsPort"], lambda url: "workbench" in url),
    }[app]()
    return found[0] if found else None


def gpu_features(port):
    """What the browser with DevTools on `port` composites, rasters and
    draws with, by chrome://gpu's feature status."""
    browser = json.loads(machine.succeed(f"curl -sf http://127.0.0.1:{port}/json/version"))
    status: dict[str, str] = json.loads(
        machine.succeed(f"bench-eval {shlex.quote(browser['webSocketDebuggerUrl'])} --gpu")
    )
    return {feature: status.get(feature, "absent") for feature in GPU_FEATURES}


def devtools_ports():
    """The DevTools ports this workload's apps answer on, and on Domicile
    its engine's, which holds the shell and every page, at rest too."""
    ports = {DESKTOP[f"{app}DevtoolsPort"] for app in WORKLOADS[WORKLOAD]}
    if DESKTOP["engineBuild"] is not None:
        ports.add(DESKTOP["browserDevtoolsPort"])
    return ports


def expected_targets(port):
    """The DevTools targets `port` should hold in this workload, as
    [what, whether a target is it, how many of it may be there]: each page
    the workload opens on it, once; on Domicile the shell's page, once; on
    stock Chromium its omnibox popup's page, which it may keep ready (a
    renderer Domicile, whose shell draws its own, doesn't have)."""
    def page(prefix):
        return lambda target: target.get("url", "").startswith(prefix)

    expected = []
    for app in WORKLOADS[WORKLOAD]:
        if DESKTOP[f"{app}DevtoolsPort"] != port:
            continue
        if app == "browser":
            expected += [(address, page(address), {1}) for address in DESKTOP["pages"]]
        elif app == "slack":
            expected.append(("Slack's client", page("https://app.slack.com/client"), {1}))
        else:
            expected.append(("the editor's workbench", lambda target: target.get("url", "").startswith("vscode-file:") and "workbench" in target["url"], {1}))
    if port == DESKTOP["browserDevtoolsPort"] and DESKTOP["engineBuild"] is not None:
        expected.append(("Domicile's shell", page("domicile://shell/"), {1}))
    elif port == DESKTOP["browserDevtoolsPort"] and "browser" in WORKLOADS[WORKLOAD]:
        expected.append(
            ("Chromium's omnibox popup", lambda target: target.get("type") == "browser_ui" and page("chrome://omnibox-popup.top-chrome")(target), {0, 1})
        )
    return expected


def check_targets(when):
    """That each DevTools port holds the pages `expected_targets` names and
    no other, `when` (before or after the window): a page one desktop keeps
    open and another doesn't (a second Slack client, a window an app opened
    on its own) is other work. Workers and frames are their page's, so
    left out. Before the window it fails the run; after it, it answers what
    differed, for the summary to refuse (the run's measures are kept)."""
    found = []
    for port in sorted(devtools_ports()):
        targets = [
            target
            for target in json.loads(machine.succeed(f"curl -sf --max-time 30 http://127.0.0.1:{port}/json/list"))
            if not target.get("type", "").endswith(("worker", "worklet")) and target.get("type") != "iframe"
        ]
        expected = expected_targets(port)
        counts = dict.fromkeys((what for what, _, _ in expected), 0)
        extras = []
        for target in targets:
            what = next((what for what, matches, _ in expected if matches(target)), None)
            if what is None:
                url = target.get("url", "")
                extras.append(f"{target.get('type')} {'/'.join(url.split('/')[:3]) if '://' in url else url}")
            else:
                counts[what] += 1
        wrong = [f"{what} ×{counts[what]}" for what, _, allowed in expected if counts[what] not in allowed]
        if extras or wrong:
            if when == "before":
                raise RuntimeError(masked(f"{when} the window, DevTools port {port} holds other pages than this workload's: extra {extras}, {wrong}"))
            found += [masked(f"DevTools {port}: extra {extra}") for extra in extras]
            found += [f"DevTools {port}: {count}" for count in wrong]
    return found


def on_the_card():
    """On a GPU run, what each app's pages draw WebGL with and what each
    app's browser composites, rasters and draws with (and on Domicile its
    engine's, at rest too), read after the window: the WebGL context the
    probe makes and drops leaves state in each browser's GPU process, one
    on Domicile and one per app elsewhere, which the window would hold.
    Fails the run if a page draws WebGL in software; what's off the card
    otherwise is recorded, and the summary refuses it."""
    for app in WORKLOADS[WORKLOAD]:
        RENDERERS[app] = evaluate(app_page(app), WEBGL_RENDERER)
        if re.search("swiftshader|llvmpipe|softpipe|software|no webgl", RENDERERS[app], re.I):
            raise RuntimeError(f"{app} draws in software on a GPU run: {RENDERERS[app]}")
        # WebGL on the card isn't the whole of it: a GPU process can still
        # composite or raster pages in software. Each app's browser says
        # what it does in hardware, as chrome://gpu does.
        FEATURES[app] = gpu_features(DESKTOP[f"{app}DevtoolsPort"])
    if DESKTOP["engineBuild"] is not None:
        # Domicile's engine composites the whole desktop, at rest too.
        FEATURES["desktop"] = gpu_features(DESKTOP["browserDevtoolsPort"])
    print(f"renderers: {RENDERERS}; features: {FEATURES}")


def port_holders(port):
    """The processes listening on `port`."""
    listening = machine.succeed(f"ss -Hltnp 'sport = :{port}' || true")
    return sorted(set(re.findall(r"pid=(\d+)", listening)))


def command_line(pid):
    """Process `pid`'s whole command line, an argument each, uncut.
    Chromium (and so Slack's, VSCodium's and Domicile's engine) writes its
    own over its arguments as one line, the arguments joined by spaces
    (`SetProcessTitleFromCommandLine`): split at the spaces again. No flag
    the checks read holds a space."""
    raw = base64.b64decode(machine.succeed(f"base64 -w0 /proc/{pid}/cmdline"))
    line = raw.decode(errors="replace").rstrip("\0").split("\0")
    return line[0].split(" ") if len(line) == 1 else line


def kept(line):
    """A command line as it is kept: Slack's sign-in link and workspace
    masked. The checks read the line unmasked."""
    return [masked(re.sub(r"magic-login/\S*", "magic-login/…", arg)) for arg in line]


def last_copy(line, flag):
    """The last argument in `line` that sets `flag`'s switch (all of it, up
    to an `=`), or None."""
    switch = flag.split("=")[0]
    found = [arg for arg in line if arg == switch or arg.startswith(switch + "=")]
    return found[-1] if found else None


def command_lines():
    """What each app ran with, as it ran: each DevTools port's holder's whole
    command line (Chromium's, Slack's and VSCodium's main process; Domicile's
    engine), and Domicile's Electron hosts'. Raises if a holder lacks a flag
    the desktop gives it (`flags`), or an app's host one the run gives that
    app (`hostFlags`), as a flag lost in a wrapper would leave
    that app doing other work than the README says."""
    found: dict[str, list[list[str]]] = {}
    for port in sorted(devtools_ports()):
        lines = [command_line(pid) for pid in port_holders(port)]
        # On every holder, and as the last copy of its switch: Chromium
        # takes a switch's last value, so a wrapper's later copy would win.
        missing = [
            flag
            for flag in DESKTOP["flags"].get(str(port), [])
            if not lines or not all(last_copy(line, flag) == flag for line in lines)
        ]
        if missing:
            raise RuntimeError(f"what holds DevTools port {port} runs without {missing}: {[kept(line) for line in lines]}")
        found[f"DevTools {port}"] = [kept(line) for line in lines]
    hosts = machine.execute("pgrep -u alice -f 'app-runtimes/electron/src/main\\.ts'")[1].split()
    lines = [command_line(pid) for pid in sorted(hosts)]
    if lines:
        found["Electron hosts"] = [kept(line) for line in lines]
    if DESKTOP["engineBuild"] is None:
        # Each app on Wayland, never Xwayland (every other desktop runs it):
        # the platform each of its processes was started on, at least one
        # of them saying, every one saying Wayland.
        table = [line.split(None, 2) for line in machine.succeed("ps -u alice -o pid=,ppid=,args=").splitlines()]
        parents = {row[0]: row[1] for row in table if len(row) >= 2}
        args = {row[0]: row[2] if len(row) == 3 else "" for row in table}

        def under(pid, root):
            while pid in parents and pid != root:
                pid = parents[pid]
            return pid == root

        for port in sorted(devtools_ports()):
            for holder in port_holders(port):
                platforms = sorted(
                    {
                        flag
                        for pid in args
                        if under(pid, holder)
                        for flag in re.findall(r"--ozone-platform=[a-z0-9_]+", args[pid])
                    }
                )
                if platforms != ["--ozone-platform=wayland"]:
                    raise RuntimeError(f"what holds DevTools port {port} doesn't run on Wayland alone: {platforms}")
                found.setdefault(f"ozone platforms {port}", []).append(platforms)
    # On Domicile, each app's host must run with the flags the run gives it.
    for app, want in DESKTOP["hostFlags"].items():
        if app not in WORKLOADS[WORKLOAD]:
            continue
        mine = [line for line in lines if any(want["resources"] in arg for arg in line)]
        if not any(all(last_copy(line, flag) == flag for flag in want["flags"]) for line in mine):
            raise RuntimeError(f"no Electron host for {app} runs with {want['flags']}: {[kept(line) for line in mine]}")
    return found


# The managed policy desktops.nix gives both browsers (benchmark.json).
POLICY_DIR = "/etc/chromium/policies/managed"


def policy_watched():
    """Whether the browser's main process (stock Chromium's; Domicile's
    engine, at rest too) watches POLICY_DIR, by DevTools port: Chromium's
    policy loader keeps an inotify watch on the directory it reads, so a
    browser that reads another directory, or none, runs without the
    policy. Read before the window, from /proc only."""
    browser = "browser" in WORKLOADS[WORKLOAD] or DESKTOP["engineBuild"] is not None
    ports = [DESKTOP["browserDevtoolsPort"]] if browser else []
    inode = machine.succeed(f"printf '%x' \"$(stat -L -c %i {POLICY_DIR})\"").strip()
    found = {}
    for port in ports:
        holders = port_holders(port)
        found[f"DevTools {port}"] = bool(holders) and all(
            machine.execute(f"grep -qs '^inotify .* ino:{inode} ' /proc/{pid}/fdinfo/*")[0] == 0 for pid in holders
        )
    print(f"watching {POLICY_DIR}: {found}")
    return found


# How long a process must have run when the window starts to be one that
# lasts (`process_changes`): every app and desktop part started before the
# second settle, where a shell's `sleep` in a bar's clock, a short helper
# or a pooled worker hasn't.
LONG_LIVED_SECONDS = 90


def processes_now():
    """Every process but kernel threads and the harness's own (its cgroup),
    by pid: its start (seconds after boot), user, program and command
    line (`bench-processes`), and the uptime it was read at."""
    harness = machine.succeed("cut -d: -f3 /proc/self/cgroup").strip()
    tick = int(machine.succeed("getconf CLK_TCK"))
    uptime = float(machine.succeed("cut -d' ' -f1 /proc/uptime"))
    found = {}
    for line in machine.succeed("bench-processes").splitlines():
        pid, start, uid, cgroup, comm, args = line.split("\t", 5)
        if cgroup != harness:
            found[int(pid)] = (int(start) / tick, uid, comm, args)
    return found, uptime


def unit_restarts():
    """Every loaded service's automatic restarts so far (NRestarts), the
    system's and alice's own, by `system <unit>` or `user <unit>`."""
    units = "systemctl {0} list-units --type=service --all --plain --no-legend | awk '{{ print $1 }}' | xargs -r -d '\\n' systemctl {0} show -p Id -p NRestarts"
    # The whole pipeline as alice, on her manager.
    user = "runuser -u alice -- env XDG_RUNTIME_DIR=/run/user/1000 DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus sh -c "
    found = {}
    for manager, command in (("system", units.format("")), ("user", user + shlex.quote(units.format("--user")))):
        shown = machine.succeed(command)
        for block in shown.strip().split("\n\n"):
            fields = dict(line.split("=", 1) for line in block.splitlines() if "=" in line)
            if "Id" in fields:
                found[f"{manager} {fields['Id']}"] = int(fields.get("NRestarts") or 0)
    return found


def process_label(entry):
    """A process by its user, program and Chromium type, never its
    arguments (a page's or a link's)."""
    _, uid, comm, args = entry
    kind = re.search(r"--type=([^ ]+)", args)
    return f"{'alice' if uid == '1000' else 'uid ' + uid} {comm}{f'[{kind[1]}]' if kind else ''}"


def process_changes(before, after, units_before, units_after):
    """What lasting processes did over the window, alike on every desktop:
    each that ended (one that ran LONG_LIVED_SECONDS or more at its start,
    not the harness's, no longer there or under its pid another process);
    each of alice's of those, not a Chromium child process (no `--type=`,
    as a browser starts its helpers again when it needs them), whose
    command line runs again under a new pid; and each service systemd
    restarted on its own. The summary refuses a run with a service restart
    and tables the rest (a process heuristic, unproven on a night). Chromium's own children that hold the pages are
    held to their pids by `survivors`, and their documents by `pages_now`."""
    (old, at), (new, _) = before, after
    lasting = {pid: entry for pid, entry in old.items() if at - entry[0] >= LONG_LIVED_SECONDS}
    ended = {pid: entry for pid, entry in lasting.items() if pid not in new or new[pid][0] != entry[0]}
    started = [entry for pid, entry in new.items() if pid not in old or old[pid][0] != entry[0]]
    restarted = [
        process_label(entry)
        for entry in ended.values()
        if entry[1] == "1000" and "--type=" not in entry[3] and any(later[3] == entry[3] for later in started)
    ]
    units = [unit for unit, count in units_after.items() if count > units_before.get(unit, 0)]
    return {
        "ended": sorted(process_label(entry) for entry in ended.values()),
        "restarted": sorted(restarted),
        "services": sorted(units),
    }


def survivors():
    """The processes that must live through the window, by role: each
    DevTools port's browser (Chromium's, Slack's, VSCodium's main process;
    Domicile's engine), every GPU process, the apps' Node side, the
    desktop's drawers, its other parts (sway's bar and background,
    Hyprland's waybar, sway's and Hyprland's mako, Plasma's shell) and
    its compositor. A crash in the window would
    otherwise leave less work measured."""
    roles: dict[str, list[str]] = {}
    for port in sorted(devtools_ports()):
        roles[f"DevTools {port}"] = port_holders(port)
    patterns = [
        ("GPU processes", "--type=gpu-process"),
        # The apps' Node side: Electron's Node services elsewhere (VSCodium's
        # extension host, shared process, pty host), Domicile's Electron
        # hosts and the utility processes they fork on the engine's Node.
        (
            "apps' Node processes",
            "--utility-sub-type=node.mojom.NodeService|app-runtimes/electron/src/main\\.ts|utility-process-child"
            "|domicile open --electron",
        ),
        # The browsers' network and storage services: a crash restarts them.
        ("network services", "--utility-sub-type=network.mojom.NetworkService"),
        ("storage services", "--utility-sub-type=storage.mojom.StorageService"),
        *((drawer, drawer) for drawer in DESKTOP["drawers"]),
        *((part, part) for part in DESKTOP["parts"]),
        *([("compositor", DESKTOP["compositor"])] if DESKTOP["compositor"] is not None else []),
    ]
    for role, pattern in patterns:
        roles[role] = sorted(machine.execute(f"pgrep -u alice -f -- {shlex.quote(pattern)}")[1].split())
    # The desktop's own: none of them missing, or before and after would
    # match with nothing running.
    for role in [*DESKTOP["drawers"], *DESKTOP["parts"], *(["compositor"] if DESKTOP["compositor"] is not None else [])]:
        if not roles[role]:
            raise RuntimeError(f"no process matches {role}: the desktop isn't all running")
    return roles


def pages_now():
    """Each app's page, and on Domicile the shell's, by its DevTools target
    and the time its document began: a page that reloaded, or whose
    renderer crashed and came back, has a new one."""
    found = {app: app_page(app) for app in WORKLOADS[WORKLOAD]}
    if "browser" in WORKLOADS[WORKLOAD]:
        # The hidden pages too: one discarded or crashed is less work.
        for target in browser_pages():
            found[f"browser {re.split(r'[?#]', target['url'])[0][:60]}"] = target
    if DESKTOP["engineBuild"] is not None:
        shells = sorted(
            pages(DESKTOP["browserDevtoolsPort"], lambda url: url.startswith("domicile://shell/")),
            key=lambda target: target["id"],
        )
        if not shells:
            raise RuntimeError("Domicile's shell has no DevTools target")
        found["shell"] = shells[0]
    def document(target):
        # A frozen page may not answer: that is its state, not a hang.
        status, output = machine.execute(
            f"timeout 10 bench-eval {shlex.quote(target['webSocketDebuggerUrl'])}"
            f" {shlex.quote('[performance.timeOrigin, document.wasDiscarded === true]')}"
        )
        return [target["id"], *(json.loads(output) if status == 0 else ["unreadable"])]

    return {name: None if target is None else document(target) for name, target in found.items()}


def drawing(when):
    """That every app's shown page draws: enough animation frame callbacks
    in a second, on every desktop alike. Each count is kept in `raw`, by
    `when`: a page held to a lower rate (a throttle) shows there."""
    counted = RAW.setdefault("framesInASecond", {})
    assert isinstance(counted, dict)
    counts = counted.setdefault(when, {})
    for app in WORKLOADS[WORKLOAD]:
        target = app_page(app)
        frames = 0 if target is None else evaluate(target, FRAMES_IN_A_SECOND)
        counts[app] = frames
        if frames < DRAWING_FRAMES:
            raise RuntimeError(f"{app}'s page ran {frames} animation frames in a second: it isn't drawing")
    if DESKTOP["engineBuild"] is not None and not WORKLOADS[WORKLOAD]:
        # At rest, Domicile's shell page: the other desktops' compositors
        # have no page to ask.
        [shell, *_] = sorted(
            pages(DESKTOP["browserDevtoolsPort"], lambda url: url.startswith("domicile://shell/")),
            key=lambda target: target["id"],
        )
        frames = evaluate(shell, FRAMES_IN_A_SECOND)
        counts["shell"] = frames
        if frames < DRAWING_FRAMES:
            raise RuntimeError(f"the shell's page ran {frames} animation frames in a second: it isn't drawing")


def still_running(before, documents, processes, units):
    """That the window ended with what it started with: the same processes
    in each role, the same documents (none reloaded), every app's page still
    loaded and on screen, and no page but the workload's. Records what
    lasting processes and services did over it (`process_changes`)."""
    after = survivors()
    if after != before:
        raise RuntimeError(f"processes changed over the window: before {before}, after {after}")
    PROCESS_CHANGES.update(process_changes(processes, processes_now(), units, unit_restarts()))
    print(f"lasting processes over the window: {PROCESS_CHANGES}")
    RAW_TARGETS_AFTER[:] = check_targets("after")
    if RAW_TARGETS_AFTER:
        print(f"pages after the window beyond the workload's: {RAW_TARGETS_AFTER}")
    now = pages_now()
    frozen = RAW.setdefault("hiddenUnreadable", [])
    assert isinstance(frozen, list)
    for name, document in list(now.items()):
        earlier = documents.get(name)
        # A hidden browser page that no longer answers, under the same
        # DevTools target, was frozen: a state the browser chose, kept in
        # `HIDDEN` and compared there, not a failed run.
        if (
            name.startswith("browser ")
            and document is not None
            and earlier is not None
            and document[1:] == ["unreadable"]
            and document[0] == earlier[0]
        ):
            frozen.append(name)
            now[name] = earlier
    if now != documents:
        raise RuntimeError(f"a page reloaded or lost its renderer over the window: before {documents}, after {now}")
    for app in WORKLOADS[WORKLOAD]:
        target = app_page(app)
        if target is None:
            raise RuntimeError(f"{app} lost its page over the window")
        if evaluate(target, "[document.visibilityState, document.readyState]") != ["visible", "complete"]:
            raise RuntimeError(f"{app}'s page isn't loaded and on screen after the window")
    print(f"after the window, still running: {after}")


# Where VSCodium keeps its logs, the extension host's among them: 1.143
# keeps them under XDG_STATE_HOME whatever --user-data-dir says, an older
# one in its data directory.
EDITOR_LOGS = "/home/alice/.local/state/VSCodium /home/alice/.local/share/bench/codium/logs /home/alice/.config/VSCodium/logs"


def what_shows():
    """Each page's visibility and running animations, in the log, and that
    the browser shows the same page on every desktop: the first of
    `pages`. A page that animates where another desktop shows a still one
    is work the other desktop never does (Wikipedia's pulsing dot, shown
    on the other desktops but not on Domicile's, 2026-12-09)."""
    ports = {DESKTOP[port] for port in ("browserDevtoolsPort", "slackDevtoolsPort", "editorDevtoolsPort")}
    # Every target, by type and origin only (a Slack path holds its
    # sign-in link): what each renderer in the process table runs.
    for port in sorted(ports):
        for target in json.loads(cdp_targets(port)):
            url = target.get("url", "")
            origin = url.split("/")[:3] if "://" in url else [url]
            print(masked(f"target {port} {target.get('type')}: {'/'.join(origin)}")[:100])
    check_targets("before")
    for port in sorted(ports):
        for target in pages(port, lambda url: url.startswith(("http", "vscode-file:"))):
            status, state = machine.execute(f"timeout 10 bench-eval {shlex.quote(target['webSocketDebuggerUrl'])} {shlex.quote(SHOWING)}")
            page = re.sub(r"magic-login/\S*", "magic-login/…", re.split(r"[?#]", target["url"])[0])
            print(masked_lines(f"page {page}: {state.strip() if status == 0 else 'unreadable'}", 300))
    # Every app on screen, none hidden behind another and throttled for it,
    # and how big each one's page is.
    for app in WORKLOADS[WORKLOAD]:
        target = app_page(app)
        if target is None:
            raise RuntimeError(f"{app} has no page to show")
        visibility, width, height, ratio = evaluate(
            target, "[document.visibilityState, innerWidth, innerHeight, devicePixelRatio]"
        )
        if visibility != "visible":
            raise RuntimeError(f"{app}'s page is {visibility}, not on screen")
        VIEWPORTS[app] = [width, height, ratio]
        ANIMATIONS[app] = evaluate(target, SHOWING)[1]
        DARK[app] = evaluate(target, "matchMedia('(prefers-color-scheme: dark)').matches")
        REDUCED_MOTION[app] = evaluate(target, "matchMedia('(prefers-reduced-motion: reduce)').matches")
        # Masked as the log is: each string by itself, as masked()'s
        # source rule would eat the rest of a JSON text's line.
        title, tabs = evaluate(target, CONTENT_SHOWN)
        title, tabs = masked(title), [masked(tab) for tab in tabs]
        if app == "slack":
            # "<channel> - <workspace's display name> - Slack": the name
            # masked, however it's spelled.
            parts = title.split(" - ")
            # "<name> - Slack" too.
            title = " - ".join([*parts[:-2], "…", parts[-1]]) if len(parts) >= 2 else title
        shown = json.dumps([title, tabs], ensure_ascii=False)
        CONTENT[app] = json.loads(re.sub(re.escape(WORKSPACE), "…", shown, flags=re.I))
        port = DESKTOP[f"{app}DevtoolsPort"]
        version = json.loads(machine.succeed(f"curl -sf http://127.0.0.1:{port}/json/version"))
        BROWSERS[app] = version.get("Browser", "unknown")
    # What each draws with is read after the window (`on_the_card`).
    print(f"viewports: {VIEWPORTS}")
    if "editor" in WORKLOADS[WORKLOAD]:
        activated = machine.succeed(
            f"grep -arhoE '_doActivateExtension [^ ,]+' {EDITOR_LOGS} 2>/dev/null | cut -d' ' -f2 | sort -u || true"
        )
        EXTENSIONS.extend(activated.split())
        # Started isn't activated: one whose activation threw did less work.
        failed = machine.succeed(
            f"grep -arhoE 'Activating extension [^ ]+ failed' {EDITOR_LOGS} 2>/dev/null | cut -d' ' -f3 | sort -u || true"
        )
        EXTENSION_FAILURES.extend(failed.split())
        print(f"editor extensions activated: {EXTENSIONS}; failed: {EXTENSION_FAILURES}")
        if not EXTENSIONS:
            raise RuntimeError("the editor's extension host activated no extension")
    if DESKTOP["compositor"] is not None:
        # Each output's mode and refresh: a frame rate is read against it.
        OUTPUTS.extend(line for line, _ in current_modes())
        print(f"outputs: {OUTPUTS}")
    if "browser" not in WORKLOADS[WORKLOAD]:
        return
    shown = [t["url"] for t in browser_pages() if evaluate(t, "document.visibilityState") == "visible"]
    if len(shown) != 1 or not shown[0].startswith(DESKTOP["pages"][0]):
        raise RuntimeError(f"the browser shows {shown}, not {DESKTOP['pages'][0]}")


def gpu_busy():
    """Where the usage file's totals stand: `gpu_busy_average()` takes the
    average from here."""
    return gpu_usage()


def gpu_busy_average(start, pid):
    (before, mine_before), (after, mine_after) = start, gpu_usage()
    if before["epoch"] != after["epoch"]:
        raise RuntimeError("crux's GPU readings started over during the window (gpu-usage restarted, or its night view closed and reopened as the cameras ran)")
    if mine_after is None:
        # Why: the service lists a unit once it has a process with a
        # context on the card, so QEMU missing from it most likely means
        # virgl drew on something else. The GL libraries QEMU loaded say
        # what.
        with open(f"/proc/{pid}/maps") as file:
            libraries = sorted(
                {
                    line.rsplit("/", 1)[-1].strip()
                    for line in file
                    if any(name in line for name in ("nvidia", "EGL", "GLX", "gbm", "mesa", "swrast", "dri"))
                }
            )
        raise RuntimeError(
            f"QEMU (pid {pid}) never had a context on the card; its GL libraries: {libraries};"
            # Not the whole file: its `others` follow crux's cameras' work.
            f" {after['samples']} samples, its own entry {mine_after}"
        )
    samples = after["samples"] - before["samples"]
    if samples <= 0:
        raise RuntimeError(f"crux's gpu-usage service took no sample in the window (samples {after['samples']})")
    busy = mine_after["smPercentSum"] - (mine_before["smPercentSum"] if mine_before else 0)
    # pmon prints "-" for a process's sm when the driver has no sample of it,
    # which the service adds as 0: a card that never gives QEMU's would read
    # idle for every desktop alike. An idle desktop may have none in its
    # window, so the summary checks the whole night has some.
    if "smSamples" not in mine_after:
        raise RuntimeError("crux's gpu-usage service doesn't count its sm samples: deploy a newer one")
    sm_samples = mine_after["smSamples"] - (mine_before.get("smSamples", 0) if mine_before else 0)
    RAW["gpuBusy"] = {"smPercentSum": busy, "samples": samples, "smSamples": sm_samples}
    return round(busy / samples, 1)


def sample():
    reading = json.loads(machine.succeed("bench-sample"))
    if DESKTOP["gpu"]:
        reading["host"] = host_sample(qemu_pid())
    return reading


def thread_ticks():
    ticks = {}
    for line in machine.succeed("bench-threads").splitlines():
        path, label, count = line.split("\t")
        ticks[path] = (label, int(count))
    return ticks


def busiest(before, after, seconds):
    """The threads that spent the most CPU between two readings, by label,
    as a percentage of one core. A thread that started in between counts
    from zero; one that ended doesn't count."""
    tick = int(machine.succeed("getconf CLK_TCK"))
    spent = {}
    for path, (label, count) in after.items():
        spent[label] = spent.get(label, 0) + count - before.get(path, (label, 0))[1]
    ranked = sorted(spent.items(), key=lambda item: -item[1])[:25]
    return [
        {"name": label, "cpuPercent": round(100 * count / tick / seconds, 2)}
        for label, count in ranked
        if count > 0
    ]


# The bytes eth0 has received and sent, summed: the apps' network traffic.
NETWORK_BYTES = "awk '$1 == \"eth0:\" { print $2 + $10 }' /proc/net/dev"


def focused():
    """The apps whose page has the keyboard, by name."""
    return [
        app
        for app in WORKLOADS[WORKLOAD]
        if (target := app_page(app)) is not None and evaluate(target, "document.hasFocus()")
    ]


def focus_log():
    """Prints what Domicile logged of focus while the apps started, and
    which apps' pages have the keyboard, then, if it logged at debug
    (`FOCUS_LOGGED`), sets its logs back to their levels at start, before
    the window."""
    print(f"focused before the window: {focused()}")
    for shell in [t for t in json.loads(cdp_targets(9222)) if t.get("url", "").startswith("domicile://shell")]:
        state = evaluate(shell, "[document.hasFocus(), document.activeElement?.localName ?? null]")
        print(f"the shell's page: hasFocus, activeElement = {state}")
    print("\n".join(masked_lines(machine.execute(
        "grep -aE 'SetFocused|took focus|active|keyboard|focus' /tmp/desktop.log"
        " | grep -v 'chrome client' | tail -80")[1], 240)))
    if FOCUS_LOGGED:
        machine.succeed(session_command(["domicile", "set-log-level", "--reset"]))


def measure():
    drawing("before")
    FOCUS["before"] = focused()
    alive = survivors()
    documents = pages_now()
    processes, units = processes_now(), unit_restarts()
    print(f"before the window, running: {alive}; documents: {documents}")
    machine.succeed("rm -f /tmp/work-stop /tmp/work-stop-ready-*")
    targets = {app: app_page(app) for app in WORKLOADS[WORKLOAD]}
    # The thread walk takes seconds, longer with more threads, so it goes
    # outside the window, and the network and GPU readings sit right beside
    # the window's first and last samples: every desktop's window is as long.
    harness = "/sys/fs/cgroup" + machine.succeed("cut -d: -f3 /proc/self/cgroup").strip()
    # Timed from the middle of the first walk to the middle of the second,
    # as each walk's reads fall about midway.
    # Read before the thread walk and the readers start, so nvidia-smi's
    # time is outside their spans.
    heat = thermal() if DESKTOP["gpu"] else None
    walked = time.monotonic()
    before = thread_ticks()
    start = time.monotonic()
    walked = (walked + start) / 2
    # Each app's page's work over the window, read by a DevTools session
    # held across it, the same on every desktop, scaled to the window's
    # length by the seconds each read over.
    readers = {}
    for app, target in targets.items():
        assert target is not None
        readers[app] = machine.succeed(
            f"bench-eval {shlex.quote(target['webSocketDebuggerUrl'])} --work /tmp/work-stop"
            f" >/tmp/work-{app}.json 2>/tmp/work-{app}.err & echo $!"
        ).strip()
    # Each reader connected and enabled before the window, so their start
    # isn't in it.
    for reader in readers.values():
        machine.wait_until_succeeds(f"test -e /tmp/work-stop-ready-{reader}", timeout=dt.timedelta(seconds=60))
    gpu_start = gpu_busy() if DESKTOP["gpu"] else None
    load_start = host_load() if DESKTOP["gpu"] else None
    # The window's start on the wall clock, for each page's freezes.
    window_start = guest_now()
    network = int(machine.succeed(NETWORK_BYTES))
    uptime = float(machine.succeed("cut -d' ' -f1 /proc/uptime"))
    harness_usec = int(machine.succeed(f"awk '$1 == \"usage_usec\" {{ print $2 }}' {harness}/cpu.stat"))
    readings = [crux_sample()] if DESKTOP["gpu"] else []
    samples = [sample()]
    for _ in range(WINDOW_SECONDS // INTERVAL_SECONDS):
        machine.sleep(dt.timedelta(seconds=INTERVAL_SECONDS))
        if DESKTOP["gpu"]:
            readings.append(crux_sample())
        samples.append(sample())
    received = int(machine.succeed(NETWORK_BYTES)) - network
    elapsed = float(machine.succeed("cut -d' ' -f1 /proc/uptime")) - uptime
    harness_used = int(machine.succeed(f"awk '$1 == \"usage_usec\" {{ print $2 }}' {harness}/cpu.stat")) - harness_usec
    HARNESS["cpuPercent"] = round(harness_used / 1e6 / elapsed * 100, 2)
    # While the page-work readers still run, as they did in the window.
    HARNESS["pssMib"] = round(
        int(
            machine.succeed(
                f"for pid in $(cat {harness}/cgroup.procs); do"
                " awk '/^Pss:/ { print $2 }' /proc/$pid/smaps_rollup 2>/dev/null || true; done"
                " | awk '{ sum += $1 } END { print sum + 0 }'"
            )
        )
        / 1024,
        1,
    )
    # What was in it as the window ended: the summary takes all of its CPU
    # out of the desktop's, so this says what that was.
    HARNESS_PROCESSES.extend(
        sorted(set(machine.succeed(f"for pid in $(cat {harness}/cgroup.procs); do cat /proc/$pid/comm 2>/dev/null || true; done").splitlines()) - {""})
    )
    machine.succeed("touch /tmp/work-stop")
    WINDOW["guestSeconds"] = round(elapsed, 1)
    # Per WINDOW_SECONDS of the guest's time: the samples' own reads make
    # each desktop's window a little longer than that, by its processes.
    MEASURED["networkMib"] = round(received / 2**20 * WINDOW_SECONDS / elapsed, 1)
    RAW["network"] = {"bytes": received, "seconds": elapsed}
    if load_start is not None:
        OTHER_LOAD.update(host_load_since(load_start))
        OTHER_LOAD["cruxIntervals"] = crux_intervals(readings)
    if gpu_start is not None:
        MEASURED["gpuBusyPercent"] = gpu_busy_average(gpu_start, qemu_pid())
    if heat is not None:
        OTHER_LOAD["thermal"] = {"start": heat, "end": thermal()}
    walking = time.monotonic()
    after = thread_ticks()
    seconds = (walking + time.monotonic()) / 2 - walked
    threads = busiest(before, after, seconds)
    for app, reader in readers.items():
        machine.wait_until_succeeds(f"! kill -0 {reader} 2>/dev/null", timeout=dt.timedelta(seconds=60))
        work = machine.succeed(f"cat /tmp/work-{app}.json")
        if not work.strip():
            raise RuntimeError(f"{app}'s page's work wasn't read: {machine.succeed(f'cat /tmp/work-{app}.err')}")
        read = json.loads(work)
        seconds = read.pop("seconds")
        PAGE_WORK[app] = {name: round(value * WINDOW_SECONDS / seconds, 3) for name, value in read.items()}
        # Unscaled, with the seconds the reader read over.
        unscaled = RAW.setdefault("pageWork", {})
        assert isinstance(unscaled, dict)
        unscaled[app] = {"seconds": seconds, **read}
    FOCUS["after"] = focused()
    print(f"focus: {FOCUS}")
    if "browser" in WORKLOADS[WORKLOAD]:
        for target in browser_pages():
            # A frozen page may not answer: that is its state too.
            status, state = machine.execute(
                f"timeout 10 bench-eval {shlex.quote(target['webSocketDebuggerUrl'])} {shlex.quote(page_state(round(window_start * 1000)))}"
            )
            HIDDEN[re.split(r"[?#]", target["url"])[0][:60]] = json.loads(state) if status == 0 else "unreadable"
    still_running(alive, documents, processes, units)
    drawing("after")
    return samples, threads


# Overview cycles traced, each opening and closing it with a pause between.
OVERVIEW_CYCLES = 4

# Also traced: what made styles recalculate, element by element, so a
# restyle on open can be pinned to the rule or attribute behind it. It slows
# style a little, so compare overview traces only with each other.
STYLE_INVALIDATIONS = "disabled-by-default-devtools.timeline.invalidationTracking"


def overview_trace():
    """Records the engine with `domicile trace` while the overview opens and
    closes over six local pages on workspaces 1-3, the first open included.
    Writes `overview.pftrace`, a screenshot of the overview and each
    action's seconds from the first to the run's output."""
    machine.succeed("mkdir -p /tmp/pages")
    for page in range(6):
        lines = "".join(f"<p>Line {line} of page {page}, text to raster.</p>" for line in range(120))
        local = os.path.join(os.path.dirname(RESULT), f"page-{page}.html")
        with open(local, "w") as file:
            file.write(f"<title>page {page}</title><body style='background:hsl({page * 60},60%,70%)'>{lines}")
        machine.copy_from_host(local, f"/tmp/pages/{page}.html")
    machine.succeed("chmod -R a+rX /tmp/pages")

    def shell(*words):
        return machine.succeed(session_command(["domicile", "send-shell", *words]))

    for workspace in (1, 2, 3):
        shell("workspace", str(workspace))
        for page in (2 * workspace - 2, 2 * workspace - 1):
            machine.succeed(session_command(["domicile", "open", f"file:///tmp/pages/{page}.html"]))
            machine.sleep(dt.timedelta(seconds=3))
    shell("workspace", "1")
    machine.sleep(dt.timedelta(seconds=30))
    print(machine.succeed(session_command(["domicile", "list-windows"])))
    print(shell("get-workspaces"))
    # It waits 31 s for the engine's processes to attach, then records.
    recording = OVERVIEW_CYCLES * 6 + 10
    machine.succeed(
        f"{session_command(['domicile', 'trace', '--seconds', str(recording), '--category', STYLE_INVALIDATIONS, '/tmp/overview.pftrace'])}"
        " >/tmp/trace.log 2>&1 & echo $! >/tmp/trace.pid"
    )
    machine.wait_until_succeeds("grep -q Recording /tmp/trace.log", timeout=dt.timedelta(seconds=90))
    # The shell's JS over the first two opens and closes, which the trace
    # can't attribute to code: `shell.cpuprofile`, for DevTools.
    shells = [
        target
        for target in json.loads(cdp_targets(9222))
        if target.get("url", "").startswith("domicile://shell")
    ]
    print(f"shell DevTools targets: {len(shells)}")
    if shells:
        address = shlex.quote(shells[0]["webSocketDebuggerUrl"])
        machine.succeed(
            f"bench-eval {address} --profile 14 >/tmp/shell.cpuprofile 2>/tmp/profile.log"
            " & echo $! >/tmp/profile.pid"
        )
    machine.sleep(dt.timedelta(seconds=3))
    actions = []
    started = time.monotonic()
    for _ in range(OVERVIEW_CYCLES):
        for action in ("show", "hide"):
            actions.append({"action": action, "seconds": round(time.monotonic() - started, 3)})
            shell("overview", action)
            machine.sleep(dt.timedelta(seconds=3))
    machine.wait_until_succeeds("! kill -0 $(cat /tmp/trace.pid)", timeout=dt.timedelta(seconds=recording + 60))
    print(machine.succeed("cat /tmp/trace.log; ls -la /tmp/overview.pftrace"))
    machine.copy_from_machine("/tmp/overview.pftrace")
    if shells:
        machine.wait_until_succeeds("! kill -0 $(cat /tmp/profile.pid)", timeout=dt.timedelta(seconds=60))
        print(machine.succeed("cat /tmp/profile.log; ls -la /tmp/shell.cpuprofile"))
        machine.copy_from_machine("/tmp/shell.cpuprofile")
    # Proof of what it drew: the overview open, after the trace.
    shell("overview", "show")
    machine.sleep(dt.timedelta(seconds=3))
    screenshot(f"{DESKTOP['name']}-{WORKLOAD}-{RUN}-open")
    shell("overview", "hide")
    with open(RESULT.replace(".run.json", ".overview.json"), "w") as file:
        json.dump({"actions": actions}, file, indent=2)


if DESKTOP["gpu"] and DESKTOP["engineBuild"] == "checked":
    # DCHECKs and no PGO: what a GPU run publishes would understate Domicile.
    raise RuntimeError("the engine is the checked build, not the official one: wait for engine-release")

def pool_settled():
    """Waits, before the boot and outside every measured stretch, until
    ZFS has finished freeing what the last boot left on crux's /build
    pool: its store image and disk, which ZFS frees in the background. A
    boot after the same desktop's last one (its turn's next workload)
    would otherwise get that desktop's own frees in its launches, larger
    with a larger closure. A deleted file's blocks don't show in the
    pool's `freeing` (which counts destroyed datasets and snapshots), so
    the gate is the pool's free space holding within 64 MiB over 10
    seconds, with `freeing` at 0 besides. Not in 5 minutes: something
    keeps writing, and the run fails. The wait is in no run's record of
    other work (the workflow checks the holds around each turn instead);
    how long it took and how much the free space last moved go in the
    run's result (`poolSettled`)."""
    pool = build_pool()

    def read():
        free, freeing = pool_props(pool, "free", "freeing")
        return int(free), int(freeing)

    started = time.monotonic()
    free, _ = read()
    while True:
        time.sleep(10)
        now, freeing = read()
        if freeing == 0 and abs(now - free) <= 64 << 20:
            return {"seconds": round(time.monotonic() - started, 1), "changedBytes": now - free}
        if time.monotonic() - started > 5 * 60:
            raise RuntimeError("crux's /build pool didn't settle in 5 minutes before the boot")
        free = now


POOL_SETTLED = pool_settled() if DESKTOP["gpu"] else None
# A GPU run reads the night view before the boot (host_load) and again
# before its result: with every reading in between, the whole run, boot
# included, is in the night's epoch.
# With the rest of crux's load from here to the result (`otherLoad.run`):
# work that fell only in the boot or a settle, outside every timed stretch,
# still counts.
RUN_LOAD = host_load(settings=True) if DESKTOP["gpu"] else None
RUN_HEAT = thermal() if DESKTOP["gpu"] else None
machine.start()
try:
    the_desktop_is_up()
    quiet()
    up_ticks()
    machine.sleep(dt.timedelta(seconds=SETTLE_SECONDS))
    if WORKLOAD == "overview":
        overview_trace()
    else:
        if FOCUS_LOGGED:
            # Domicile's windows and input logged while the apps start, so
            # a page that never gets the keyboard says why; set back before
            # the window (see `focus_log`). Only when asked for
            # (`FOCUS_LOG`): it lowers every engine process's log floor to
            # INFO, extra work inside Domicile's timed launches that the
            # others don't do.
            machine.succeed(session_command(["domicile", "set-log-level", "debug", "windows", "input"]))
        for index, app in enumerate(WORKLOADS[WORKLOAD]):
            span = timed_step(f"launch {app}", STARTS[app])
            neighbors(f"launch {app}", WORKLOADS[WORKLOAD][:index], span)
            if app == "slack":
                # Fetched right before it's used: the links expire within
                # minutes.
                fresh_slack_link()
                sign_in_slack()
            else:
                watch(app)
        if WORKLOADS[WORKLOAD] and DESKTOP["arrange"] is not None:
            # Side by side, as the tiling desktops lay them out.
            arrange()
        if WORKLOADS[WORKLOAD]:
            machine.sleep(dt.timedelta(seconds=SETTLE_SECONDS))
        if "slack" in WORKLOADS[WORKLOAD]:
            # Any Slack opened on its own in the settle: before the
            # smoothness test and what shows are read, so both see the page
            # the window measures.
            RAW["slackDialogsBeforeWindow"] = close_slack_dialogs(the_slack_client())
        if DESKTOP["engineBuild"] is not None and WORKLOADS[WORKLOAD]:
            # Before the smoothness test too, which times keys.
            focus_log()
        if WORKLOAD == "chat-and-web":
            # Before the window, so its work isn't measured.
            timed_step("smoothness and keys", smoothness)
        if DESKTOP["gpu"]:
            drawn_on_card()
            # Proof the desktop draws on the card and not in software: the
            # guest's GL renderer, and the engines' GPU processes' flags.
            print(machine.execute("eglinfo -B -p surfaceless 2>&1 | grep -i renderer")[1])
            print(machine.execute("ps -u alice -o args= | grep -- --type=gpu-process | grep -o -- '--use-[^ ]*\\|--disable-gpu[^ ]*\\|--ozone-platform=[^ ]*' | sort | uniq -c")[1])
        what_shows()
        if DESKTOP["engineBuild"] is not None:
            # Domicile's engine, at rest too: the Chromium it runs on.
            version = json.loads(
                machine.succeed(f"curl -sf http://127.0.0.1:{DESKTOP['browserDevtoolsPort']}/json/version")
            )
            BROWSERS["engine"] = version.get("Browser", "unknown")
        if DESKTOP["split"] is not None:
            # Proof of the layout: each group and the windows in it.
            print(masked(machine.succeed(session_command(["domicile", "send-shell", "get-tree"]))))
        if "slack" in WORKLOADS[WORKLOAD]:
            # One opened since: the smoothness test or what shows saw it.
            try:
                late = slack_dialogs(the_slack_client())
            except Exception:
                # Slack gone or reloading: with its picture too.
                screenshot(f"{DESKTOP['name']}-{WORKLOAD}-{RUN}-late")
                raise
            if late:
                # With its picture.
                screenshot(f"{DESKTOP['name']}-{WORKLOAD}-{RUN}-late")
                raise RuntimeError(f"Slack opened a dialog after the settle: {late}")
        # Before the window: a run whose apps lost a flag stops here.
        command_lines_now = command_lines()
        policies = policy_watched()
        # Let the reads above finish before measuring. No screenshot
        # before the window: GNOME Shell and Domicile keep what a shot
        # leaves in the compositor, which the window would hold.
        machine.sleep(dt.timedelta(seconds=QUIET_BEFORE_WINDOW_SECONDS))
        samples, threads = measure()
        # Read before the end screenshot and the top, but failed after
        # them, so the run keeps its picture of the dialog.
        opened: list[str] = []
        lost: Exception | None = None
        if "slack" in WORKLOADS[WORKLOAD]:
            try:
                opened = slack_dialogs(the_slack_client())
            except Exception as error:
                # Slack gone or reloading: raised after the pictures too.
                lost = error
        # The biggest programs as the window ended, before the end
        # screenshot's own work.
        top = json.loads(machine.succeed("bench-top"))
        screenshot(f"{DESKTOP['name']}-{WORKLOAD}-{RUN}-end")
        if lost is not None:
            raise lost
        if opened:
            # One that opened during the window was measured with it.
            raise RuntimeError(f"Slack opened a dialog during the window: {opened}")
        if DESKTOP["gpu"]:
            on_the_card()
        if WORKLOAD == "rest":
            # Everything the VM has: the desktop and the same apps on each.
            # After the window: the scan fills the kernel's caches.
            MEASURED["storeMib"] = int(machine.succeed("du -sm /nix/store").split()[0])
            # What fills it: the 60 biggest store paths, each by itself (du
            # counts a file hard-linked into two paths in the first only).
            # Names and sizes only, no file in them: what each desktop
            # installs is public anyway.
            store_top = [
                {"mib": int(mib), "path": path}
                for mib, path in (
                    line.split("\t", 1)
                    for line in machine.succeed(
                        "du -sm /nix/store/*-* | sort -rn | sed -n 1,60p"
                    ).splitlines()
                    if "\t" in line
                )
            ]
        RAW["launchNeighbors"] = LAUNCH_NEIGHBORS
        RAW["launcherExits"] = launcher_exits()
        result = {
            "cores": int(machine.succeed("nproc").strip()),
            # What ran it and when: runs of different desktops are compared
            # only on the same CPU, and a run's time shows where in a long
            # night it fell.
            "binaries": machine.succeed(BINARIES).split(),
            # What Domicile's Electron host said an app reached for and it
            # doesn't have, or failed at: work the app may have skipped.
            "hostWarnings": list(dict.fromkeys(masked_lines(machine.succeed(HOST_WARNINGS), 300))),
            "cpu": machine.succeed("grep -m1 '^model name' /proc/cpuinfo | cut -d: -f2-").strip(),
            "engineBuild": DESKTOP["engineBuild"],
            "extensions": EXTENSIONS,
            "extensionFailures": EXTENSION_FAILURES,
            # The guest's kernel: from 6.19 its virtio-gpu paces flips to
            # each output's refresh (see desktops.nix).
            "kernelRelease": machine.succeed("uname -r").strip(),
            # The guest's clock source: each clock read's cost depends on it.
            "clocksource": machine.succeed(
                "cat /sys/devices/system/clocksource/clocksource0/current_clocksource"
            ).strip(),
            # Clock reads that left the vDSO for a system call, in one
            # `date`: 0 when the guest's clock source reads without one.
            "clockSyscalls": int(
                machine.succeed(
                    "strace -f -qq -e trace=clock_gettime,clock_gettime64,gettimeofday -o /tmp/clock-calls date >/dev/null"
                    " && { grep -cE '^([0-9]+ +)?(clock_gettime|gettimeofday)' /tmp/clock-calls || true; }"
                ).strip()
            ),
            # Whether the guest's clock reads skip the system call: the
            # sources it could use, and the kernel's word on the TSC and
            # kvm-clock (a stable TSC lets the vDSO read kvm-clock).
            "clockDetail": {
                "available": machine.succeed(
                    "cat /sys/devices/system/clocksource/clocksource0/available_clocksource"
                ).split(),
                "kernel": machine.succeed("dmesg | grep -iE 'tsc|kvm-clock|clocksource' | cut -c1-200 | head -30 || true")
                .strip()
                .splitlines(),
            },
            # The editor's processes, by program and Chromium type or Node
            # script: its extension host and any helper an extension started.
            "editorProcesses": machine.succeed(EDITOR_PROCESSES).splitlines()
            if "editor" in WORKLOADS[WORKLOAD]
            else [],
            "focus": FOCUS,
            "focusLog": FOCUS_LOGGED,
            # Which attempt of the workflow's run: results from two attempts
            # aren't one night's comparison.
            **({"attempt": int(os.environ["GITHUB_RUN_ATTEMPT"])} if "GITHUB_RUN_ATTEMPT" in os.environ else {}),
            **({"workflowRun": int(os.environ["GITHUB_RUN_ID"])} if "GITHUB_RUN_ID" in os.environ else {}),
            # The commit the run's code came from.
            **({"commit": os.environ["GITHUB_SHA"]} if "GITHUB_SHA" in os.environ else {}),
            # The branch or tag the workflow ran from: only main's nights count.
            **({"ref": os.environ["GITHUB_REF"]} if "GITHUB_REF" in os.environ else {}),
            # The workflow's run number, one more each dispatch: a gap in the
            # published nights' numbers shows a run that isn't among them.
            **({"runNumber": int(os.environ["GITHUB_RUN_NUMBER"])} if "GITHUB_RUN_NUMBER" in os.environ else {}),
            "finishedAt": machine.succeed("date -u +%Y-%m-%dT%H:%M:%SZ").strip(),
            "outputs": OUTPUTS,
            "renderers": RENDERERS,
            "gpuFeatures": FEATURES,
            **({"drawnOnCard": ON_CARD, "gpuContexts": CONTEXTS} if DESKTOP["gpu"] else {}),
            "reread": REREAD,
            "variantReloads": VARIANT_RELOADS,
            "upTicks": UP_TICKS,
            "stepTicks": STEP_TICKS,
            "stepHarness": STEP_HARNESS,
            "poolSettled": POOL_SETTLED,
            "otherLoad": {
                "window": OTHER_LOAD,
                "steps": OTHER_LOAD_STEPS,
                "run": {**host_load_since(RUN_LOAD, host_load(settings=True)), "thermal": {"start": RUN_HEAT, "end": thermal()}},
            }
            if DESKTOP["gpu"]
            else None,
            "raw": RAW,
            **({"storeTop": store_top} if WORKLOAD == "rest" else {}),
            "window": WINDOW,
            "harness": HARNESS,
            "harnessProcesses": HARNESS_PROCESSES,
            "browsers": BROWSERS,
            "animations": ANIMATIONS,
            "dark": DARK,
            "reducedMotion": REDUCED_MOTION,
            "content": CONTENT,
            "pageWork": PAGE_WORK,
            "browserPages": HIDDEN,
            "processChanges": PROCESS_CHANGES,
            "targetsAfter": RAW_TARGETS_AFTER,
            # Whether each browser watched the managed policy's directory.
            "policyWatched": policies,
            # Domicile's word that a page stalled or a part restarted.
            "stalls": list(dict.fromkeys(masked_lines(machine.succeed(STALLS), 300))),
            # The run's own timings, which the environment can change.
            "settings": {
                "settleSeconds": SETTLE_SECONDS,
                "windowSeconds": WINDOW_SECONDS,
                "intervalSeconds": INTERVAL_SECONDS,
            },
            "viewports": VIEWPORTS,
            "windows": WINDOWS,
            "desktop": DESKTOP["name"],
            "measures": MEASURED,
            **({"hostTicksPerSecond": os.sysconf("SC_CLK_TCK")} if DESKTOP["gpu"] else {}),
            "processes": "\n".join(masked_lines(machine.succeed(PROCESSES), 200)),
            # Every app's flags as it ran, which `processes` cuts short.
            "commandLines": command_lines_now,
            "run": RUN,
            "samples": samples,
            "threads": threads,
            "top": top,
            "workload": WORKLOAD,
        }
        # A disk that filled on the host reaches the guest as write errors
        # rather than pausing it: a run whose guest saw one isn't a run. Read
        # from the kernel's ring buffer and the guest's journal both: a busy
        # kernel log can roll an early error out of the first, and the
        # second may fail to keep lines written as its disk fails.
        disk_errors = machine.succeed(
            "{ dmesg; journalctl -k -b --no-pager -o cat; } 2>/dev/null | grep -iE 'I/O error, dev vd|Buffer I/O error on dev vd|EXT4-fs error|BTRFS error|erofs.*error' | head -5 || true"
        ).strip()
        if disk_errors:
            raise RuntimeError(f"the guest's disks logged errors during the run: {disk_errors}")
        with open(RESULT, "w") as file:
            json.dump(result, file, indent=2)
        # The run in the job's log too, readable without the artifact; not
        # on crux, whose numbers nobody sees before the night is signed and
        # released whole.
        if not DESKTOP["gpu"]:
            print(f"result: {json.dumps({**result, 'processes': None})}")
except Exception:
    # The failure first: a failing step below would hide it.
    traceback.print_exc()
    print(masked(f"DevTools pages: {cdp_urls()}"))
    # Why a Slack page stalled: what it logged, errors and warnings only, with
    # the workspace's name masked (GitHub masks secrets in the log too).
    for port in (9222, 9223, 9224):
        for target in json.loads(cdp_targets(port)):
            url = target.get("url", "")
            if url.startswith("vscode-file:") and "webSocketDebuggerUrl" in target:
                # Why the editor's workbench didn't draw: how far it got.
                status, shown = machine.execute(
                    f"bench-eval '{target['webSocketDebuggerUrl']}' "
                    + shlex.quote(
                        "[document.readyState, document.querySelector('.monaco-workbench')?.className"
                        " ?? null, document.body?.innerText.slice(0, 300) ?? null]"
                    )
                )
                print(f"== editor page {url.split('/')[-1]}: {shown if status == 0 else 'unreadable'}")
                print("\n".join(masked_lines(machine.execute(f"bench-console '{target['webSocketDebuggerUrl']}'")[1], 300)))
            if "slack.com" in url and "webSocketDebuggerUrl" in target:
                page = re.split(r"[?#]", target["url"])[0]
                logged = machine.execute(f"bench-console '{target['webSocketDebuggerUrl']}'")[1]
                print(masked(re.sub(r"magic-login/\S*", "magic-login/…", f"== console of {page}")))
                print("\n".join(masked_lines(re.sub(r"magic-login/\S*", "magic-login/…", logged), 300)))
    for command in [
        "dmesg | grep -iE 'virgl|drm|gpu' | tail -10",
        "ls -la /tmp/*.log",
        # Each launch command that ended, and its exit status.
        "for f in /tmp/*.log.exit; do [ -e \"$f\" ] && echo \"$f: $(cat \"$f\")\"; done; true",
        # Whether Slack got as far as writing its profile: its own one on
        # the other desktops, the default one on Domicile.
        "ls -la /home/alice/.local/share/bench/slack /home/alice/.config/Slack",
        # A link left here is one Slack's first instance never read.
        "ls -la /home/alice/.config/Slack/DomicileSingletonInbox",
        # Only lines shaped like log lines (Chromium's "[pid:…]", a
        # bracketed tag, an error's name or its stack's "at …", Domicile's
        # Electron host's "electron-host: …"), each cut short once masked
        # (masked_lines: cut first, a name could escape its mask): an uncaught
        # error's preview of the source line that threw (Node's, Bun's)
        # would put an app's own bundled code in the public log. A log with
        # no such line goes on to the next: the driver runs commands under
        # `set -euo pipefail`, where grep's miss ended the listing after its
        # first log (2026-12-12). Printable bytes only, so a stray byte
        # can't break the driver's decoding of the output.
        "for log in /tmp/*.log; do echo \"== $log\"; { grep -aE '^\\[|^[A-Za-z]*Error:|^ +at |^(<[0-7]>)?electron-host: ' \"$log\" || true; } | tr -c '[:print:]\\t\\n' ' ' | tail -30 | sed 's,slack://[^ ]*,slack://masked,g; s,magic-login/[^ ]*,magic-login/…,g'; done",
        PROCESSES,
    ]:
        print(f"$ {command}")
        print("\n".join(masked_lines(machine.execute(f"{command} 2>&1")[1], 200)))
    screenshot(f"{DESKTOP['name']}-{WORKLOAD}-{RUN}-failed")
    raise
finally:
    # Not shutdown(): some desktops take half an hour to power off, and
    # nothing on the disk is kept.
    machine.crash()

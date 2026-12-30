#!/usr/bin/env bash
# Checks what a script on `debug_pipe` gets: the desk's browser windows over
# Chrome DevTools Protocol, as Playwright drives them, and nothing past them.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-debug-pipe.sh /build/chromium/src
#
# The shell (guard-debug-pipe.js) opens a private window. The guard then opens
# two pipes on the engine's command socket, as `domicile debug-pipe` does:
#
# - One without the shell's page. It opens a window, is attached to it before
#   the answer, runs a script in it and closes it. Closing the browser, naming
#   the private window or the shell, and a session it wasn't given are refused.
#   A window its page opens, which keeps its opener, is attached to and runs
#   (patch 0373). It pastes in a page what it copied there. Meanwhile the
#   socket answers another command.
# - One with it. It reads the shell's page, and may not navigate it. This is
#   the control for the first: the shell's page can be attached to. Nor may
#   it picture or type into it, since the private window is shown.
#
# Neither may ever hear of the private window. Headless, with no compositor or
# client.
set -u

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=platform/core/engine/scripts/lib-annotate.sh
. "$SCRIPTS/lib-annotate.sh"
# shellcheck source=platform/core/engine/scripts/lib-profile.sh
. "$SCRIPTS/lib-profile.sh"
# shellcheck source=platform/core/engine/scripts/lib-broker.sh
. "$SCRIPTS/lib-broker.sh"

CHROMIUM="${1:-}"
if [ -z "$CHROMIUM" ]; then
  annotate "guard-debug-pipe: no path to chromium/src was given"
  exit 1
fi

OUT="${OUT:-out/Domicile}"
# Not any other guard's paths: CI runs the guards in one job.
BROKER="${BROKER:-/tmp/domicile-debug-pipe-broker}"
COMMAND="${COMMAND:-/tmp/domicile-debug-pipe-command}"
PROFILE="${PROFILE:-/tmp/domicile-debug-pipe-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-debug-pipe-engine.log}"
FOR_SECONDS="${FOR_SECONDS:-60}"
# A real viewport: with none, headless gives the shell 0x0. The private window
# is then out of view, so the shell's picture is not refused, and with nothing
# to draw it is never answered.
WIDTH="${WIDTH:-1280}"
HEIGHT="${HEIGHT:-768}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
  rm -f "$COMMAND"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-debug-pipe: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-debug-pipe: no python3, and the pipes are driven by one"
  exit 77
}

fresh_broker
rm -rf "$PROFILE"; mkdir -p "$PROFILE"
rm -f "$ENGINE_LOG" "$COMMAND"

"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-debug-pipe.js" \
  --domicile-command-socket="$COMMAND" \
  --window-size="$WIDTH,$HEIGHT" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

# No early exit when it never comes: the verdict below says why, with the
# engine's log.
for _ in $(seq 1 $((FOR_SECONDS * 4))); do
  grep -qF "GUARD debug-pipe private window open" "$ENGINE_LOG" 2>/dev/null && [ -S "$COMMAND" ] && break
  sleep 0.25
done

SAID="$(python3 - "$COMMAND" <<'PY' 2>&1
import json, socket, sys

PRIVATE = "GUARDprivate"


def fail(why):
    print("FAIL " + why)
    sys.exit(0)


def check(holds, why):
    if not holds:
        fail(why)


class Pipe:
    """One `debug_pipe`, and every message DevTools sent on it."""

    def __init__(self, **asked):
        self.connection = socket.socket(socket.AF_UNIX)
        self.connection.settimeout(20)
        self.connection.connect(sys.argv[1])
        self.lines = self.connection.makefile("rw")
        self.heard = []
        self.last = 0
        self.write({"type": "debug_pipe", "version": 1, "agent": "agent-7", **asked})
        reply = self.lines.readline()
        check(json.loads(reply) == {"type": "debug_pipe"}, "debug_pipe answered " + reply)
        self.send("Target.setAutoAttach", autoAttach=True,
                  waitForDebuggerOnStart=True, flatten=True)

    def write(self, message):
        self.lines.write(json.dumps(message) + "\n")
        self.lines.flush()

    def send(self, method, session=None, **params):
        """The method's answer, once it comes."""
        self.last += 1
        message = {"id": self.last, "method": method, "params": params}
        if session is not None:
            message["sessionId"] = session
        self.write(message)
        return self.wait(lambda said: said.get("id") == message["id"], method)

    def wait(self, wanted, method):
        """The first message from now on that is `wanted`."""
        while True:
            try:
                line = self.lines.readline()
            except TimeoutError:
                fail("%s was not answered; before it came: %s" % (method, ", ".join(
                    said.get("method") or "%s: %s" % (said.get("id"), "error" if "error" in said else "result")
                    for said in self.heard[-12:])))
            check(line != "", method + " closed the pipe")
            check(PRIVATE not in line, "a script heard of the private window: " + line)
            said = json.loads(line)
            self.heard.append(said)
            if wanted(said):
                return said

    def attached(self):
        return [said["params"] for said in self.heard
                if said.get("method") == "Target.attachedToTarget"]

    def refused(self, method, session=None, **params):
        answer = self.send(method, session, **params)
        check("error" in answer, "%s was not refused: %s" % (method, answer))


def devtools(window):
    """What another connection's `devtools` answers meanwhile."""
    connection = socket.socket(socket.AF_UNIX)
    connection.settimeout(20)
    connection.connect(sys.argv[1])
    connection.sendall((json.dumps({"type": "devtools", "version": 1, "window": window,
                                    "method": "DOM.focus"}) + "\n").encode())
    return json.loads(connection.makefile().readline())


def laid_out(pipe, page, tag, read):
    """What `read` answers in `page`, once its `tag` is laid out and drawn, so
    a click lands on it."""
    return pipe.send("Runtime.evaluate", page, returnByValue=True, awaitPromise=True, expression="""
        new Promise((done) => {
          const look = () =>
            document.elementFromPoint(100, 100)?.tagName === "%s"
              ? requestAnimationFrame(() => requestAnimationFrame(() => done(%s)))
              : setTimeout(look, 50);
          look();
        })""" % (tag, read))


try:
    pipe = Pipe()
    check(pipe.attached() == [], "a script got pages before it opened any: %s" % pipe.attached())
    opened = pipe.send("Target.createTarget", url="data:text/html,<title>GUARD page</title>"
                       "<a href='about:blank' target='_blank' rel='opener'"
                       " style='position:fixed;inset:0'>open</a>")
    check("result" in opened, "no window opened: %s" % opened)
    target = opened["result"]["targetId"]
    sessions = [said["sessionId"] for said in pipe.attached()
                if said["targetInfo"]["targetId"] == target]
    check(len(sessions) == 1, "the window opened was not attached before the answer")
    page = sessions[0]
    pipe.send("Runtime.runIfWaitingForDebugger", page)
    said = laid_out(pipe, page, "A", "document.title")
    check(said.get("result", {}).get("result", {}).get("value") == "GUARD page",
          "a script did not read its page: %s" % said)

    click = {"x": 100, "y": 100, "button": "left", "clickCount": 1}
    pipe.send("Input.dispatchMouseEvent", page, type="mousePressed", **click)
    # Not answered until the window it opens is let run.
    pipe.write({"id": 0, "sessionId": page, "method": "Input.dispatchMouseEvent",
                "params": {"type": "mouseReleased", **click}})
    popup = pipe.wait(lambda said: said.get("params", {}).get("targetInfo", {}).get("openerId") == target,
                      "opening a window")["params"]["sessionId"]
    pipe.send("Runtime.runIfWaitingForDebugger", popup)
    said = pipe.send("Runtime.evaluate", popup, returnByValue=True, expression="opener !== null")
    check(said.get("result", {}).get("result", {}).get("value") is True,
          "a window the page opened lost its opener: %s" % said)

    opened_field = pipe.send("Target.createTarget",
                             url="data:text/html,<input style='position:fixed;inset:0;"
                             "width:100%;height:100%'>")
    check("result" in opened_field, "no window opened for the field: %s" % opened_field)
    field = [said["sessionId"] for said in pipe.attached()
             if said["targetInfo"]["targetId"] == opened_field["result"]["targetId"]][0]
    pipe.send("Runtime.runIfWaitingForDebugger", field)

    def edit(command):
        for kind, commands in (("rawKeyDown", [command]), ("keyUp", [])):
            pipe.send("Input.dispatchKeyEvent", field, type=kind, modifiers=2, commands=commands)

    def holds():
        said = pipe.send("Runtime.evaluate", field, returnByValue=True,
                         expression="document.querySelector('input').value")
        return said.get("result", {}).get("result", {}).get("value")

    laid_out(pipe, field, "INPUT", "document.querySelector('input').focus()")
    pipe.send("Input.insertText", field, text="GUARD copy")
    edit("selectAll")
    edit("copy")
    pipe.send("Input.insertText", field, text="typed over")
    check(holds() == "typed over", "a script's text never reached its page's field: %s" % holds())
    edit("selectAll")
    edit("paste")
    check(holds() == "GUARD copy", "A SCRIPT DID NOT PASTE WHAT IT COPIED: the field holds %r. "
          "DebuggedDesk names its agent without NoteAgentDrove, which makes the agent's clipboard"
          % holds())

    pipe.refused("Browser.close")
    pipe.refused("Target.getTargets")
    pipe.refused("Target.setDiscoverTargets", discover=True)
    pipe.refused("Storage.clearCookies")
    pipe.refused("Storage.getCookies")
    pipe.refused("Network.getCookies", page, urls=["https://example.com/"])
    front = pipe.send("Page.bringToFront", page)
    check(front.get("result") == {"window": opened["result"]["window"]},
          "bringing a page to the front did not name its window: %s" % front)
    history = pipe.send("Page.getNavigationHistory", page)["result"]["entries"]
    check("result" in pipe.send("Page.navigateToHistoryEntry", page, entryId=history[-1]["id"]),
          "a page's own history was refused: %s" % history)
    pipe.refused("Page.navigateToHistoryEntry", page, entryId=-1)
    pipe.refused("Page.navigate", page, url="domicile://shell/")
    pipe.refused("Page.captureScreenshot", page, fromSurface=False)
    pipe.refused("Runtime.evaluate", "no-such-session", expression="1")
    check(devtools("no-such-window").get("type") == "refused",
          "the command socket answered nobody else while a script was on it")

    whole = Pipe(shell=True)
    shells = [said["sessionId"] for said in whole.attached()
              if said["targetInfo"]["url"].startswith("domicile://")]
    check(len(shells) == 1, "the control failed: the shell's page was not attached when asked for: %s"
          % whole.attached())
    whole.send("Runtime.runIfWaitingForDebugger", shells[0])
    said = whole.send("Runtime.evaluate", shells[0], returnByValue=True,
                      expression="document.querySelector('button').textContent")
    check(said.get("result", {}).get("result", {}).get("value") == "GUARD shell button",
          "a script did not read the shell's page: %s" % said)
    whole.refused("Page.navigate", shells[0], url="https://example.com/")
    whole.refused("Page.reload", shells[0])
    whole.refused("Page.captureScreenshot", shells[0])
    whole.refused("Input.insertText", shells[0], text="x")
    shell = [said["targetInfo"]["targetId"] for said in whole.attached()
             if said["sessionId"] == shells[0]][0]
    pipe.refused("Target.closeTarget", targetId=shell)

    closed = pipe.send("Target.closeTarget", targetId=target)
    check("result" in closed, "the window did not close: %s" % closed)
    print("PASS")
except OSError as failure:
    fail("the command socket did not answer: %s" % failure)
PY
)"
echo "$SAID"

if [ "$SAID" != "PASS" ]; then
  FAILURE="${SAID#FAIL }"
  annotate_from "guard-debug-pipe: $FAILURE" "$ENGINE_LOG"
  echo "guard-debug-pipe: $FAILURE" >&2
  echo "the engine said:" >&2
  tail -40 "$ENGINE_LOG" >&2
  exit 1
fi
echo "PASS: a script on debug_pipe drives the desk's windows and pastes what it copied, gets the shell only when asked, and never hears of a private window"

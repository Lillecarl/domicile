# Prints each window the shell's page draws: its motion, whether hidden, the
# end of its page's address, and whether its page is the focused element;
# then the shell's long frames since `shell-windows --watch`, with the
# scripts that ran in them.
import asyncio
import json
import sys
import urllib.request

from websockets.asyncio.client import connect

# Keeps each long animation frame (main thread busy 150 ms or more) in the
# page, to read after a miss: what the shell was busy with, and when.
WATCH = """(() => {
  const long = (globalThis.__longFrames = []);
  new PerformanceObserver((list) => {
    for (const f of list.getEntries()) {
      if (f.duration < 150) continue;
      const end = f.startTime + f.duration;
      long.push({
        at: new Date(performance.timeOrigin + f.startTime)
          .toISOString().slice(11, 23),
        ms: Math.round(f.duration),
        blocking: Math.round(f.blockingDuration),
        styleAndLayout: Math.round(end - (f.styleAndLayoutStart || end)),
        scripts: f.scripts
          .filter((s) => s.duration >= 20)
          .map((s) => [Math.round(s.duration), s.invoker,
            `${s.sourceFunctionName}@${s.sourceURL.slice(-24)}`
              + `:${s.sourceCharPosition}`,
            Math.round(s.forcedStyleAndLayoutDuration)]),
      });
      if (long.length > 100) long.shift();
    }
  }).observe({ type: "long-animation-frame", buffered: true });
  return "watching";
})()"""

STATE = """(async () => JSON.stringify({
  // Whether the page draws: a frame within two seconds.
  frames: await Promise.race([
    new Promise((done) => requestAnimationFrame(() => done(true))),
    new Promise((done) => setTimeout(() => done(false), 2000)),
  ]),
  active: document.activeElement?.localName ?? null,
  focus: document.hasFocus(),
  windows: [...document.querySelectorAll("[data-motion]")]
    .filter((e) => e.querySelector("webview") !== null)
    .map((e) => {
      const view = e.querySelector("webview");
      return [e.dataset.motion, e.hidden, (view.src ?? "").slice(-8),
        document.activeElement === view];
    }),
  long: globalThis.__longFrames ?? "not watched",
}, null, 1))()"""


async def main():
    targets = json.load(urllib.request.urlopen("http://127.0.0.1:9222/json"))
    shell = next(t for t in targets if t["url"].startswith("domicile://shell"))
    async with connect(shell["webSocketDebuggerUrl"], max_size=None) as page:
        await page.send(json.dumps({
            "id": 1,
            "method": "Runtime.evaluate",
            "params": {
                "expression": WATCH if sys.argv[1:] == ["--watch"] else STATE,
                "awaitPromise": True,
                "returnByValue": True,
            },
        }))
        while True:
            answer = json.loads(await page.recv())
            if answer.get("id") == 1:
                break
    result = answer["result"]
    if "exceptionDetails" in result:
        sys.exit(f"the shell's page threw: {result['exceptionDetails']}")
    print(result["result"].get("value"))


asyncio.run(main())

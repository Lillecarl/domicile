# Prints each window the shell's page draws: its motion, whether hidden, the
# end of its page's address, and whether its page is the focused element.
import asyncio
import json
import urllib.request

from websockets.asyncio.client import connect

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
}))()"""


async def main():
    targets = json.load(urllib.request.urlopen("http://127.0.0.1:9222/json"))
    shell = next(t for t in targets if t["url"].startswith("domicile://shell"))
    async with connect(shell["webSocketDebuggerUrl"], max_size=None) as page:
        await page.send(json.dumps({
            "id": 1,
            "method": "Runtime.evaluate",
            "params": {
                "expression": STATE,
                "awaitPromise": True,
                "returnByValue": True,
            },
        }))
        while True:
            answer = json.loads(await page.recv())
            if answer.get("id") == 1:
                break
    print(answer["result"]["result"].get("value"))


asyncio.run(main())

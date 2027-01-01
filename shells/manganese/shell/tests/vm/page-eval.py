# Prints, as JSON, what the JavaScript in the second argument gives in the page
# whose address starts with the first. Asks over the engine's DevTools port,
# which answers while the desktop is locked.
import asyncio
import json
import sys
import urllib.request

from websockets.asyncio.client import connect


async def main(address, expression):
    targets = json.load(urllib.request.urlopen("http://127.0.0.1:9222/json"))
    [page] = [t for t in targets if t["url"].startswith(address)]
    async with connect(page["webSocketDebuggerUrl"], max_size=None) as socket:
        await socket.send(json.dumps({
            "id": 1,
            "method": "Runtime.evaluate",
            "params": {"expression": expression, "returnByValue": True},
        }))
        while True:
            answer = json.loads(await socket.recv())
            if answer.get("id") == 1:
                break
    print(json.dumps(answer["result"]["result"]["value"]))


asyncio.run(main(*sys.argv[1:]))

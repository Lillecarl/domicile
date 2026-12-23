import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import type { MessagePortMain } from "./message-port-main.ts";
import { MessageChannelMain } from "./message-port-main.ts";
import type { UtilityProcess } from "./utility-process.ts";
import { createUtilityProcess } from "./utility-process.ts";

/** What `app`'s `child-process-gone` would say, in order. */
const gone: unknown[] = [];
const directory = await realpath(
  await mkdtemp(join(tmpdir(), "electron-host-utility-")),
);
// Run by Node, as the host is: Node's IPC carries what the ports send.
const utilityProcess = createUtilityProcess("/app/resources", (details) =>
  gone.push(details),
);
after(() => rm(directory, { force: true, recursive: true }));

/** Writes a utility process's module, as an app ships one. */
const worker = async (name: string, source: string) => {
  const path = join(directory, name);
  await writeFile(path, source);
  return path;
};

/** Resolves with the first `event` `child` emits, with its arguments. */
const next = <T extends unknown[]>(child: UtilityProcess, event: string) =>
  new Promise<T>((resolve) => {
    child.once(event, (...args: unknown[]) => resolve(args as T));
  });

const nextMessage = (port: MessagePortMain) =>
  new Promise<unknown>((resolve) => {
    port.once("message", (event: { data: unknown }) => resolve(event.data));
  });

describe("utilityProcess.fork", () => {
  it("runs the module as a utility process, with its arguments and parentPort", async () => {
    const child = utilityProcess.fork(
      await worker(
        "says.js",
        `process.parentPort.postMessage({
          argv: process.argv.slice(2),
          resources: process.resourcesPath,
          type: process.type,
        });`,
      ),
      ["--flag", "value"],
    );
    const [spawned, [message]] = await Promise.all([
      next(child, "spawn"),
      next<[unknown]>(child, "message"),
    ]);

    assert.deepEqual(spawned, []);
    assert.ok((child.pid ?? 0) > 0);
    assert.deepEqual(message, {
      argv: ["--flag", "value"],
      resources: "/app/resources",
      type: "utility",
    });
    child.kill();
  });

  it("gives a module Node's module hooks, as the app's main has them", async () => {
    const child = utilityProcess.fork(
      await worker(
        "hooks.mjs",
        `import { registerHooks } from "node:module";
        process.parentPort.postMessage(typeof registerHooks);`,
      ),
    );
    const [message] = await next<[unknown]>(child, "message");

    assert.equal(message, "function");
    child.kill();
  });

  it("answers electron with Electron's utility net, imported or required, and original-fs with fs", async () => {
    const child = utilityProcess.fork(
      await worker(
        "imports.mjs",
        `import electron, { net } from "electron";
        import { net as utilityNet } from "electron/utility";
        import { createRequire } from "node:module";
        const require = createRequire(import.meta.url);
        process.parentPort.postMessage([
          typeof net.fetch,
          electron.net === net,
          utilityNet === net,
          require("electron").net === net,
          require("original-fs") === require("node:fs"),
        ]);`,
      ),
    );
    const [message] = await next<[unknown]>(child, "message");

    assert.deepEqual(message, ["function", true, true, true, true]);
    child.kill();
  });

  it("hands a port to the module with a message, and carries what goes over it as it is", async () => {
    const child = utilityProcess.fork(
      await worker(
        "echo.js",
        `process.parentPort.once("message", (event) => {
          const [port] = event.ports;
          port.on("message", (message) => {
            port.postMessage({ echo: message.data, init: event.data });
          });
          port.start();
        });`,
      ),
    );
    const { port1, port2 } = new MessageChannelMain();
    child.postMessage({ type: "init" }, [port2]);
    port1.start();
    const reply = nextMessage(port1);

    port1.postMessage(new Uint8Array([1, 2]));

    assert.deepEqual(await reply, {
      echo: new Uint8Array([1, 2]),
      init: { type: "init" },
    });
    child.kill();
  });

  it("closes the module's ports and says how it exited when it goes", async () => {
    const child = utilityProcess.fork(
      await worker(
        "exits.js",
        `process.parentPort.once("message", () => process.exit(7));`,
      ),
    );
    const { port1, port2 } = new MessageChannelMain();
    const closed = new Promise<void>((resolve) => {
      port1.once("close", () => resolve());
    });
    const exited = next<[number]>(child, "exit");

    child.postMessage("bye", [port2]);

    assert.deepEqual(await exited, [7]);
    await closed;
  });

  it("closes a port given after the module went", async () => {
    const child = utilityProcess.fork(
      await worker("gone.js", `process.exit(0);`),
    );
    await next<[number]>(child, "exit");
    const { port1, port2 } = new MessageChannelMain();
    const closed = new Promise<void>((resolve) => {
      port1.once("close", () => resolve());
    });

    child.postMessage("too late", [port2]);

    await closed;
  });

  it("tells the app of a module that went with an error or was killed, not one that finished", async () => {
    gone.length = 0;
    const failed = utilityProcess.fork(
      await worker("fails.js", `process.exit(7);`),
      [],
      { serviceName: "Indexer" },
    );
    await next(failed, "exit");
    const finished = utilityProcess.fork(
      await worker("ends.js", `process.exit(0);`),
    );
    await next(finished, "exit");
    const killed = utilityProcess.fork(
      await worker("lingers.js", `setInterval(() => undefined, 1000);`),
    );
    await next(killed, "spawn");
    killed.kill();
    await next(killed, "exit");

    assert.deepEqual(gone, [
      {
        exitCode: 7,
        name: "Indexer",
        reason: "abnormal-exit",
        serviceName: "Indexer",
        type: "Utility",
      },
      {
        exitCode: 143,
        name: "Node Utility Process",
        reason: "killed",
        serviceName: "Node Utility Process",
        type: "Utility",
      },
    ]);
  });

  it("pipes the module's output when asked", async () => {
    const child = utilityProcess.fork(
      await worker("prints.js", `console.log("from the worker");`),
      [],
      { stdio: "pipe" },
    );
    const out = await new Promise<string>((resolve) => {
      child.stdout?.once("data", (chunk: Buffer) => resolve(chunk.toString()));
    });
    child.kill();

    assert.equal(out, "from the worker\n");
  });

  it("passes the environment it is given, and only that", async () => {
    const child = utilityProcess.fork(
      await worker(
        "env.js",
        `process.parentPort.postMessage([process.env.GIVEN, process.env.HOME]);`,
      ),
      [],
      { env: { GIVEN: "yes" } },
    );
    const [message] = await next<[unknown]>(child, "message");

    assert.deepEqual(message, ["yes", undefined]);
    child.kill();
  });

  it("says a killed module exited, with no pid after", async () => {
    const child = utilityProcess.fork(
      await worker("waits.js", `setInterval(() => undefined, 1000);`),
    );
    await next(child, "spawn");
    const exited = next<[number]>(child, "exit");

    assert.equal(child.kill(), true);
    // A shell's code for SIGTERM: never 0, so a killed child never reads as
    // one that finished.
    assert.deepEqual(await exited, [143]);
    assert.equal(child.pid, undefined);
  });
});

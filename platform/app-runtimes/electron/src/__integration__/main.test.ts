import {
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import { fileURLToPath } from "node:url";

import {
  nodeExecutable,
  sandboxedNodeArgs,
} from "@domicile-desktop/sandbox/sandboxed-env";

import { writeAsar } from "../asar-fixture.ts";
import { startFakeDesktopBus } from "../desktop-bus.fixture.ts";
import { ELECTRON_VERSION } from "../electron/version.ts";
import type { FakeEngine } from "../engine.fixture.ts";
import { answerAsDefault, startFakeEngine } from "../engine.fixture.ts";

const MAIN = join(import.meta.dir, "../main.ts");

/** The repository, the root of the graph the host runs sandboxed from. */
const ROOT = join(import.meta.dir, "../../../../..");

/** Each process of the host, as `distro/stage.sh` compiles them. */
const ENTRIES = [
  "main.ts",
  "ask-message-box.ts",
  "choose-file.ts",
  "safe-storage-password.ts",
  "utility-process-child.ts",
].map((file) => `platform/app-runtimes/electron/src/${file}`);

/** Node's arguments that run the host sandboxed, as a Domicile install does. */
let sandboxed: readonly string[] = [];

// Compiling the host's graph takes a few seconds, more on a busy runner.
beforeAll(async () => {
  sandboxed = await sandboxedNodeArgs(ROOT, ENTRIES);
}, 60_000);

// Each test starts the host sandboxed: about 0.6 s of CPU, most of it SES
// evaluating the host's graph. On CI's 4-core runner, beside turbo's other
// tasks, that took 1.5-4.6 s, so bun test's 5 s default failed hosts that had done
// nothing wrong.
setDefaultTimeout(30_000);

const MAIN_JS = `
const { app, nativeTheme, session } = require("electron");
// Electron has made it before the app's main runs.
const userDataMade = require("node:fs").existsSync(app.getPath("userData"));
// Claude reads it as its main starts.
const chrome = process.versions.chrome;
app.whenReady().then(() => {
  // Its own code holds whole authority: the sandbox refuses it neither.
  Buffer.poolSize = 16384;
  require("./tracing");
  const userAgent = app.userAgentFallback;
  const sessionUserAgent = session.defaultSession.getUserAgent();
  app.userAgentFallback = "Custom/1";
  console.log(JSON.stringify({
    userAgent,
    sessionUserAgent,
    setUserAgent: session.defaultSession.getUserAgent(),
    appPath: app.getAppPath(),
    argv: process.argv.slice(1),
    isMain: require.main === module && process.mainModule === module,
    chrome,
    dark: nativeTheme.shouldUseDarkColors,
    electron: process.versions.electron,
    name: app.getName(),
    resourcesPath: process.resourcesPath,
    type: process.type,
    userData: app.getPath("userData"),
    poolSize: Buffer.poolSize,
    userDataMade,
  }));
  app.quit();
});
`;

const NOTIFY_JS = `
const { app, Notification } = require("electron");
app.whenReady().then(() => {
  const notification = new Notification({ title: "Done", body: "All set", silent: true });
  notification.on("show", () => app.quit());
  notification.on("failed", (_event, why) => { console.error(why); app.exit(2); });
  notification.show();
});
`;

const WINDOW_JS = `
const { app, BrowserWindow } = require("electron");
app.whenReady().then(async () => {
  const window = new BrowserWindow();
  await window.loadFile("index.html");
  // As execa gives a command's output: a view of a buffer that can grow.
  const grows = new ArrayBuffer(2, { maxByteLength: 4 });
  const error = new RangeError("too far");
  error.stack = "here";
  window.webContents.send("output", {
    at: new Date(5),
    error,
    map: new Map([["a", new Set([1n])]]),
    stdout: new Uint8Array(grows),
    view: new DataView(grows),
  });
  console.log(JSON.stringify({ title: window.getTitle() }));
  app.quit();
});
`;

// Slack's way: a hidden window at the file, and will-download says where.
const DOWNLOAD_JS = `
const { app, BrowserWindow, session } = require("electron");
app.whenReady().then(() => {
  session.defaultSession.on("will-download", (_event, item, webContents) => {
    item.savePath = "/home/me/a.csv";
    item.on("done", (_event, state) => {
      console.log(JSON.stringify({ path: item.getSavePath(), state, window: webContents.id }));
      app.quit();
    });
  });
  new BrowserWindow({ show: false }).loadURL("https://files.test/a.csv").catch(() => undefined);
});
`;

// What Node does by default otherwise than Bun: caps a command's output, and
// hands a WebSocket's binary messages over as Blobs.
const NODE_JS = `
const { app, clipboard, net } = require("electron");
app.whenReady().then(() => {
  const image = clipboard.readBuffer("image/png").length;
  const socket = new net.WebSocket(process.argv[1]);
  socket.onmessage = ({ data }) => {
    console.log(JSON.stringify({ bytes: Buffer.isBuffer(data) ? [...data] : String(data), image }));
    app.quit();
  };
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
`;

// An app's own requests go wherever the app sends them: not to a host the
// sandbox's policy names. `.invalid` never resolves (RFC 6761), so each fails
// as the network fails it.
const REACH_JS = `
// The app's own fetch, which may call net.fetch, isn't what net.fetch sends with.
globalThis.fetch = (...request) => require("electron").net.fetch(...request);
const { app, net, session } = require("electron");
const url = "http://host.invalid/";
const failed = (made) => made.then(() => "answered", (error) => error.message);
app.whenReady().then(async () => {
  const requested = new Promise((resolve, reject) => {
    const request = net.request(url);
    request.on("response", resolve);
    request.on("error", reject);
    request.end();
  });
  const socket = new net.WebSocket("ws://host.invalid/");
  const closed = new Promise((resolve) => {
    socket.onclose = ({ code }) => resolve(code);
  });
  console.log(JSON.stringify({
    fetch: await failed(net.fetch(url)),
    request: await failed(requested),
    session: await failed(session.defaultSession.fetch(url)),
    socket: await closed,
  }));
  app.quit();
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
`;

// Bruno's way: hands what a page sent it to a worker, which clones it.
const CLONES_JS = `
const { app, BrowserWindow, ipcMain, MessageChannelMain, utilityProcess } = require("electron");
const { inspect } = require("node:util");
const { deserialize, serialize } = require("node:v8");
const shown = (value) => inspect(value, { breakLength: Infinity, compact: 9, depth: 9, showProxy: true });
const cloned = (value) => {
  try {
    structuredClone(value);
    return shown(deserialize(serialize(value)));
  } catch (error) {
    return String(error);
  }
};
const heard = {};
/** Notes \`value\` as it came, and as a clone of it is. */
const hear = (name, value) => {
  heard[name] = [...new Set([shown(value), cloned(value)])];
};
const next = (emitter, name) => new Promise((resolve) => emitter.once(name, (...args) => resolve(args)));
app.whenReady().then(async () => {
  const window = new BrowserWindow();
  const contents = window.webContents;
  const posted = next(ipcMain, "post");
  const spoken = next(contents.ipc, "say");
  const said = next(contents, "ipc-message");
  const asked = new Promise((resolve) => ipcMain.handle("ask", (_event, arg) => { resolve(arg); }));
  const waited = new Promise((resolve) => ipcMain.on("wait", (event, arg) => { event.returnValue = 1; resolve(arg); }));
  window.loadURL("https://page.test/").catch(() => undefined);
  hear("ipcMain.handle", await asked);
  hear("ipcMain.on for sendSync", await waited);
  hear("webContents.ipc", (await spoken)[1]);
  hear("webContents ipc-message", (await said)[2]);
  const [{ ports: [port] }, message] = await posted;
  hear("ipcMain.on for postMessage", message);
  const carried = next(port, "message");
  port.start();
  hear("a page's port", (await carried)[0].data);

  hear("executeJavaScript", await contents.executeJavaScript("1"));
  hear("executeJavaScriptInIsolatedWorld", await contents.executeJavaScriptInIsolatedWorld(1, [{ code: "1" }]));
  contents.debugger.attach();
  const told = next(contents.debugger, "message");
  hear("debugger.sendCommand", await contents.debugger.sendCommand("Runtime.evaluate"));
  hear("the debugger's message", (await told)[2]);

  const child = utilityProcess.fork(require("node:path").join(__dirname, "echo.js"));
  const { port1, port2 } = new MessageChannelMain();
  const echoed = next(child, "message");
  const piped = next(port1, "message");
  port1.start();
  child.postMessage(message.inner, [port2]);
  hear("a utility process", (await echoed)[0]);
  hear("a utility process's port", (await piped)[0].data);
  child.kill();
  console.log(JSON.stringify(heard));
  app.quit();
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
`;

const run = async (
  resources: string,
  home: string,
  args: string[],
  engine: FakeEngine | undefined,
  /** A directory of programs the host finds before the system's. */
  programs?: string,
) => {
  const {
    DBUS_SESSION_BUS_ADDRESS: _theirBus,
    DOMICILE_ELECTRON_SOCK: _theirs,
    ...inherited
  } = env;
  const child = Bun.spawn(
    [nodeExecutable(), ...sandboxed, MAIN, resources, ...args],
    {
      env: {
        ...inherited,
        ...(engine === undefined
          ? {}
          : { DOMICILE_ELECTRON_SOCK: engine.path }),
        ...(desktopBus === undefined
          ? {}
          : { DBUS_SESSION_BUS_ADDRESS: desktopBus.address }),
        HOME: home,
        ...(programs !== undefined && {
          PATH: `${programs}:${inherited.PATH}`,
        }),
        XDG_CACHE_HOME: join(home, ".cache"),
        XDG_CONFIG_HOME: join(home, ".config"),
      },
      stderr: "pipe",
      stdout: "pipe",
    },
  );
  const ran = {
    code: await child.exited,
    stderr: await new Response(child.stderr).text(),
    stdout: await new Response(child.stdout).text(),
  };
  // No use the host's policy doesn't grant: refused once the sandbox
  // refuses, so a report here is a host that would break.
  expect(ran.stderr).not.toContain("domicile-sandbox:");
  return ran;
};

let engine: FakeEngine | undefined;
let desktopBus: Awaited<ReturnType<typeof startFakeDesktopBus>> | undefined;

afterEach(async () => {
  await engine?.close();
  await desktopBus?.close();
  engine = undefined;
  desktopBus = undefined;
});

describe("electron-host", () => {
  it("runs the app's main with the stand-in, from its mirror", async () => {
    const home = await mkdtemp(join(tmpdir(), "electron-host-main-"));
    const resources = join(home, "install/resources");
    await writeAsar(join(resources, "app.asar"), {
      "main.js": { content: MAIN_JS },
      "package.json": {
        content: `{"main":"main.js","name":"notes","productName":"Notes","version":"1.2.3"}`,
      },
      "tracing.js": {
        content: `require("node:diagnostics_channel").subscribe("http.client.request.start", () => {});`,
      },
    });

    engine = await startFakeEngine();
    desktopBus = await startFakeDesktopBus({ colorScheme: 1, contrast: 0 });
    const { code, stdout } = await run(
      resources,
      home,
      ["--open", "x.txt"],
      engine,
    );
    const seen = JSON.parse(stdout);
    const electronUserAgent =
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Notes/1.2.3 Chrome/160.0.8155.0 Electron/45.2.1 Safari/537.36";

    expect(code).toBe(0);
    // Pages get Electron's user agent unless the app sets its own.
    expect(engine.heard).toContainEqual({
      type: "set_user_agent_fallback",
      user_agent: electronUserAgent,
    });
    expect(engine.heard).toContainEqual({
      type: "set_user_agent_fallback",
      user_agent: "Custom/1",
    });
    expect(seen).toMatchObject({
      argv: ["--open", "x.txt"],
      chrome: "160.0.8155.0",
      dark: true,
      electron: "45.2.1",
      isMain: true,
      name: "Notes",
      poolSize: 16_384,
      sessionUserAgent: electronUserAgent,
      setUserAgent: "Custom/1",
      type: "browser",
      userAgent: electronUserAgent,
      userData: join(home, ".config/Notes"),
      userDataMade: true,
    });
    expect(seen.appPath).toStartWith(join(home, ".cache/domicile/electron/"));
    expect(seen.appPath).toBe(join(seen.resourcesPath, "app.asar"));
  });

  it("runs an app given as its own directory, where it is, with arguments it can freeze", async () => {
    const home = await mkdtemp(join(tmpdir(), "electron-host-main-"));
    const app = join(home, "lib/webcord");
    await mkdir(app, { recursive: true });
    await writeFile(
      join(app, "package.json"),
      `{"main":"main.js","name":"webcord","version":"4.14.0"}`,
    );
    await writeFile(
      join(app, "main.js"),
      `const { app } = require("electron");
console.log(JSON.stringify({ appPath: app.getAppPath(), argv: Object.freeze(process.argv).slice(1), name: app.getName() }));
app.quit();
`,
    );

    engine = await startFakeEngine();
    desktopBus = await startFakeDesktopBus({ colorScheme: 1, contrast: 0 });
    const { code, stdout } = await run(app, home, ["-m"], engine);

    expect(JSON.parse(stdout)).toEqual({
      appPath: app,
      argv: ["-m"],
      name: "webcord",
    });
    expect(code).toBe(0);
  });

  it("quits an app told to stop, so that it saves its work", async () => {
    const home = await mkdtemp(join(tmpdir(), "electron-host-main-"));
    const resources = join(home, "install/resources");
    await writeAsar(join(resources, "app.asar"), {
      "main.js": {
        content: `const { app } = require("electron");
app.on("before-quit", () => console.log("before-quit"));
app.on("will-quit", () => console.log("will-quit"));
app.whenReady().then(() => process.kill(process.pid, "SIGTERM"));
`,
      },
      "package.json": {
        content: `{"main":"main.js","name":"notes","version":"1.0.0"}`,
      },
    });

    engine = await startFakeEngine();
    desktopBus = await startFakeDesktopBus({ colorScheme: 1, contrast: 0 });
    const { code, stderr, stdout } = await run(resources, home, [], engine);

    expect(stderr).toBe("");
    expect(stdout).toBe("before-quit\nwill-quit\n");
    expect(code).toBe(0);
  });

  it("gives up on an app known to need more than Electron, before its main runs", async () => {
    const home = await mkdtemp(join(tmpdir(), "electron-host-main-"));
    const resources = join(home, "install/resources");
    await writeAsar(join(resources, "app.asar"), {
      "main.js": { content: MAIN_JS },
      "package.json": {
        content: `{"main":"main.js","name":"openai-codex-electron","productName":"ChatGPT","version":"1.0.0"}`,
      },
    });

    const { code, stderr, stdout } = await run(resources, home, [], undefined);

    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain(
      "electron-host: gave up: ChatGPT needs OpenAI's own build of Electron, Owl, and refuses to start on any other",
    );
  });

  it("runs an app's main that imports Node's module hooks and Electron's original-fs", async () => {
    const home = await mkdtemp(join(tmpdir(), "electron-host-main-"));
    const resources = join(home, "install/resources");
    await writeAsar(join(resources, "app.asar"), {
      // An ES module extension, importing what only a hook answers, and
      // what the runtime answers itself, past the hook.
      "extension.mjs": {
        content: `import { answer } from "vscode"; import { existsSync } from "original-fs"; import { app } from "electron"; export default existsSync("/") && app !== undefined ? answer : 0;`,
      },
      // As VS Code's main starts: a resolve hook, then a require through it.
      "main.mjs": {
        content: `
import { createRequire, registerHooks } from "node:module";
import { existsSync } from "original-fs";
import dependency from "dependency";
const { app } = await import("electron");
let conditions;
registerHooks({ resolve: (specifier, context, next) => {
  if (specifier === "vscode" && context.parentURL !== undefined) {
    // As VS Code's extension host answers an extension's import.
    return { shortCircuit: true, url: "data:text/javascript,export const answer = 42;" };
  }
  conditions ??= context.conditions;
  return next(specifier, context);
} });
createRequire(import.meta.url).resolve("node:fs");
const { default: extension } = await import("./extension.mjs");
console.log(JSON.stringify({ conditions, dependency, exists: existsSync("/"), extension }));
app.quit();
`,
      },
      "node_modules/dependency/index.js": {
        content: "module.exports = { from: 'commonjs' };",
      },
      "package.json": {
        content: `{"main":"main.mjs","name":"editor","version":"1.0.0"}`,
      },
    });
    engine = await startFakeEngine();
    desktopBus = await startFakeDesktopBus({ colorScheme: 1, contrast: 0 });

    const { code, stderr, stdout } = await run(resources, home, [], engine);

    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(JSON.parse(stdout)).toEqual({
      conditions: ["require", "node", "node-addons", "module-sync"],
      dependency: { from: "commonjs" },
      exists: true,
      extension: 42,
    });
  });

  it("reads a clipboard image over 1 MiB, and a WebSocket's binary messages as Buffers", async () => {
    const home = await mkdtemp(join(tmpdir(), "electron-host-main-"));
    const resources = join(home, "install/resources");
    await writeAsar(join(resources, "app.asar"), {
      "main.js": { content: NODE_JS },
      "package.json": {
        content: `{"main":"main.js","name":"notes","version":"1.0.0"}`,
      },
    });
    const programs = join(home, "programs");
    await mkdir(programs);
    await writeFile(
      join(programs, "wl-paste"),
      "#!/bin/sh\nexec head -c 2000000 /dev/zero\n",
      { mode: 0o755 },
    );
    await using server = Bun.serve({
      fetch: (request, bun) =>
        bun.upgrade(request)
          ? undefined
          : new Response("not a websocket", { status: 400 }),
      port: 0,
      websocket: {
        message: () => undefined,
        open: (socket) => {
          socket.send(new Uint8Array([1, 2, 3]));
        },
      },
    });
    engine = await startFakeEngine();
    desktopBus = await startFakeDesktopBus({ colorScheme: 1, contrast: 0 });

    const { code, stderr, stdout } = await run(
      resources,
      home,
      [`ws://127.0.0.1:${server.port}/`],
      engine,
      programs,
    );

    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(JSON.parse(stdout)).toEqual({ bytes: [1, 2, 3], image: 2_000_000 });
  });

  it("lets the app's own requests go to any address", async () => {
    const home = await mkdtemp(join(tmpdir(), "electron-host-"));
    const resources = join(home, "install/resources");
    await writeAsar(join(resources, "app.asar"), {
      "main.js": { content: REACH_JS },
      "package.json": {
        content: `{"main":"main.js","name":"notes","version":"1.0.0"}`,
      },
    });
    engine = await startFakeEngine((request) =>
      "method" in request &&
      "call" in request &&
      request.method === "cookies_get"
        ? [{ call: request.call, result: [], type: "session_result" }]
        : answerAsDefault(request),
    );
    desktopBus = await startFakeDesktopBus({ colorScheme: 1, contrast: 0 });

    const { code, stderr, stdout } = await run(resources, home, [], engine);

    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(JSON.parse(stdout)).toEqual({
      fetch: "fetch failed",
      request: "fetch failed",
      session: "fetch failed",
      socket: 1006,
    });
  });

  it("runs a utility process as VS Code's extension host runs, over a port its main sends it", async () => {
    const home = await mkdtemp(join(tmpdir(), "electron-host-main-"));
    const resources = join(home, "install/resources");
    await writeAsar(join(resources, "app.asar"), {
      // As VS Code's extension host and shared process start.
      "host.js": {
        content: `
const { net } = require("electron");
const cls = function () {};
Object.assign(cls, { apply: Function.prototype.apply, call: Function.prototype.call });
process.parentPort.on("message", (o) => {
  const port = o.ports[0];
  port.on("message", () => {});
  port.start();
  const bytes = Buffer.from([typeof net.fetch === "function" ? 1 : 0, 2, 3]);
  // A VSBuffer's bytes.
  port.postMessage(bytes);
});
`,
      },
      // As VS Code's main starts its extension host.
      "main.js": {
        content: `
const { app, MessageChannelMain, utilityProcess } = require("electron");
const child = utilityProcess.fork(require("node:path").join(__dirname, "host.js"));
const { port1, port2 } = new MessageChannelMain();
port1.on("message", (event) => {
  console.log(JSON.stringify(Array.from(new Uint8Array(event.data))));
  child.kill();
  app.quit();
});
port1.start();
child.postMessage({}, [port2]);
`,
      },
      "package.json": {
        content: `{"main":"main.js","name":"editor","version":"1.0.0"}`,
      },
    });
    engine = await startFakeEngine();
    desktopBus = await startFakeDesktopBus({ colorScheme: 1, contrast: 0 });

    const { code, stderr, stdout } = await run(resources, home, [], engine);

    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(JSON.parse(stdout)).toEqual([1, 2, 3]);
  });

  it("gives the app what a page sends as the app's own data, which it can clone", async () => {
    const home = await mkdtemp(join(tmpdir(), "electron-host-main-"));
    const resources = join(home, "install/resources");
    await writeAsar(join(resources, "app.asar"), {
      "echo.js": {
        content: `
process.parentPort.on("message", ({ data, ports: [port] }) => {
  process.parentPort.postMessage(structuredClone(data));
  port.postMessage(data);
});
`,
      },
      "main.js": { content: CLONES_JS },
      "package.json": {
        content: `{"main":"main.js","name":"clones","version":"1.0.0"}`,
      },
    });
    const bytes = { $domicileBytes: "AQI=" };
    const sent = {
      at: { $domicileValue: ["date", 5] },
      bytes,
      inner: { list: [1, { c: 3 }] },
      map: {
        $domicileValue: [
          "map",
          [
            [bytes, 1],
            ["set", { $domicileValue: ["set", [[bytes], 2]] }],
          ],
        ],
      },
    };
    const result = { inner: { list: [1, { c: 3 }] } };
    const window = 1;
    const args = [sent];
    engine = await startFakeEngine((request) => {
      const { call, method } = request as { call?: number; method?: string };
      if (request.type === "open_window") {
        return [
          { type: "window_opened", window },
          { type: "window_loaded", window },
          { args, channel: "say", type: "ipc_message", window },
          { args, channel: "ask", invoke: 1, type: "ipc_invoke", window },
          { args, channel: "wait", invoke: 2, type: "ipc_send_sync", window },
          {
            channel: "post",
            message: sent,
            ports: ["r1"],
            type: "ipc_post",
            window,
          },
          {
            data: { $domicileValue: ["message", [sent, []]] },
            port: "r1",
            type: "port_message",
            window,
          },
        ];
      } else if (request.type === "execute_javascript") {
        return [{ call, result, type: "javascript_result", window }];
      } else if (
        request.type === "page_call" &&
        (method === "devtools" ||
          method === "debugger_attach" ||
          method === "execute_in_isolated_world")
      ) {
        return [
          { call, result, type: "page_result", window },
          ...(method === "devtools"
            ? [
                {
                  debugger: true,
                  method: "Runtime.consoleAPICalled",
                  params: result,
                  type: "devtools_event",
                  window,
                },
              ]
            : []),
        ];
      } else {
        return answerAsDefault(request);
      }
    });
    desktopBus = await startFakeDesktopBus({ colorScheme: 1, contrast: 0 });

    const { code, stderr, stdout } = await run(resources, home, [], engine);

    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    // Each clone is as the value itself, and neither is a proxy.
    const inner = "{ list: [ 1, { c: 3 } ] }";
    const plain = `{ inner: ${inner} }`;
    const whole = `{ at: 1970-01-01T00:00:00.005Z, bytes: <Buffer 01 02>, inner: ${inner}, map: Map(2) { <Buffer 01 02> => 1, 'set' => Set(2) { [ <Buffer 01 02> ], 2 } } }`;
    expect(JSON.parse(stdout)).toEqual({
      "a page's port": [whole],
      "a utility process": [inner],
      "a utility process's port": [inner],
      "debugger.sendCommand": [plain],
      executeJavaScript: [plain],
      executeJavaScriptInIsolatedWorld: [plain],
      "ipcMain.handle": [whole],
      "ipcMain.on for postMessage": [whole],
      "ipcMain.on for sendSync": [whole],
      "the debugger's message": [plain],
      "webContents ipc-message": [whole],
      "webContents.ipc": [whole],
    });
  });

  it("runs on when the app's ready listener throws, as Electron does", async () => {
    const home = await mkdtemp(join(tmpdir(), "electron-host-main-"));
    const resources = join(home, "install/resources");
    await writeAsar(join(resources, "app.asar"), {
      "main.js": {
        content: `
const { app } = require("electron");
process.on("uncaughtException", (error) => {
  console.log(error.message);
  app.quit();
});
app.on("ready", () => { throw new Error("the listener failed"); });
`,
      },
      "package.json": {
        content: `{"main":"main.js","name":"notes","version":"1.0.0"}`,
      },
    });
    engine = await startFakeEngine();
    desktopBus = await startFakeDesktopBus({ colorScheme: 1, contrast: 0 });

    expect(await run(resources, home, [], engine)).toEqual({
      code: 0,
      stderr: "",
      stdout: "the listener failed\n",
    });
  });

  it("says why when the app can't be read", async () => {
    const home = await mkdtemp(join(tmpdir(), "electron-host-main-"));
    const resources = join(home, "install/resources");
    await writeAsar(join(resources, "app.asar"), {
      "package.json": { content: `{"name":"notes","version":"1.2.3"}` },
    });
    await writeFile(join(resources, "extra.asar"), "junk");

    const { code, stderr } = await run(resources, home, [], undefined);

    expect(code).toBe(1);
    expect(stderr).toContain(
      `${join(resources, "extra.asar")} is not an asar archive`,
    );
  });

  it("opens the app's windows on the engine as its own app", async () => {
    const home = await mkdtemp(join(tmpdir(), "electron-host-main-"));
    const resources = join(home, "install/resources");
    await writeAsar(join(resources, "app.asar"), {
      "index.html": { content: "<title>Notes</title>" },
      "main.js": { content: WINDOW_JS },
      "package.json": {
        content: `{"main":"main.js","name":"notes","desktopName":"com.example.Notes.desktop","version":"1.2.3"}`,
      },
    });
    engine = await startFakeEngine((request) => {
      if (request.type === "open_window") {
        return [
          { type: "window_opened", window: 1 },
          // The page asks for itself, as a file: navigation does.
          {
            headers: [],
            method: "GET",
            request: 1,
            session: "",
            type: "protocol_request",
            url: (request as unknown as { url: string }).url,
          },
          { title: "Notes", type: "title_changed", window: 1 },
          { type: "window_loaded", window: 1 },
        ];
      } else {
        return answerAsDefault(request);
      }
    });

    desktopBus = await startFakeDesktopBus({ colorScheme: 2, contrast: 0 });
    const { code, stderr, stdout } = await run(resources, home, [], engine);

    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(JSON.parse(stdout)).toEqual({ title: "Notes" });
    // The values themselves, though the sandbox gives the host proxies.
    expect(engine.heard).toContainEqual({
      args: [
        {
          at: { $domicileValue: ["date", 5] },
          error: {
            $domicileValue: [
              "error",
              { message: "too far", name: "RangeError", stack: "here" },
            ],
          },
          map: {
            $domicileValue: [
              "map",
              [
                [
                  "a",
                  {
                    $domicileValue: [
                      "set",
                      [{ $domicileValue: ["bigint", "1"] }],
                    ],
                  },
                ],
              ],
            ],
          },
          stdout: { $domicileBytes: "AAA=" },
          view: {
            $domicileValue: ["view", ["DataView", { $domicileBytes: "AAA=" }]],
          },
        },
      ],
      channel: "output",
      type: "ipc_send",
      window: 1,
    });
    expect(engine.heard[0]).toEqual({
      app_id: "com.example.Notes",
      electron_version: ELECTRON_VERSION,
      partition: "persist:electron-notes",
      // The app's resources as the host mirrored them, which its main sees
      // as process.resourcesPath too.
      resources_path: expect.stringMatching(
        new RegExp(
          `^${join(home, ".cache/domicile/electron/")}[^/]+/resources$`,
        ),
      ),
      type: "hello",
      version: 1,
    });
    expect(engine.heard[1]).toEqual({
      scheme: "file",
      session: "",
      type: "handle_protocol",
    });
    // Where the app's own session keeps its data, before its main runs.
    expect(engine.heard[2]).toEqual({
      call: 1,
      method: "storage_path",
      session: "",
      type: "session_call",
    });
    // The app's fallback user agent, before its first window.
    expect(engine.heard[3]).toMatchObject({ type: "set_user_agent_fallback" });
    expect(engine.heard[4]).toMatchObject({ type: "open_window", window: 1 });
    const { url } = engine.heard[4] as { url: string };
    expect(url).toEndWith("/app.asar/index.html");
    // loadFile's page comes from the app's mirror, read by the engine.
    expect(engine.heard).toContainEqual({
      file: fileURLToPath(url),
      headers: [],
      request: 1,
      status: 200,
      type: "protocol_response",
    });
  });

  it("asks the app's will-download where its page's download goes", async () => {
    const home = await mkdtemp(join(tmpdir(), "electron-host-main-"));
    const resources = join(home, "install/resources");
    await writeAsar(join(resources, "app.asar"), {
      "main.js": { content: DOWNLOAD_JS },
      "package.json": {
        content: `{"main":"main.js","name":"chat","version":"1.0.0"}`,
      },
    });
    engine = await startFakeEngine((request) => {
      if (request.type === "open_window") {
        return [
          { type: "window_opened", window: 1 },
          {
            content_disposition: "attachment",
            download: 1,
            etag: "",
            filename: "a.csv",
            has_user_gesture: false,
            initiator_origin: "",
            last_modified: "",
            mime_type: "text/csv",
            session: "",
            start_time: 1,
            total_bytes: 3,
            type: "will_download",
            url: "https://files.test/a.csv",
            url_chain: ["https://files.test/a.csv"],
            window: 1,
          },
        ];
      } else if (request.type === "download_answer") {
        return [
          {
            bytes_per_second: 0,
            can_resume: false,
            done: true,
            download: 1,
            end_time: 2,
            filename: "a.csv",
            mime_type: "text/csv",
            paused: false,
            received_bytes: 3,
            save_path: "/home/me/a.csv",
            state: "completed",
            total_bytes: 3,
            type: "download_updated",
          },
        ];
      } else {
        return answerAsDefault(request);
      }
    });

    desktopBus = await startFakeDesktopBus({ colorScheme: 2, contrast: 0 });
    const { code, stderr, stdout } = await run(resources, home, [], engine);

    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(engine.heard).toContainEqual({
      download: 1,
      path: "/home/me/a.csv",
      type: "download_answer",
    });
    expect(JSON.parse(stdout)).toEqual({
      path: "/home/me/a.csv",
      state: "completed",
      window: 1,
    });
  });

  it("says why when there is no desktop to open windows on", async () => {
    const home = await mkdtemp(join(tmpdir(), "electron-host-main-"));
    const resources = join(home, "install/resources");
    await writeAsar(join(resources, "app.asar"), {
      "main.js": { content: MAIN_JS },
      "package.json": {
        content: `{"main":"main.js","name":"notes","version":"1.2.3"}`,
      },
    });

    const { code, stderr } = await run(resources, home, [], undefined);

    expect(code).toBe(1);
    expect(stderr).toContain("DOMICILE_ELECTRON_SOCK is not set");
  });

  it("says why when there is no session bus to read the theme from", async () => {
    const home = await mkdtemp(join(tmpdir(), "electron-host-main-"));
    const resources = join(home, "install/resources");
    await writeAsar(join(resources, "app.asar"), {
      "main.js": { content: MAIN_JS },
      "package.json": {
        content: `{"main":"main.js","name":"notes","version":"1.2.3"}`,
      },
    });
    engine = await startFakeEngine();

    const { code, stderr } = await run(resources, home, [], engine);

    expect(code).toBe(1);
    expect(stderr).toContain("DBUS_SESSION_BUS_ADDRESS is not set");
  });

  it("says why an app that hides its own output didn't open", async () => {
    const home = await mkdtemp(join(tmpdir(), "electron-host-main-"));
    const resources = join(home, "install/resources");
    await writeAsar(join(resources, "app.asar"), {
      // As Claude's main starts: its logger takes over `console`.
      "main.js": {
        content: `
console.error = () => {};
process.stderr.write = () => true;
require("electron").protocol.registerSchemesAsPrivileged([{ scheme: "notes" }]);
`,
      },
      "package.json": {
        content: `{"main":"main.js","name":"notes","version":"1.2.3"}`,
      },
    });
    engine = await startFakeEngine();
    desktopBus = await startFakeDesktopBus({ colorScheme: 0, contrast: 0 });

    const { code, stderr } = await run(resources, home, [], engine);

    expect(code).toBe(1);
    expect(stderr).toStartWith("electron-host: gave up: this app registers");
  });

  it("shows the app's notifications on the desktop as the app's", async () => {
    const home = await mkdtemp(join(tmpdir(), "electron-host-main-"));
    const resources = join(home, "install/resources");
    await writeAsar(join(resources, "app.asar"), {
      "main.js": { content: NOTIFY_JS },
      "package.json": {
        content: `{"main":"main.js","name":"notes","productName":"Notes","desktopName":"com.example.Notes.desktop","version":"1.2.3"}`,
      },
    });
    engine = await startFakeEngine();
    desktopBus = await startFakeDesktopBus({ colorScheme: 0, contrast: 0 });

    const { code, stderr } = await run(resources, home, [], engine);

    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(desktopBus.notifications).toEqual([
      {
        actions: ["default", ""],
        appName: "Notes",
        body: "All set",
        hints: {
          "desktop-entry": "com.example.Notes",
          "suppress-sound": true,
          urgency: 1,
        },
        summary: "Done",
      },
    ]);
  });
});

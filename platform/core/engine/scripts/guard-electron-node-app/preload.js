// The preload guard-electron-node.sh gives windows 1 to 3, as an Electron
// app's preload with Node.js would be written: Node's require, the app's own
// modules, and `electron` beside them.
// biome-ignore-all lint/style/noCommonJs: a preload is CommonJS, as Electron runs it.
// A block, so its names stay its own rather than the page's globals.
{
  const { clipboard, contextBridge, ipcRenderer, shell } = require("electron");
  const { readFile, watch } = require("node:fs");
  const { setImmediate, setTimeout } = require("node:timers");
  const { runInNewContext } = require("node:vm");
  const { answer } = require("./helper.js");

  // What @electron/remote reads of Electron's own Node as it loads.
  const v8Util = process._linkedBinding("electron_common_v8_util");
  const features = process._linkedBinding("electron_common_features");
  const marked = {};
  v8Util.setHiddenValue(marked, "guard", "hidden");

  // An app's page sets members on `electron`, as Obsidian sets `remote`.
  require("electron").remote = "the app's";

  // What Node in this page is, for the app to check.
  ipcRenderer.send("preload", {
    added: require("electron/renderer").remote,
    chrome: typeof process.versions.chrome,
    electron: process.versions.electron,
    // biome-ignore lint/style/noProcessEnv: the app's environment, which the guard gave the page
    env: process.env.DOMICILE_GUARD_NODE,
    helper: answer,
    isolated: process.contextIsolated,
    linked:
      features.isDesktopCapturerEnabled() &&
      v8Util.getHiddenValue(marked, "guard") === "hidden" &&
      Object.keys(marked).length === 0 &&
      typeof process.contextId === "string",
    modules: `${typeof shell?.openExternal} ${typeof clipboard?.readText}`,
    node: typeof process.versions.node,
    session: globalThis.guardSession === true,
    type: process.type,
    // A context of Node's own, which has no page to ask.
    vm: runInNewContext("eval('6 * 7')"),
  });

  // The page goes on, as after any uncaught exception.
  process.once("loaded", () => {
    throw new Error("thrown by a listener of the preload's");
  });

  // What Node's loop throws, the app hears, since the page's console is out of
  // the guard's sight.
  process.on("uncaughtException", (error) => {
    ipcRenderer.send("error", String(error?.stack ?? error));
  });

  // Node's own loop turns: a timer and a file read each call back. The others
  // say which of Node's queues ran when the timer didn't.
  setTimeout(() => ipcRenderer.send("ticked", true), 20);
  setTimeout(() => ipcRenderer.send("timer-0", true), 0);
  setImmediate(() => ipcRenderer.send("immediate", true));
  process.nextTick(() => ipcRenderer.send("next-tick", true));
  readFile(__filename, "utf8", (error, text) => {
    ipcRenderer.send("read", error === null && text.includes("ticked"));
  });

  // Node's module loader answers import(), not the page's.
  import("./module.mjs").then(
    ({ here, names }) => ipcRenderer.send("imported", { here, names }),
    (error) => ipcRenderer.send("imported", String(error)),
  );

  // Node's last word, as the page is left.
  process.on("exit", () => ipcRenderer.send("exited", true));

  // Still open as the page goes, as many apps leave one.
  watch(__dirname);

  if (process.contextIsolated) {
    contextBridge.exposeInMainWorld("guard", {
      send: (channel, value) => ipcRenderer.send(channel, value),
    });
  } else {
    // The page's own world: what the preload leaves on window, the page sees.
    window.guardSend = (channel, value) => ipcRenderer.send(channel, value);
  }
}

// The preload guard-electron-preload.sh gives window 1, as an Electron app's
// sandboxed preload would be written.
// biome-ignore-all lint/style/noCommonJs: a preload is CommonJS, as Electron runs it.
// biome-ignore-all lint/style/useNodejsImportProtocol: apps ask for either name.
// A block, so its names stay its own rather than the page's globals.
{
  const electron = require("electron");

  const { contextBridge, crashReporter, ipcRenderer, webFrame, webUtils } =
    electron;

  // The preload's own world: the page must not see this.
  window.secret = "the preload's";

  // ipcRenderer is an EventEmitter: what the preload emits reaches its own
  // listeners, with the arguments as given, as Element's preload relies on.
  let emitted;
  ipcRenderer.once("local", (value) => {
    emitted = value;
  });
  ipcRenderer.emit("local", 7);

  // The rest of Electron's sandboxed electron module, as apps use it: Claude's
  // preloads expose nothing unless process.isMainFrame and the frame is its own
  // top, by frameToken, and read the window's additionalArguments from
  // process.argv. Apps read their Electron and resources from process too.
  crashReporter.addExtraParameter("guard", "kept");
  // process is an EventEmitter that tells of the document's progress, as
  // Slack's preload relies on to set up its window.
  const heard = [];
  process.once("loaded", () => heard.push("loaded"));
  process.on("document-start", () => heard.push("document-start"));
  process.on("document-end", () => heard.push("document-end"));
  // The modules Electron's sandboxed require has, beside the globals it adds.
  const { EventEmitter } = require("events");
  const { setImmediate: soon } = require("node:timers");
  const { parse } = require("url");
  // What a structured clone carries and JSON doesn't, there and back.
  const kinds = {
    at: new Date(5),
    error: new RangeError("far"),
    map: new Map([["a", new Set([1])]]),
    missing: [undefined, Number.NaN],
  };
  const echoed = ipcRenderer.sendSync("echo", kinds);
  const styled = webFrame.insertCSS("p { color: rgb(1, 2, 3); }");
  const shaped = {
    argv: process.argv.includes("--guard-argument=1"),
    crash: crashReporter.getParameters().guard,
    electron: process.versions.electron,
    // In the page's world, on a copy of its argument.
    executed: contextBridge.executeInMainWorld({
      args: [{ n: 1 }],
      func: ({ n }) => `${n + 1} ${typeof window.secret} ${typeof require}`,
    }),
    kinds:
      echoed.at instanceof Date &&
      echoed.at.getTime() === 5 &&
      echoed.error instanceof RangeError &&
      echoed.error.message === "far" &&
      echoed.map.get("a").has(1) &&
      echoed.missing[0] === undefined &&
      Number.isNaN(echoed.missing[1]),
    mainFrame: process.isMainFrame,
    modules:
      typeof EventEmitter === "function" &&
      soon === setImmediate &&
      parse("https://a.test/b?c").pathname === "/b" &&
      Buffer.from("a").toString("base64") === "YQ==",
    // A File made in script stands for none on disk.
    pathless: webUtils.getPathForFile(new File([], "made")) === "",
    resources: process.resourcesPath,
    routingId: Number.isInteger(webFrame.routingId),
    token:
      typeof webFrame.frameToken === "string" && webFrame.frameToken !== "",
    top:
      "frameToken" in webFrame &&
      webFrame.top !== null &&
      webFrame.top.frameToken === webFrame.frameToken,
    webUtils: typeof webUtils.getPathForFile,
    zoom: webFrame.getZoomFactor(),
    // VS Code's preload zooms before anything else, and reads it back.
    zoomRead: (() => {
      webFrame.setZoomLevel(1);
      const read = Math.abs(webFrame.getZoomFactor() - 1.2) < 1e-9;
      webFrame.setZoomFactor(1);
      return read;
    })(),
  };

  // Whether the page draws 1.2 times as large once the app zooms it, still
  // does once the browser has heard of it, and draws as before once let go.
  const zooms = async () => {
    const was = devicePixelRatio;
    const soon = () => new Promise((resolve) => setTimeout(resolve, 500));
    webFrame.setZoomLevel(1);
    await soon();
    const now = devicePixelRatio;
    webFrame.setZoomFactor(1);
    await soon();
    return Math.abs(now / was - 1.2) < 0.01 && devicePixelRatio === was;
  };

  contextBridge.exposeInMainWorld("guard", {
    ask: (n) => ipcRenderer.invoke("double", n),
    askNow: (n) => ipcRenderer.sendSync("triple", n),
    blob: () => new Blob(["crossed"]),
    body: () => document.body,
    emitted,
    heard: () => [...heard],
    onPing: (callback) =>
      ipcRenderer.on("ping", (_event, value) => callback(value)),
    run: (code) => webFrame.executeJavaScript(code),
    send: (channel, value) => ipcRenderer.send(channel, value),
    shaped,
    unstyle: () => webFrame.removeInsertedCSS(styled),
    zooms,
  });

  // A port the app hands over: each number on it comes back one more, and a
  // port sent through it goes back through it, still what the data holds. Asked
  // for a lookalike, it sends data in the form that names a port.
  ipcRenderer.on("port", (event) => {
    const [port] = event.ports;
    port.onmessage = ({ data, ports: [through] }) => {
      if (data === "a lookalike") {
        port.postMessage({ $domicileValue: ["message", ["hi", ["r1"]]] });
      } else if (through === undefined) {
        port.postMessage(data + 1);
      } else {
        port.postMessage({ back: data.port, same: data.port === through }, [
          through,
        ]);
      }
    };
  });

  // A port handed to the app: each number on it comes back ten times over.
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = (message) => port1.postMessage(message.data * 10);
  ipcRenderer.postMessage("mine", "a port", [port2]);

  // Bytes both ways, as VS Code's IPC is all bytes: the app's come back as a
  // Uint8Array, which the preload names by its values.
  ipcRenderer.on("bytes-back", (_event, value) => {
    ipcRenderer.send(
      "bytes-checked",
      value instanceof Uint8Array ? value.join(",") : typeof value,
    );
  });
  ipcRenderer.send("bytes", new Uint8Array([1, 2, 255]));

  // Chained executeJavaScript calls run before the page's inline script, as
  // Vesktop needs: Discord deletes window.localStorage as it starts.
  void (async () => {
    await webFrame.executeJavaScript("window.earlyFirst = true");
    await webFrame.executeJavaScript(
      "window.earlySecond = window.earlyFirst === true",
    );
  })();
}

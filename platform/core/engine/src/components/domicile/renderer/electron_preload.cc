// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/renderer/electron_preload.h"

#include <time.h>

#include <cstdint>
#include <iterator>
#include <optional>
#include <string>
#include <tuple>
#include <utility>
#include <vector>

#include "base/check.h"
#include "base/command_line.h"
#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/json/json_writer.h"
#include "base/logging.h"
#include "base/strings/strcat.h"
#include "base/strings/string_util.h"
#include "base/system/sys_info.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "base/uuid.h"
#include "base/values.h"
#include "build/build_config.h"
#include "components/domicile/renderer/context_bridge.h"
#include "components/domicile/renderer/electron_node.h"
#include "components/version_info/version_info.h"
#include "content/public/renderer/render_frame.h"
#include "gin/converter.h"
#include "mojo/public/cpp/bindings/callback_helpers.h"
#include "third_party/blink/public/common/associated_interfaces/associated_interface_registry.h"
#include "third_party/blink/public/mojom/script/script_evaluation_params.mojom-shared.h"
#include "third_party/blink/public/platform/scheduler/web_agent_group_scheduler.h"
#include "third_party/blink/public/platform/web_isolated_world_info.h"
#include "third_party/blink/public/platform/web_string.h"
#include "third_party/blink/public/platform/web_url.h"
#include "third_party/blink/public/web/web_blob.h"
#include "third_party/blink/public/web/web_console_message.h"
#include "third_party/blink/public/web/web_css_origin.h"
#include "third_party/blink/public/web/web_document.h"
#include "third_party/blink/public/web/web_frame_widget.h"
#include "third_party/blink/public/web/web_local_frame.h"
#include "third_party/blink/public/web/web_script_execution_callback.h"
#include "third_party/blink/public/web/web_script_source.h"
#include "third_party/blink/public/web/web_view.h"
#include "url/gurl.h"
#include "v8/include/v8-container.h"
#include "v8/include/v8-context.h"
#include "v8/include/v8-exception.h"
#include "v8/include/v8-function-callback.h"
#include "v8/include/v8-function.h"
#include "v8/include/v8-isolate.h"
#include "v8/include/v8-local-handle.h"
#include "v8/include/v8-object.h"
#include "v8/include/v8-primitive.h"
#include "v8/include/v8-statistics.h"

namespace domicile {
namespace {

// The preload's isolated world. Chrome numbers its own worlds just past
// content's and extensions count theirs up from there, so this stays far
// above both and below Blink's kEmbedderWorldIdLimit (1 << 29).
constexpr int32_t kElectronPreloadWorld = 1 << 20;
// The app's own worlds, executeJavaScriptInIsolatedWorld's from 1, counted
// from here: above the preload's, so none is Chrome's or an extension's.
constexpr int32_t kElectronAppWorlds = 1 << 21;
// Electron's numbers for the page's own world and the preload's.
constexpr int32_t kElectronMainWorldNumber = 0;
constexpr int32_t kElectronPreloadWorldNumber = 999;
// The most worlds of its own an app numbers, as the browser checks.
constexpr int32_t kElectronMostWorlds = 1 << 20;

// Blink's world for Electron's world `world`.
int32_t BlinkWorldOf(int32_t world) {
  // The browser refuses any other number.
  CHECK(world >= 0 && world <= kElectronMostWorlds);
  switch (world) {
    case kElectronMainWorldNumber:
      return blink::kMainDOMWorldId;
    case kElectronPreloadWorldNumber:
      return kElectronPreloadWorld;
    default:
      return kElectronAppWorlds + world;
  }
}

blink::WebCssOrigin CssOriginOf(bool user) {
  return user ? blink::WebCssOrigin::kUser : blink::WebCssOrigin::kAuthor;
}

// process.arch, in Node's names.
#if defined(ARCH_CPU_X86_64)
constexpr char kArch[] = "x64";
#elif defined(ARCH_CPU_ARM64)
constexpr char kArch[] = "arm64";
#elif defined(ARCH_CPU_X86)
constexpr char kArch[] = "ia32";
#elif defined(ARCH_CPU_ARMEL)
constexpr char kArch[] = "arm";
#else
#error "an Electron preload's process.arch needs Node's name for this CPU"
#endif

// webFrame.routingId: each Electron page's frame in a renderer has its own.
int NextRoutingId() {
  static int next = 1;
  return next++;
}

// Run in the preload's world with the natives and the preload, as a function
// of Node's module arguments, or null when Node loads the preload, and what
// the renderer knows of itself and its frame (Facts in Run). Gives back
// the functions the browser's messages call, and `electron` for Node's
// require. Everything Electron-shaped lives here; the natives only move
// strings and values.
constexpr char kBootstrap[] = R"JS(
(function (native, preload, contextIsolated, facts) {
  'use strict';
  const answers = new Map();
  let nextInvoke = 1;
  // An error in a listener or the preload reaches the console, as an uncaught
  // one, and stops nothing else.
  const report = (error) => queueMicrotask(() => { throw error; });
  // IPC's values as the browser carries them: JSON, with what Electron's
  // structured clone carries and JSON doesn't as an object of one key, as
  // electron-host's wire-values.ts has it. A Uint8Array, a Buffer too, is
  // BYTES, holding it in base64: VS Code's whole IPC is bytes. Every other kind
  // is VALUE, holding its name and its parts.
  const BYTES = '$domicileBytes';
  const VALUE = '$domicileValue';
  const toBase64 = (bytes) => {
    let binary = '';
    for (let at = 0; at < bytes.length; at += 0x8000) {
      binary += String.fromCharCode.apply(
          null, bytes.subarray(at, at + 0x8000));
    }
    return btoa(binary);
  };
  const fromBase64 = (text) => {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let at = 0; at < binary.length; at++) {
      bytes[at] = binary.charCodeAt(at);
    }
    return bytes;
  };
  // A port sent with the value, one of `sent`, is VALUE too, holding its place
  // among them.
  const toWire = (value, sent = []) => JSON.stringify(value, function (
      key, each) {
    // As it was before any toJSON of its own.
    const raw = this[key];
    if (raw instanceof ArrayBuffer) {
      return { [VALUE]: ['buffer', new Uint8Array(raw)] };
    } else if (raw instanceof Uint8Array) {
      return { [BYTES]: toBase64(raw) };
    } else if (ArrayBuffer.isView(raw)) {
      return {
        [VALUE]: ['view', [
          raw[Symbol.toStringTag],
          new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength),
        ]],
      };
    } else if (raw instanceof RegExp) {
      return { [VALUE]: ['regexp', [raw.source, raw.flags]] };
    } else if (raw === undefined) {
      // JSON leaves an object's out, and has no other place for one.
      return key === '' || Array.isArray(this)
          ? { [VALUE]: ['undefined'] }
          : undefined;
    } else if (typeof raw === 'number' && !Number.isFinite(raw)) {
      return { [VALUE]: ['number', String(raw)] };
    } else if (typeof raw === 'bigint') {
      return { [VALUE]: ['bigint', String(raw)] };
    } else if (raw instanceof Date) {
      return { [VALUE]: ['date', raw.getTime() || (+raw === 0 ? 0 : null)] };
    } else if (raw instanceof Map) {
      return { [VALUE]: ['map', [...raw]] };
    } else if (raw instanceof Set) {
      return { [VALUE]: ['set', [...raw]] };
    } else if (raw instanceof Error) {
      const { message, name, stack } = raw;
      return { [VALUE]: ['error', { message, name, stack }] };
    } else if (sent.includes(raw)) {
      return { [VALUE]: ['port', sent.indexOf(raw)] };
    } else {
      return each;
    }
  });
  // An array of `args`, each on its own: in the page's world, a library may
  // have given arrays a toJSON.
  const argsToWire = (args) => {
    let json = '';
    for (const each of args) json += `,${toWire(each) ?? 'null'}`;
    return `[${json.slice(1)}]`;
  };
  // The errors a structured clone keeps the kind of; any other is an Error.
  const errors = new Map([
    EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError,
  ].map((kind) => [kind.name, kind]));
  const views = new Map([
    BigInt64Array, BigUint64Array, DataView, Float16Array, Float32Array,
    Float64Array, Int16Array, Int32Array, Int8Array, Uint16Array, Uint32Array,
    Uint8ClampedArray,
  ].map((View) => [View.name, View]));
  const untagged = new Map([
    ['bigint', BigInt],
    ['buffer', (bytes) => bytes.buffer],
    ['date', (time) => new Date(time ?? NaN)],
    ['error', ({ message, name, stack }) => {
      const error = new (errors.get(name) ?? Error)(message);
      error.stack = stack;
      return error;
    }],
    ['map', (entries) => new Map(entries)],
    ['number', Number],
    ['regexp', ([source, flags]) => new RegExp(source, flags)],
    ['set', (values) => new Set(values)],
    ['undefined', () => UNDEFINED],
    ['view', ([name, bytes]) => new (views.get(name))(bytes.buffer)],
  ]);
  const fromTag = (each, given) => {
    if (typeof each[BYTES] === 'string') return fromBase64(each[BYTES]);
    if (!Array.isArray(each[VALUE])) return each;
    const [kind, parts] = each[VALUE];
    if (kind === 'port') return given[parts] ?? each;
    try {
      return untagged.get(kind)(parts);
    } catch {
      // No tag of ours: a page's own object that looks like one.
      return each;
    }
  };
  // JSON.parse drops what its reviver gives undefined for, so an undefined is
  // this until its holder is whole.
  const UNDEFINED = {};
  const fromWire = (json, given = []) => {
    const read = JSON.parse(json, (key, each) => {
      if (each === null || typeof each !== 'object') return each;
      if (Array.isArray(each)) {
        for (let at = 0; at < each.length; at++) {
          if (each[at] === UNDEFINED) each[at] = undefined;
        }
        return each;
      }
      return Object.keys(each).length === 1 ? fromTag(each, given) : each;
    });
    return read === UNDEFINED ? undefined : read;
  };
  // Tells the app's webContents what its preload threw, as preload-error.
  const preloadFailed = (error) => {
    let said;
    try {
      said = error instanceof Error
          ? [String(error.name), String(error.message),
             String(error.stack ?? '')]
          : ['Error', String(error), ''];
    } catch {
      // Anything can be thrown, an object with no toString or a getter that
      // throws among it.
      said = ['Error', 'the preload threw a value that is not text', ''];
    }
    native.preloadFailed(...said);
  };
  const eventKey = (name) => typeof name === 'symbol' ? name : String(name);
  // Gives `onto` Node's EventEmitter for `self`, as Electron's ipcRenderer
  // and a sandboxed preload's process have: listeners by event name, run with
  // the arguments as given. What a listener throws goes to `failed`.
  const emitter = (self, onto = self, failed = report) => {
    const listeners = new Map();
    // Node's default. Only kept for getMaxListeners: nothing warns here.
    let maxListeners = 10;
    const listen = (name, listener, once, first) => {
      if (typeof listener !== 'function') {
        throw new TypeError('an event listener must be a function');
      }
      const key = eventKey(name);
      const list = listeners.get(key) ?? [];
      if (first) list.unshift({ listener, once });
      else list.push({ listener, once });
      listeners.set(key, list);
      return self;
    };
    const drop = (key, test) => {
      const list = listeners.get(key);
      if (list) {
        const at = list.findIndex(test);
        if (at >= 0) list.splice(at, 1);
        if (list.length === 0) listeners.delete(key);
      }
    };
    const methods = {
      on: (name, listener) => listen(name, listener, false, false),
      once: (name, listener) => listen(name, listener, true, false),
      prependListener: (name, listener) => listen(name, listener, false, true),
      prependOnceListener: (name, listener) =>
          listen(name, listener, true, true),
      // Runs `name`'s listeners with `args`, as Node's emit does, and says
      // whether any listened.
      emit(name, ...args) {
        const key = eventKey(name);
        const list = listeners.get(key);
        if (!list) return false;
        for (const entry of [...list]) {
          if (entry.once) drop(key, (each) => each === entry);
          try {
            Reflect.apply(entry.listener, self, args);
          } catch (error) {
            failed(error);
          }
        }
        return true;
      },
      listeners: (name) =>
          (listeners.get(eventKey(name)) ?? []).map((entry) => entry.listener),
      rawListeners: (name) => methods.listeners(name),
      eventNames: () => [...listeners.keys()],
      setMaxListeners(count) {
        maxListeners = count;
        return self;
      },
      getMaxListeners: () => maxListeners,
      removeListener(name, listener) {
        drop(eventKey(name), (entry) => entry.listener === listener);
        return self;
      },
      removeAllListeners(name) {
        if (name === undefined) listeners.clear();
        else listeners.delete(eventKey(name));
        return self;
      },
      listenerCount: (name) => listeners.get(eventKey(name))?.length ?? 0,
    };
    methods.addListener = methods.on;
    methods.off = methods.removeListener;
    return Object.assign(onto, methods);
  };
  // Node's EventEmitter, which a sandboxed preload requires as 'events'. A
  // plain function, as Node's is, for the code that calls it on its own
  // object. Its listeners are apart from it, so an app's class can override
  // any method.
  const listening = new WeakMap();
  const listenersOf = (self) => {
    const known = listening.get(self);
    if (known) return known;
    const made = emitter(self, {}, (error) => { throw error; });
    listening.set(self, made);
    return made;
  };
  const EventEmitter = function EventEmitter() {};
  for (const name of Object.keys(emitter({}))) {
    EventEmitter.prototype[name] = function (...args) {
      return listenersOf(this)[name](...args);
    };
  }
  EventEmitter.prototype.emit = function (name, ...args) {
    if (name === 'error' && this.listenerCount(name) === 0) {
      // As Node does: an error nobody hears is thrown.
      const [error] = args;
      throw error instanceof Error
          ? error
          : new Error(`Unhandled error. (${String(error)})`);
    }
    return listenersOf(this).emit(name, ...args);
  };
  EventEmitter.EventEmitter = EventEmitter;
  EventEmitter.defaultMaxListeners = 10;
  EventEmitter.once = (target, name) => new Promise((resolve, reject) => {
    const heard = (...args) => {
      target.removeListener('error', failed);
      resolve(args);
    };
    const failed = (error) => {
      target.removeListener(name, heard);
      reject(error);
    };
    target.once(name, heard);
    if (name !== 'error') target.once('error', failed);
  });
  const unsupported = (what) => () => {
    throw new Error(`${what} does not work on Domicile yet`);
  };
  // Each port the app holds an end of, by name, with this world's end of the
  // pipe to it: what arrives there goes to the app, and the app's to it.
  const ports = new Map();
  let nextPort = 1;
  // The names of `sent`, ports going to the app, each relayed from here on.
  const give = (sent) => sent.map((port) => {
    const name = `r${nextPort++}`;
    relay(name, port);
    return name;
  });
  // The ports the app gave under `names`.
  const take = (names) => names.map((name) => {
    const pipe = new MessageChannel();
    relay(name, pipe.port1);
    return pipe.port2;
  });
  // A message on a port is VALUE, holding its data and the names of the ports
  // sent with it, as electron-host's wire-values.ts has it. Always, even with
  // no ports: a page's data can look like any wire form, so names are read
  // only from this layer.
  const relay = (name, port) => {
    ports.set(name, port);
    port.onmessage = ({ data, ports: sent }) => {
      const json = toWire(data, sent) ?? 'null';
      native.portPost(
          name,
          `{"${VALUE}":["message",[${json},` +
              `${JSON.stringify(give(sent))}]]}`);
    };
    port.addEventListener('close', () => {
      if (ports.get(name) === port) {
        ports.delete(name);
        native.portClose(name);
      }
    });
  };
  // A channel an app names. The one its page's electron modules call on is
  // refused, as a preload may let its page name any.
  const channelOf = (channel) => {
    const name = String(channel);
    if (name === MODULES) {
      throw new Error(`${name} is not an app's channel`);
    }
    return name;
  };
  const ipcRenderer = emitter({
    send(channel, ...args) {
      native.send(String(channel), argsToWire(args));
    },
    invoke(channel, ...args) {
      const key = channelOf(channel);
      const json = argsToWire(args);
      return new Promise((resolve, reject) => {
        const id = nextInvoke++;
        answers.set(id, {
          resolve,
          reject: (why) => reject(
              new Error(`Error invoking remote method '${key}': ${why}`)),
        });
        native.invoke(id, key, json);
      });
    },
    sendSync(channel, ...args) {
      return fromWire(
          native.sendSync(channelOf(channel), argsToWire(args)));
    },
    postMessage(channel, message, transfer = []) {
      for (const port of transfer) {
        if (!(port instanceof MessagePort)) {
          throw new TypeError('ipcRenderer.postMessage transfers only ' +
                              'MessagePorts');
        }
      }
      const names = give([...transfer]);
      native.post(String(channel), toWire(message) ?? 'null', names);
    },
    sendToHost: unsupported('ipcRenderer.sendToHost'),
  });
  const checkIsolated = () => {
    if (!contextIsolated) {
      throw new Error('contextBridge API can only be used when ' +
                      'contextIsolation is enabled');
    }
  };
  const contextBridge = {
    exposeInMainWorld(key, api) {
      checkIsolated();
      native.expose(String(key), api);
    },
    exposeInIsolatedWorld: unsupported('contextBridge.exposeInIsolatedWorld'),
    // Runs `func`'s own text in the page's world, on copies of `args`, and
    // answers with a copy of what it gives.
    executeInMainWorld({ func, args = [] }) {
      checkIsolated();
      if (typeof func !== 'function') {
        throw new TypeError(
            "contextBridge.executeInMainWorld's func must be a function");
      }
      if (!Array.isArray(args)) {
        throw new TypeError(
            "contextBridge.executeInMainWorld's args must be an array");
      }
      return native.functionOfPage(
          `(${Function.prototype.toString.call(func)})`)(...args);
    },
  };
  // Runs `scripts` in Electron's world `world`, answering with what the last
  // gives, on `callback` too when the app passed one.
  const runScripts = (world, scripts, userGesture, callback) => {
    const running = new Promise((resolve, reject) => {
      const id = nextInvoke++;
      answers.set(id, { resolve, reject: (why) => reject(new Error(why)) });
      native.executeJavaScript(
          id, world, scripts.map(({ code }) => String(code)),
          scripts.map(({ url }) => url === undefined ? '' : String(url)),
          userGesture === true);
    });
    if (typeof callback === 'function') {
      running.then((result) => callback(result, undefined),
                   (error) => callback(undefined, error)).catch(report);
    }
    return running;
  };
  // Electron's webFrame for this frame, the window's main frame: the only
  // frame a preload runs in on Domicile, so it is its own top.
  const inserted = new Map();
  const webFrame = {
    routingId: facts.routingId,
    frameToken: facts.frameToken,
    parent: null,
    opener: null,
    firstChild: null,
    nextSibling: null,
    insertCSS(css, options = {}) {
      const origin = options?.cssOrigin ?? 'author';
      if (origin !== 'author' && origin !== 'user') {
        throw new TypeError(
            "webFrame.insertCSS's cssOrigin must be 'author' or 'user'");
      }
      const key = native.insertCSS(String(css), origin === 'user');
      inserted.set(key, origin === 'user');
      return key;
    },
    removeInsertedCSS(key) {
      const user = inserted.get(String(key));
      if (user === undefined) return;
      inserted.delete(String(key));
      native.removeInsertedCSS(String(key), user);
    },
    // The page's zoom, whether the app or the shell set it.
    getZoomFactor() {
      // Chromium's zoom levels: each one is 1.2 times the last.
      return Math.pow(1.2, native.zoomLevel());
    },
    setZoomFactor(factor) {
      if (typeof factor !== 'number' || !(factor > 0)) {
        throw new TypeError('webFrame.setZoomFactor takes a number above 0');
      }
      native.setZoomLevel(Math.log(factor) / Math.log(1.2));
    },
    setZoomLevel(level) {
      if (typeof level !== 'number' || !Number.isFinite(level)) {
        throw new TypeError('webFrame.setZoomLevel takes a finite number');
      }
      native.setZoomLevel(level);
    },
    getZoomLevel() {
      return native.zoomLevel();
    },
    findFrameByRoutingId(id) {
      return id === webFrame.routingId ? webFrame : null;
    },
    findFrameByToken(token) {
      return token === webFrame.frameToken ? webFrame : null;
    },
    // Types `text` where the page's focus is, as the user would.
    insertText(text) {
      globalThis.document.execCommand('insertText', false, String(text));
    },
    getIsolatedWorlds: unsupported('webFrame.getIsolatedWorlds'),
    // Pinch zoom's limits, as scales of the page, as Electron's are.
    setVisualZoomLevelLimits(minimumLevel, maximumLevel) {
      const least = Number(minimumLevel);
      const most = Number(maximumLevel);
      if (!Number.isFinite(least) || !Number.isFinite(most)) {
        throw new TypeError(
            'webFrame.setVisualZoomLevelLimits takes two numbers');
      }
      native.setPageScaleLimits(least, most);
    },
    setSpellCheckProvider: unsupported('webFrame.setSpellCheckProvider'),
    isWordMisspelled: unsupported('webFrame.isWordMisspelled'),
    getWordSuggestions: unsupported('webFrame.getWordSuggestions'),
    executeJavaScript: (code, userGesture, callback) =>
        runScripts(0, [{ code }], userGesture, callback),
    executeJavaScriptInIsolatedWorld(world, scripts, userGesture, callback) {
      // The renderer numbers the worlds an app may use up to this.
      if (!Number.isInteger(world) || world < 0 || world > 1 << 20) {
        throw new RangeError(
            'webFrame.executeJavaScriptInIsolatedWorld takes a world from 0 ' +
            'to 1048576');
      }
      return runScripts(world, scripts, userGesture, callback);
    },
    setIsolatedWorldInfo: unsupported('webFrame.setIsolatedWorldInfo'),
    getResourceUsage: unsupported('webFrame.getResourceUsage'),
    clearCache: unsupported('webFrame.clearCache'),
    getFrameForSelector: unsupported('webFrame.getFrameForSelector'),
    findFrameByName: unsupported('webFrame.findFrameByName'),
  };
  webFrame.top = webFrame;
  const webUtils = {
    // Where a File the page was given is, empty for one the page made.
    getPathForFile(file) {
      if (!(file instanceof File)) {
        throw new TypeError('webUtils.getPathForFile takes a File');
      }
      return native.getPathForFile(file);
    },
  };
  // What a crash report would carry. Domicile sends none, so these are only
  // the app's to read back.
  const crashParameters = new Map();
  const crashReporter = {
    addExtraParameter(key, value) {
      crashParameters.set(String(key), String(value));
    },
    removeExtraParameter(key) {
      crashParameters.delete(String(key));
    },
    getParameters() {
      return Object.fromEntries(crashParameters);
    },
  };
  const nativeImage = {
    createEmpty: unsupported('nativeImage.createEmpty'),
    createFromPath: unsupported('nativeImage.createFromPath'),
    createFromBitmap: unsupported('nativeImage.createFromBitmap'),
    createFromBuffer: unsupported('nativeImage.createFromBuffer'),
    createFromDataURL: unsupported('nativeImage.createFromDataURL'),
    createFromNamedImage: unsupported('nativeImage.createFromNamedImage'),
    createThumbnailFromPath: unsupported('nativeImage.createThumbnailFromPath'),
  };
  // Electron's modules that only a page with Node has. The app's own process
  // does the work: electron-host answers each call on this channel, and only
  // for a window with Node (renderer-modules.ts).
  const MODULES = '$domicile:electron';
  const ask = (module, method) => (...args) =>
      new Promise((resolve, reject) => {
        const id = nextInvoke++;
        answers.set(id, { resolve, reject: (why) => reject(new Error(why)) });
        native.invoke(id, MODULES, argsToWire([module, method, ...args]));
      });
  // For a call that answers nothing, whose failure is only the console's.
  const tell = (module, method) => {
    const asked = ask(module, method);
    return (...args) => { asked(...args).catch(report); };
  };
  const askNow = (module, method) => (...args) =>
      fromWire(native.sendSync(MODULES, argsToWire([module, method, ...args])));
  const forNode = {
    clipboard: {
      ...Object.fromEntries([
        'availableFormats', 'clear', 'has', 'readBookmark', 'readBuffer',
        'readFindText', 'readHTML', 'readRTF', 'readText', 'writeBookmark',
        'writeBuffer', 'writeFindText', 'writeHTML', 'writeRTF', 'writeText',
      ].map((name) => [name, askNow('clipboard', name)])),
      read(format) {
        if (typeof format !== 'string') {
          throw new TypeError(
              "a page's clipboard.read takes a format on Domicile");
        }
        return askNow('clipboard', 'read')(format);
      },
      write(data, type) {
        if (Array.isArray(data) || data?.image !== undefined) {
          throw new TypeError("a page's clipboard.write takes no " +
                              'ClipboardItem or image on Domicile yet');
        }
        askNow('clipboard', 'write')(data, type);
      },
      readImage: unsupported("a page's clipboard.readImage"),
      writeImage: unsupported("a page's clipboard.writeImage"),
    },
    shell: {
      beep: tell('shell', 'beep'),
      openExternal: ask('shell', 'openExternal'),
      openPath: ask('shell', 'openPath'),
      showItemInFolder: tell('shell', 'showItemInFolder'),
      trashItem: ask('shell', 'trashItem'),
    },
  };
  // The page's electron module, as Electron's has it.
  const electron = Object.freeze({
    ...(preload === null ? forNode : {}),
    contextBridge,
    crashReporter,
    ipcRenderer,
    nativeImage,
    webFrame,
    webUtils,
  });
  // The globals and modules of Node's that Electron gives a sandboxed
  // preload.
  let nextImmediate = 1;
  const immediates = new Map();
  const immediate = new MessageChannel();
  immediate.port1.onmessage = ({ data }) => {
    const run = immediates.get(data);
    immediates.delete(data);
    run?.();
  };
  const setImmediate = (callback, ...args) => {
    if (typeof callback !== 'function') {
      throw new TypeError('setImmediate takes a function');
    }
    const id = nextImmediate++;
    immediates.set(id, () => callback(...args));
    immediate.port2.postMessage(id);
    return id;
  };
  const clearImmediate = (id) => { immediates.delete(id); };
  const timers = {
    clearImmediate,
    clearInterval: (id) => globalThis.clearInterval(id),
    clearTimeout: (id) => globalThis.clearTimeout(id),
    setImmediate,
    setInterval: (...args) => globalThis.setInterval(...args),
    setTimeout: (...args) => globalThis.setTimeout(...args),
  };
  // Node's older url functions, whose links may have no protocol or host.
  const LINK = new RegExp('^([a-z][a-z0-9+.-]*:)?' +
      '(?://(?:([^@/?#]*)@)?([^/?#]*))?([^?#]*)(\\?[^#]*)?(#.*)?$', 'is');
  const queryOf = (query) => {
    const read = Object.create(null);
    for (const [key, value] of new URLSearchParams(query)) {
      if (key in read) read[key] = [read[key], value].flat();
      else read[key] = value;
    }
    return read;
  };
  const url = {
    URL: globalThis.URL,
    URLSearchParams: globalThis.URLSearchParams,
    parse(link, withQuery = false, slashesDenoteHost = false) {
      const text = String(link).trim();
      const [, protocol = null, auth = null, host = null, path, search = null,
             hash = null] = LINK.exec(text);
      if (protocol === null && host !== null && !slashesDenoteHost) {
        // Without a protocol, two slashes are only the path's.
        const [, beyond] = /^([^?#]*)/.exec(text);
        return url.build({ pathname: beyond, search, hash }, withQuery);
      }
      const [, hostname = null, port = null] =
          /^(.*?)(?::([0-9]*))?$/.exec(host ?? '');
      return url.build({
        protocol: protocol && protocol.toLowerCase(),
        slashes: host === null ? null : true,
        auth: auth && decodeURIComponent(auth),
        host: host && host.toLowerCase(),
        port,
        hostname:
            host && hostname.toLowerCase().replace(/^\[|\]$/g, ''),
        pathname:
            path || (/^(https?|wss?|ftp):$/i.test(protocol) ? '/' : null),
        search,
        hash,
      }, withQuery);
    },
    format(link) {
      if (typeof link === 'string') return url.parse(link).href;
      if (link instanceof URL) return link.href;
      const { auth, hash, host, hostname, pathname, port, protocol, query,
              search, slashes } = link;
      const scheme = protocol ? protocol.replace(/:?$/, ':') : '';
      const at = host ?? (hostname
          ? `${hostname.includes(':') ? `[${hostname}]` : hostname}` +
              (port ? `:${port}` : '')
          : null);
      const who =
          auth ? `${encodeURIComponent(auth).replace('%3A', ':')}@` : '';
      const place =
          at !== null || slashes ? '//' + who + (at ?? '') : '';
      const path = place && pathname && !pathname.startsWith('/')
          ? `/${pathname}`
          : pathname ?? '';
      const asked = search ??
          (query !== null && typeof query === 'object'
              ? Object.entries(query)
                    .flatMap(([key, value]) => [value].flat().map((each) =>
                        `${encodeURIComponent(key)}=` +
                        encodeURIComponent(each ?? '')))
                    .join('&')
              : '');
      return scheme + place + path +
          (asked ? asked.replace(/^\??/, '?') : '') +
          (hash ? hash.replace(/^#?/, '#') : '');
    },
    resolve(from, to) {
      const resolved = new URL(to, new URL(from, 'relative://'));
      return resolved.protocol === 'relative:'
          ? resolved.pathname + resolved.search + resolved.hash
          : resolved.href;
    },
    // What parse answers with, from its parts.
    build(parts, withQuery) {
      const whole = {
        protocol: null, slashes: null, auth: null, host: null, port: null,
        hostname: null, ...parts,
      };
      const query = whole.search === null ? null : whole.search.slice(1);
      return {
        ...whole,
        query: withQuery ? queryOf(query ?? '') : query,
        path: whole.pathname === null && whole.search === null
            ? null
            : (whole.pathname ?? '') + (whole.search ?? ''),
        href: url.format(whole),
      };
    },
  };
  // Node's Buffer, as much as a preload uses: bytes to and from text, and
  // numbers in either byte order.
  const latin1 = (text, mask = 0xff) =>
      Uint8Array.from(text, (each) => each.charCodeAt(0) & mask);
  const toLatin1 = (bytes, mask = 0xff) => {
    let text = '';
    for (let at = 0; at < bytes.length; at++) {
      text += String.fromCharCode(bytes[at] & mask);
    }
    return text;
  };
  const base64 = {
    // Node reads either alphabet, skips what is in neither, and stops at the
    // padding.
    read: (text) => fromBase64(
        text.split('=')[0].replace(/-/g, '+').replace(/_/g, '/')
            .replace(/[^A-Za-z0-9+/]/g, '')
            // One digit past a group of four holds no whole byte.
            .replace(/^((?:.{4})*).$/, '$1')),
    write: toBase64,
  };
  const utf16 = {
    read(text) {
      const bytes = new Uint8Array(text.length * 2);
      for (let at = 0; at < text.length; at++) {
        bytes[at * 2] = text.charCodeAt(at) & 0xff;
        bytes[at * 2 + 1] = text.charCodeAt(at) >> 8;
      }
      return bytes;
    },
    write(bytes) {
      let text = '';
      for (let at = 0; at + 1 < bytes.length; at += 2) {
        text += String.fromCharCode(bytes[at] | bytes[at + 1] << 8);
      }
      return text;
    },
  };
  const utf8 = {
    read: (text) => new TextEncoder().encode(text),
    write: (bytes) =>
        new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes),
  };
  const hex = {
    // Node stops at the first pair that isn't hex.
    read: (text) => Uint8Array.from(
        /^(?:[0-9a-f]{2})*/i.exec(text)[0].match(/../g) ?? [],
        (pair) => Number.parseInt(pair, 16)),
    write: (bytes) => Array.from(
        bytes, (byte) => byte.toString(16).padStart(2, '0')).join(''),
  };
  const binary = { read: (text) => latin1(text), write: (b) => toLatin1(b) };
  const encodings = {
    ascii: { read: (text) => latin1(text), write: (b) => toLatin1(b, 0x7f) },
    base64,
    base64url: {
      read: base64.read,
      write: (bytes) => toBase64(bytes).replace(/\+/g, '-')
          .replace(/\//g, '_').replace(/=+$/, ''),
    },
    binary,
    hex,
    latin1: binary,
    'ucs-2': utf16,
    ucs2: utf16,
    'utf-16le': utf16,
    utf16le: utf16,
    'utf-8': utf8,
    utf8,
  };
  const encodingOf = (name = 'utf8') => {
    const found = encodings[String(name).toLowerCase()];
    if (found) return found;
    throw new TypeError(`Unknown encoding: ${name}`);
  };
  const Bytes = class Buffer extends Uint8Array {
    constructor(...args) {
      if (typeof args[0] === 'string') {
        throw new TypeError(
            'new Buffer(text) does not work on Domicile: use Buffer.from');
      }
      super(...args);
    }
    static from(value, encodingOrOffset, length) {
      if (typeof value === 'string') {
        return Bytes.over(encodingOf(encodingOrOffset).read(value));
      } else if (value instanceof ArrayBuffer ||
                 value instanceof globalThis.SharedArrayBuffer) {
        return new Bytes(value, encodingOrOffset, length);
      } else if (value?.type === 'Buffer' && Array.isArray(value.data)) {
        return super.from(value.data);
      } else if (value !== null && typeof value === 'object') {
        return super.from(value);
      } else {
        throw new TypeError(
            'Buffer.from takes text, bytes, an array or an ArrayBuffer');
      }
    }
    // A Buffer on `bytes`' own memory.
    static over(bytes) {
      return new Bytes(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    }
    static alloc(size, fill, encoding) {
      const made = new Bytes(size);
      return fill === undefined ? made : made.fill(fill, encoding);
    }
    static allocUnsafe(size) {
      return new Bytes(size);
    }
    static byteLength(value, encoding) {
      return typeof value === 'string'
          ? encodingOf(encoding).read(value).length
          : value.byteLength;
    }
    static compare(left, right) {
      const shorter = Math.min(left.length, right.length);
      for (let at = 0; at < shorter; at++) {
        if (left[at] !== right[at]) return left[at] < right[at] ? -1 : 1;
      }
      return Math.sign(left.length - right.length);
    }
    static concat(list, total) {
      const length =
          total ?? list.reduce((sum, each) => sum + each.length, 0);
      const joined = new Bytes(length);
      let at = 0;
      for (const each of list) {
        const fits = each.subarray(0, length - at);
        joined.set(fits, at);
        at += fits.length;
      }
      return joined;
    }
    static isBuffer(value) {
      return value instanceof Bytes;
    }
    static isEncoding(name) {
      return String(name).toLowerCase() in encodings;
    }
    compare(other) {
      return Bytes.compare(this, other);
    }
    copy(target, targetStart = 0, start = 0, end = this.length) {
      const fits = this.subarray(
          start, Math.min(end, start + target.length - targetStart));
      target.set(fits, targetStart);
      return fits.length;
    }
    equals(other) {
      return Bytes.compare(this, other) === 0;
    }
    // Node's also fill with text or bytes, over and over.
    fill(value, ...rest) {
      if (typeof value === 'number') return super.fill(value, ...rest);
      const encoding = rest.find((each) => typeof each === 'string');
      const [start = 0, end = this.length] =
          rest.filter((each) => typeof each === 'number');
      const bytes =
          typeof value === 'string' ? Bytes.from(value, encoding) : value;
      for (let at = start; at < end; at++) {
        this[at] = bytes.length === 0 ? 0 : bytes[(at - start) % bytes.length];
      }
      return this;
    }
    includes(value, from, encoding) {
      return this.indexOf(value, from, encoding) !== -1;
    }
    indexOf(value, from = 0, encoding = 'utf8') {
      if (typeof value === 'number') return super.indexOf(value & 0xff, from);
      const bytes =
          typeof value === 'string' ? Bytes.from(value, encoding) : value;
      const first = from < 0 ? Math.max(0, this.length + from) : from;
      for (let at = first; at <= this.length - bytes.length; at++) {
        if (bytes.every((byte, offset) => this[at + offset] === byte)) {
          return at;
        }
      }
      return -1;
    }
    // Shares the bytes, as Node's does.
    slice(start, end) {
      return this.subarray(start, end);
    }
    toJSON() {
      return { type: 'Buffer', data: Array.from(this) };
    }
    toString(encoding, start = 0, end = this.length) {
      return encodingOf(encoding).write(this.subarray(start, end));
    }
    write(text, ...rest) {
      const encoding = rest.find((each) => typeof each === 'string');
      const [offset = 0, length = this.length - offset] =
          rest.filter((each) => typeof each === 'number');
      return Bytes.from(text, encoding).copy(
          this, offset, 0, Math.min(length, this.length - offset));
    }
  };
  // Node's name for each number, DataView's, its bytes and its range.
  for (const [name, kind, size, least, most] of [
    ['UInt8', 'Uint8', 1, 0, 0xff],
    ['Int8', 'Int8', 1, -0x80, 0x7f],
    ['UInt16', 'Uint16', 2, 0, 0xffff],
    ['Int16', 'Int16', 2, -0x8000, 0x7fff],
    ['UInt32', 'Uint32', 4, 0, 0xffffffff],
    ['Int32', 'Int32', 4, -0x80000000, 0x7fffffff],
    ['BigUInt64', 'BigUint64', 8, 0n, 2n ** 64n - 1n],
    ['BigInt64', 'BigInt64', 8, -(2n ** 63n), 2n ** 63n - 1n],
    ['Float', 'Float32', 4, -Infinity, Infinity],
    ['Double', 'Float64', 8, -Infinity, Infinity],
  ]) {
    for (const order of size === 1 ? [''] : ['LE', 'BE']) {
      const little = order === 'LE';
      const viewOf = (bytes) =>
          new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const read = function (offset = 0) {
        return viewOf(this)[`get${kind}`](offset, little);
      };
      const write = function (value, offset = 0) {
        if (value < least || value > most) {
          throw new RangeError(
              `write${name}${order} takes ${least} to ${most}: ${value}`);
        }
        viewOf(this)[`set${kind}`](offset, value, little);
        return offset + size;
      };
      // Node has each unsigned one as UInt and as Uint.
      for (const spelled of new Set([name, name.replace('UInt', 'Uint')])) {
        Bytes.prototype[`read${spelled}${order}`] = read;
        Bytes.prototype[`write${spelled}${order}`] = write;
      }
    }
  }
  const modules = new Map([
    ['electron', electron],
    ['electron/common', electron],
    ['electron/renderer', electron],
    ['events', EventEmitter],
    ['timers', timers],
    ['url', url],
  ]);
  const require = (name) => {
    const found = modules.get(String(name).replace(/^node:/, ''));
    if (found) return found;
    throw new Error(
      `Cannot find module '${name}': a sandboxed preload can require only ` +
      'electron, events, timers and url');
  };
  // This renderer's CPU since the last call, as a share of the whole
  // machine's, which is 0 the first time. Linux counts no idle wakeups.
  let lastCpu;
  const cpuUsage = () => {
    const now = globalThis.performance.now() / 1000;
    const cumulativeCPUUsage = native.cpuSeconds();
    const percentCPUUsage = lastCpu === undefined || now === lastCpu.now
        ? 0
        : 100 * (cumulativeCPUUsage - lastCpu.used) / (now - lastCpu.now) /
            globalThis.navigator.hardwareConcurrency;
    lastCpu = { now, used: cumulativeCPUUsage };
    return { cumulativeCPUUsage, idleWakeupsPerSecond: 0, percentCPUUsage };
  };
  // An EventEmitter, as Electron's is, which tells the preload of the
  // document's progress: Slack's sets up its window on document-start.
  const process = emitter({
    platform: 'linux',
    type: 'renderer',
    sandboxed: true,
    contextIsolated: true,
    // A preload runs only in a window's main frame on Domicile. Claude's
    // preloads set up nothing of theirs without this.
    isMainFrame: true,
    env: {},
    // The renderer's program, then what the window asked for: an app looks
    // there for the switches it gave webPreferences.additionalArguments.
    argv: [...facts.argv],
    execPath: facts.argv[0],
    arch: facts.arch,
    versions: { chrome: facts.chromeVersion, electron: facts.electronVersion },
    resourcesPath: facts.resourcesPath,
    // Electron's id for this world's context, unique to it.
    contextId: facts.contextId,
    crash: unsupported('process.crash'),
    hang: unsupported('process.hang'),
    getBlinkMemoryInfo: unsupported('process.getBlinkMemoryInfo'),
    getCPUUsage: cpuUsage,
    getCreationTime: unsupported('process.getCreationTime'),
    // In kilobytes.
    getHeapStatistics() {
      const [totalHeapSize, totalHeapSizeExecutable, totalPhysicalSize,
             totalAvailableSize, usedHeapSize, heapSizeLimit, mallocedMemory,
             peakMallocedMemory, doesZapGarbage] = native.heapStatistics();
      return {
        totalHeapSize, totalHeapSizeExecutable, totalPhysicalSize,
        totalAvailableSize, usedHeapSize, heapSizeLimit, mallocedMemory,
        peakMallocedMemory, doesZapGarbage,
      };
    },
    getProcessMemoryInfo: unsupported('process.getProcessMemoryInfo'),
    getSystemMemoryInfo: unsupported('process.getSystemMemoryInfo'),
    getSystemVersion: () => native.systemVersion(),
    setFdLimit: unsupported('process.setFdLimit'),
    takeHeapSnapshot: unsupported('process.takeHeapSnapshot'),
  });
  const emit = (channel, event, args) => {
    ipcRenderer.emit(channel, event, ...args);
  };
  const calls = {
    electron,
    // For Node's require of the preload, which runs it after this.
    preloadFailed,
    // The document's DOMContentLoaded has been dispatched.
    documentEnd() {
      process.emit('document-end');
    },
    deliver(channel, json) {
      emit(channel, { sender: ipcRenderer, senderId: 0, ports: [] },
           fromWire(json));
    },
    deliverPost(channel, json, joined) {
      const given = take(joined === '' ? [] : joined.split(','));
      emit(channel, { sender: ipcRenderer, senderId: 0, ports: given },
           [fromWire(json)]);
    },
    toPort(name, json) {
      const port = ports.get(name);
      if (!port) return;
      const [, [data, names]] = JSON.parse(json)[VALUE];
      const given = take(names);
      port.postMessage(fromWire(JSON.stringify(data), given), given);
    },
    closePort(name) {
      const port = ports.get(name);
      if (port) {
        ports.delete(name);
        port.close();
      }
    },
    settle(id, ok, answer) {
      const waiting = answers.get(id);
      if (!waiting) return;
      answers.delete(id);
      if (ok) {
        waiting.resolve(fromWire(answer));
      } else {
        waiting.reject(answer);
      }
    },
  };
  // Before the preload, whose first scripts are answered while it runs.
  native.ready(calls);
  const module = { exports: {} };
  if (preload !== null) {
    try {
      preload.call(globalThis, require, process, module, module.exports,
                   globalThis, setImmediate, clearImmediate, Bytes);
    } catch (error) {
      preloadFailed(error);
      report(error);
    }
  }
  // Electron says loaded once its preloads ran, and document-start as the
  // document starts, which is when this runs.
  process.emit('loaded');
  process.emit('document-start');
  return calls;
})
)JS";

// The preload, as a function of Node's module arguments. The newline before
// the close keeps a last-line comment from swallowing it.
std::string Wrapped(const std::string& source) {
  return base::StrCat(
      {"(function (require, process, module, exports, global, setImmediate, "
       "clearImmediate, Buffer) {",
       source, "\n})"});
}

v8::Isolate* IsolateOf(blink::WebLocalFrame& frame) {
  return frame.GetAgentGroupScheduler()->Isolate();
}

// `done` for a caller that wants only what the scripts gave.
base::OnceCallback<void(std::optional<base::Value>, base::TimeTicks)>
ResultOnly(base::OnceCallback<void(std::optional<base::Value>)> done) {
  return base::BindOnce(
      [](base::OnceCallback<void(std::optional<base::Value>)> done,
         std::optional<base::Value> result,
         base::TimeTicks) { std::move(done).Run(std::move(result)); },
      std::move(done));
}

}  // namespace

// static
void ElectronPreload::Attach(content::RenderFrame* frame) {
  if (frame->IsMainFrame()) {
    new ElectronPreload(frame);
  }
}

ElectronPreload::ElectronPreload(content::RenderFrame* frame)
    : content::RenderFrameObserver(frame),
      content::RenderFrameObserverTracker<ElectronPreload>(frame),
      routing_id_(NextRoutingId()) {
  frame->GetAssociatedInterfaceRegistry()->AddInterface<mojom::ElectronFrame>(
      base::BindRepeating(&ElectronPreload::Bind, weak_factory_.GetWeakPtr()));
}

ElectronPreload::~ElectronPreload() = default;

void ElectronPreload::Bind(
    mojo::PendingAssociatedReceiver<mojom::ElectronFrame> receiver) {
  // The browser asks again for each navigation.
  receiver_.reset();
  receiver_.Bind(std::move(receiver));
}

void ElectronPreload::ReadyToCommitNavigation(
    blink::WebDocumentLoader* document_loader) {
  ++document_;
  bootstrap_.Reset();
  host_.reset();
  to_run_.reset();
  if (next_.has_value()) {
    host_.Bind(std::move(next_->host));
    to_run_ = std::move(next_->preload);
    next_.reset();
  }
}

// static
bool ElectronPreload::RunAtDocumentStart(content::RenderFrame* frame) {
  ElectronPreload* self = Get(frame);
  if (!self || !self->to_run_.has_value()) {
    return true;
  }
  ToRun preload = std::move(*self->to_run_);
  self->to_run_.reset();
  return self->Run(std::move(preload));
}

// static
bool ElectronPreload::RunAtDocumentEnd(content::RenderFrame* frame) {
  ElectronPreload* self = Get(frame);
  if (!self || self->bootstrap_.IsEmpty()) {
    // No preload ran in this document, so nothing listens.
    return true;
  }
  v8::Isolate* isolate = IsolateOf(*frame->GetWebFrame());
  v8::HandleScope handle_scope(isolate);
  // A listener is the app's script, and may end the frame, this with it.
  base::WeakPtr<ElectronPreload> alive = self->weak_factory_.GetWeakPtr();
  self->Call("documentEnd", {});
  return !!alive;
}

void ElectronPreload::WillReleaseScriptContext(v8::Local<v8::Context> context,
                                               int32_t world_id) {
  // Node ends with its document, while its context is still whole.
  if (node_ && node_->RunsIn(context)) {
    node_.reset();
  }
}

void ElectronPreload::OnDestruct() {
  delete this;
}

void ElectronPreload::Preload(
    const std::string& source,
    bool context_isolation,
    const std::vector<std::string>& arguments,
    mojom::ElectronAppFactsPtr app,
    mojom::ElectronNodePtr node,
    mojo::PendingAssociatedRemote<mojom::ElectronFrameHost> host) {
  next_ = Next{.preload = {.source = source,
                           .context_isolation = context_isolation,
                           .arguments = arguments,
                           .app = std::move(app),
                           .node = std::move(node)},
               .host = std::move(host)};
}

void ElectronPreload::Deliver(const std::string& channel,
                              const std::string& args_json) {
  if (bootstrap_.IsEmpty()) {
    // No preload ran in this document, so nothing listens.
    return;
  }
  v8::Isolate* isolate = IsolateOf(*render_frame()->GetWebFrame());
  v8::HandleScope handle_scope(isolate);
  v8::Local<v8::Value> argv[] = {gin::StringToV8(isolate, channel),
                                 gin::StringToV8(isolate, args_json)};
  Call("deliver", argv);
}

void ElectronPreload::DeliverPost(const std::string& channel,
                                  const std::string& message_json,
                                  const std::vector<std::string>& ports) {
  if (bootstrap_.IsEmpty()) {
    return;
  }
  v8::Isolate* isolate = IsolateOf(*render_frame()->GetWebFrame());
  v8::HandleScope handle_scope(isolate);
  v8::Local<v8::Value> argv[] = {
      gin::StringToV8(isolate, channel), gin::StringToV8(isolate, message_json),
      // Port names are letters and digits, so a
      // comma joins them, without a context.
      gin::StringToV8(isolate, base::JoinString(ports, ","))};
  Call("deliverPost", argv);
}

void ElectronPreload::DeliverToPort(const std::string& port,
                                    const std::string& data_json) {
  if (bootstrap_.IsEmpty()) {
    return;
  }
  v8::Isolate* isolate = IsolateOf(*render_frame()->GetWebFrame());
  v8::HandleScope handle_scope(isolate);
  v8::Local<v8::Value> argv[] = {gin::StringToV8(isolate, port),
                                 gin::StringToV8(isolate, data_json)};
  Call("toPort", argv);
}

void ElectronPreload::ClosePort(const std::string& port) {
  if (bootstrap_.IsEmpty()) {
    return;
  }
  v8::Isolate* isolate = IsolateOf(*render_frame()->GetWebFrame());
  v8::HandleScope handle_scope(isolate);
  v8::Local<v8::Value> argv[] = {gin::StringToV8(isolate, port)};
  Call("closePort", argv);
}

void ElectronPreload::ExecuteJavaScript(const std::string& code,
                                        bool user_gesture,
                                        ExecuteJavaScriptCallback callback) {
  // In the page's own world, as Electron runs it, with a promise awaited.
  // Blink drops the callback when the document goes first; the app hears
  // no result then, rather than waiting forever.
  const blink::WebScriptSource source(blink::WebString::FromUtf8(code));
  RunScripts(kElectronMainWorldNumber, base::span_from_ref(source),
             user_gesture, blink::mojom::EvaluationTiming::kAsynchronous,
             ResultOnly(std::move(callback)));
}

void ElectronPreload::InsertCSS(const std::string& css,
                                bool user,
                                InsertCSSCallback callback) {
  const blink::WebStyleSheetKey key =
      render_frame()->GetWebFrame()->GetDocument().InsertStyleSheet(
          blink::WebString::FromUtf8(css), /*key=*/nullptr, CssOriginOf(user));
  std::move(callback).Run(key.Utf8());
}

void ElectronPreload::RemoveInsertedCSS(const std::string& key, bool user) {
  render_frame()->GetWebFrame()->GetDocument().RemoveInsertedStyleSheet(
      blink::WebString::FromUtf8(key), CssOriginOf(user));
}

void ElectronPreload::ExecuteJavaScriptInWorld(
    int32_t world,
    std::vector<mojom::ElectronScriptPtr> scripts,
    bool user_gesture,
    ExecuteJavaScriptInWorldCallback callback) {
  std::vector<blink::WebScriptSource> sources;
  for (const mojom::ElectronScriptPtr& script : scripts) {
    sources.emplace_back(blink::WebString::FromUtf8(script->code),
                         GURL(script->url));
  }
  // As ExecuteJavaScript, in the world the app numbered.
  RunScripts(world, sources, user_gesture,
             blink::mojom::EvaluationTiming::kAsynchronous,
             ResultOnly(std::move(callback)));
}

void ElectronPreload::RunScripts(
    int32_t world,
    base::span<const blink::WebScriptSource> sources,
    bool user_gesture,
    blink::mojom::EvaluationTiming timing,
    ScriptsDone done) {
  render_frame()->GetWebFrame()->RequestExecuteScript(
      BlinkWorldOf(world), sources,
      user_gesture ? blink::mojom::UserActivationOption::kActivate
                   : blink::mojom::UserActivationOption::kDoNotActivate,
      timing, blink::mojom::LoadEventBlockingOption::kDoNotBlock,
      mojo::WrapCallbackWithDefaultInvokeIfNotRun(
          std::move(done), std::optional<base::Value>(), base::TimeTicks()),
      blink::BackForwardCacheAware::kAllow,
      blink::mojom::WantResultOption::kWantResultUndefinedIsNone,
      blink::mojom::PromiseResultOption::kAwait, blink::WebString());
}

v8::Local<v8::Context> ElectronPreload::WorldContext(v8::Isolate* isolate) {
  blink::WebLocalFrame& frame = *render_frame()->GetWebFrame();
  return world_ == blink::kMainDOMWorldId
             ? frame.MainWorldScriptContext()
             : frame.GetScriptContextFromWorldId(isolate, world_);
}

bool ElectronPreload::Run(ToRun to_run) {
  blink::WebLocalFrame& frame = *render_frame()->GetWebFrame();
  v8::Isolate* isolate = IsolateOf(frame);
  v8::HandleScope handle_scope(isolate);
  const bool isolated = to_run.node ? to_run.node->context_isolation
                                    : to_run.context_isolation;
  world_ = isolated ? kElectronPreloadWorld : blink::kMainDOMWorldId;
  // Runs `source` in the preload's world.
  const auto execute = [&](const std::string& source, const char* url) {
    const blink::WebScriptSource script(blink::WebString::FromUtf8(source),
                                        GURL(url));
    return isolated ? frame.ExecuteScriptInIsolatedWorldAndReturnValue(
                          kElectronPreloadWorld, script,
                          blink::BackForwardCacheAware::kAllow)
                    : frame.ExecuteScriptAndReturnValue(script);
  };
  v8::Local<v8::Value> bootstrap =
      execute(kBootstrap, "domicile-electron:///bootstrap.js");
  if (!isolated && bootstrap.IsEmpty()) {
    // A sandboxing Content-Security-Policy or the site's JavaScript setting
    // stops everything in the page's own world, the preload with it.
    LOG(WARNING) << "domicile: an Electron window's page may not run script, "
                    "so it has no preload and no Node.js.";
    return true;
  }
  // The bootstrap is ours, so its failing is the engine's bug.
  CHECK(!bootstrap.IsEmpty() && bootstrap->IsFunction())
      << "domicile: the Electron preload's bootstrap did not compile";
  // With Node, Node's require loads the preload from its file.
  v8::Local<v8::Value> preload = v8::Null(isolate);
  if (!to_run.node) {
    preload =
        execute(Wrapped(to_run.source), "domicile-electron:///preload.js");
  }
  if (!to_run.node && (preload.IsEmpty() || !preload->IsFunction())) {
    // The app's bug. Blink already put the syntax error on the console.
    LOG(ERROR) << "domicile: an Electron window's preload did not compile; "
                  "the page runs without it.";
    frame.AddMessageToConsole(blink::WebConsoleMessage(
        blink::mojom::ConsoleMessageLevel::kError,
        blink::WebString::FromUtf8(
            "Unable to load preload script: it did not compile.")));
    if (host_.is_bound()) {
      host_->PreloadFailed("SyntaxError",
                           "Unable to load preload script: it did not compile.",
                           std::string());
    }
    return true;
  }
  v8::Local<v8::Context> world = WorldContext(isolate);
  v8::Context::Scope scope(world);
  v8::Local<v8::Object> natives = v8::Object::New(isolate);
  const auto add = [&](const char* name, v8::FunctionCallback callback) {
    natives
        ->CreateDataProperty(
            world, gin::StringToSymbol(isolate, name),
            v8::Function::New(world, callback).ToLocalChecked())
        .Check();
  };
  add("send", &ElectronPreload::Send);
  add("invoke", &ElectronPreload::Invoke);
  add("expose", &ElectronPreload::Expose);
  add("functionOfPage", &ElectronPreload::FunctionOfPage);
  add("sendSync", &ElectronPreload::SendSync);
  add("post", &ElectronPreload::Post);
  add("portPost", &ElectronPreload::PortPost);
  add("portClose", &ElectronPreload::PortClose);
  add("preloadFailed", &ElectronPreload::PreloadFailed);
  add("ready", &ElectronPreload::Ready);
  add("insertCSS", &ElectronPreload::InsertCss);
  add("removeInsertedCSS", &ElectronPreload::RemoveInsertedCss);
  add("zoomLevel", &ElectronPreload::ZoomLevel);
  add("setZoomLevel", &ElectronPreload::SetZoomLevel);
  add("setPageScaleLimits", &ElectronPreload::SetPageScaleLimits);
  add("executeJavaScript", &ElectronPreload::RunPreloadScripts);
  add("getPathForFile", &ElectronPreload::GetPathForFile);
  add("cpuSeconds", &ElectronPreload::CpuSeconds);
  add("heapStatistics", &ElectronPreload::HeapStatistics);
  add("systemVersion", &ElectronPreload::SystemVersion);
  // What the renderer knows of itself and this frame, for process and
  // webFrame.
  v8::Local<v8::Object> facts = v8::Object::New(isolate);
  const auto fact = [&](const char* name, v8::Local<v8::Value> value) {
    facts->CreateDataProperty(world, gin::StringToSymbol(isolate, name), value)
        .Check();
  };
  std::vector<v8::Local<v8::Value>> process_argv = {gin::StringToV8(
      isolate, base::CommandLine::ForCurrentProcess()->GetProgram().value())};
  for (const std::string& argument : to_run.arguments) {
    process_argv.push_back(gin::StringToV8(isolate, argument));
  }
  fact("argv",
       v8::Array::New(isolate, process_argv.data(), process_argv.size()));
  fact("arch", gin::StringToV8(isolate, kArch));
  fact("chromeVersion",
       gin::StringToV8(isolate, std::string(version_info::GetVersionNumber())));
  fact("frameToken",
       gin::StringToV8(isolate, frame.GetLocalFrameToken().ToString()));
  fact("routingId", v8::Integer::New(isolate, routing_id_));
  // Made here, as crypto.randomUUID is for secure pages only.
  fact("contextId",
       gin::StringToV8(isolate,
                       base::Uuid::GenerateRandomV4().AsLowercaseString()));
  fact("electronVersion",
       gin::StringToV8(isolate, to_run.app->electron_version));
  fact("resourcesPath", gin::StringToV8(isolate, to_run.app->resources_path));
  v8::Local<v8::Value> argv[] = {natives, preload,
                                 v8::Boolean::New(isolate, isolated), facts};
  v8::Local<v8::Value> made;
  // The preload is the app's script, and may end the frame, this with it.
  base::WeakPtr<ElectronPreload> alive = weak_factory_.GetWeakPtr();
  const bool ran = frame
                       .CallFunctionEvenIfScriptDisabled(
                           bootstrap.As<v8::Function>(), v8::Undefined(isolate),
                           static_cast<int>(std::size(argv)), argv)
                       .ToLocal(&made);
  if (!alive) {
    return false;
  }
  if (!ran || !made->IsObject()) {
    // Only a frame torn down in the middle gets here.
    LOG(ERROR) << "domicile: an Electron window's preload stopped before it "
                  "finished starting.";
    return true;
  }
  v8::Local<v8::Object> calls = made.As<v8::Object>();
  if (to_run.node) {
    v8::Local<v8::Value> electron;
    CHECK(calls->Get(world, gin::StringToSymbol(isolate, "electron"))
              .ToLocal(&electron) &&
          electron->IsObject())
        << "domicile: the Electron preload's bootstrap has no electron";
    v8::Local<v8::Value> preload_failed =
        calls->Get(world, gin::StringToSymbol(isolate, "preloadFailed"))
            .ToLocalChecked();
    // Node runs the app's preload, which may end the frame, this with it.
    std::unique_ptr<ElectronNodeEnvironment> node =
        ElectronNodeEnvironment::Start(isolate, world, *to_run.app,
                                       *to_run.node, to_run.arguments,
                                       electron.As<v8::Object>(),
                                       preload_failed.As<v8::Function>());
    if (!alive) {
      return false;
    }
    node_ = std::move(node);
  }
  return true;
}

void ElectronPreload::Call(const char* name,
                           base::span<v8::Local<v8::Value>> argv) {
  blink::WebLocalFrame& frame = *render_frame()->GetWebFrame();
  v8::Isolate* isolate = IsolateOf(frame);
  v8::Local<v8::Context> world = WorldContext(isolate);
  v8::Context::Scope scope(world);
  v8::Local<v8::Value> function =
      bootstrap_.Get(isolate)
          ->Get(world, gin::StringToSymbol(isolate, name))
          .ToLocalChecked();
  // What a listener throws, the bootstrap already reported.
  std::ignore = frame.CallFunctionEvenIfScriptDisabled(
      function.As<v8::Function>(), v8::Undefined(isolate),
      static_cast<int>(argv.size()), argv.data());
}

void ElectronPreload::Answered(uint64_t document,
                               double id,
                               bool ok,
                               const std::string& answer) {
  if (document != document_ || bootstrap_.IsEmpty()) {
    return;
  }
  blink::WebLocalFrame& frame = *render_frame()->GetWebFrame();
  v8::Isolate* isolate = IsolateOf(frame);
  v8::HandleScope handle_scope(isolate);
  v8::Local<v8::Value> argv[] = {v8::Number::New(isolate, id),
                                 v8::Boolean::New(isolate, ok),
                                 gin::StringToV8(isolate, answer)};
  Call("settle", argv);
}

void ElectronPreload::ScriptsRan(uint64_t document,
                                 double id,
                                 std::optional<base::Value> result,
                                 base::TimeTicks started) {
  if (started.is_null()) {
    // As a task: a document that goes answers its scripts as it is torn down,
    // when none may run.
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE,
        base::BindOnce(&ElectronPreload::Answered, weak_factory_.GetWeakPtr(),
                       document, id, false,
                       "the page went before the script gave anything"));
    return;
  }
  // At once, so what the preload awaits runs before the page's own scripts.
  std::optional<std::string> json;
  if (result.has_value()) {
    // Undefined comes as a none value, which JSON writes as null.
    json = base::WriteJson(*result);
  }
  // Blink keeps what a script threw for the page's console.
  Answered(document, id, json.has_value(),
           json.value_or("the script threw, or gave what can't be carried "
                         "back; the page's console says which"));
}

// static
ElectronPreload* ElectronPreload::Of(v8::Isolate* isolate) {
  blink::WebLocalFrame* frame =
      blink::WebLocalFrame::FrameForContext(isolate->GetCurrentContext());
  content::RenderFrame* render_frame =
      frame ? content::RenderFrame::FromWebFrame(frame) : nullptr;
  return render_frame ? Get(render_frame) : nullptr;
}

// static
void ElectronPreload::Send(const v8::FunctionCallbackInfo<v8::Value>& info) {
  v8::Isolate* isolate = info.GetIsolate();
  ElectronPreload* self = Of(isolate);
  std::string channel;
  std::string args_json;
  // The bootstrap is the only caller, and it passes two strings.
  CHECK(gin::ConvertFromV8(isolate, info[0], &channel) &&
        gin::ConvertFromV8(isolate, info[1], &args_json));
  if (self == nullptr || !self->host_.is_bound()) {
    isolate->ThrowException(v8::Exception::Error(gin::StringToV8(
        isolate, "this window's app is gone, so ipcRenderer sends nothing")));
    return;
  }
  self->host_->Send(channel, args_json);
}

// static
void ElectronPreload::Invoke(const v8::FunctionCallbackInfo<v8::Value>& info) {
  v8::Isolate* isolate = info.GetIsolate();
  ElectronPreload* self = Of(isolate);
  std::string channel;
  std::string args_json;
  // The bootstrap is the only caller: a number and two strings.
  CHECK(info[0]->IsNumber() && gin::ConvertFromV8(isolate, info[1], &channel) &&
        gin::ConvertFromV8(isolate, info[2], &args_json));
  const double id = info[0].As<v8::Number>()->Value();
  if (self == nullptr || !self->host_.is_bound()) {
    isolate->ThrowException(v8::Exception::Error(gin::StringToV8(
        isolate, "this window's app is gone, so ipcRenderer.invoke fails")));
    return;
  }
  self->host_->Invoke(
      channel, args_json,
      base::BindOnce(&ElectronPreload::Answered,
                     self->weak_factory_.GetWeakPtr(), self->document_, id));
}

// static
void ElectronPreload::SendSync(
    const v8::FunctionCallbackInfo<v8::Value>& info) {
  v8::Isolate* isolate = info.GetIsolate();
  ElectronPreload* self = Of(isolate);
  std::string channel;
  std::string args_json;
  CHECK(gin::ConvertFromV8(isolate, info[0], &channel) &&
        gin::ConvertFromV8(isolate, info[1], &args_json));
  bool ok = false;
  std::string answer;
  if (self == nullptr || !self->host_.is_bound() ||
      !self->host_->SendSync(channel, args_json, &ok, &answer)) {
    answer = "this window's app is gone";
  }
  if (!ok) {
    isolate->ThrowException(v8::Exception::Error(gin::StringToV8(
        isolate, base::StrCat({"Error sending synchronous message '", channel,
                               "': ", answer}))));
    return;
  }
  info.GetReturnValue().Set(gin::StringToV8(isolate, answer));
}

// static
void ElectronPreload::Post(const v8::FunctionCallbackInfo<v8::Value>& info) {
  v8::Isolate* isolate = info.GetIsolate();
  ElectronPreload* self = Of(isolate);
  std::string channel;
  std::string message_json;
  std::vector<std::string> ports;
  // The bootstrap is the only caller: two strings and the ports' names.
  CHECK(gin::ConvertFromV8(isolate, info[0], &channel) &&
        gin::ConvertFromV8(isolate, info[1], &message_json) &&
        gin::ConvertFromV8(isolate, info[2], &ports));
  if (self == nullptr || !self->host_.is_bound()) {
    isolate->ThrowException(v8::Exception::Error(gin::StringToV8(
        isolate, "this window's app is gone, so ipcRenderer sends nothing")));
    return;
  }
  self->host_->Post(channel, message_json, ports);
}

// static
void ElectronPreload::PortPost(
    const v8::FunctionCallbackInfo<v8::Value>& info) {
  v8::Isolate* isolate = info.GetIsolate();
  ElectronPreload* self = Of(isolate);
  std::string port;
  std::string data_json;
  CHECK(gin::ConvertFromV8(isolate, info[0], &port) &&
        gin::ConvertFromV8(isolate, info[1], &data_json));
  // A port whose app is gone takes messages nowhere, as a closed one does.
  if (self != nullptr && self->host_.is_bound()) {
    self->host_->PostToPort(port, data_json);
  }
}

// static
void ElectronPreload::PortClose(
    const v8::FunctionCallbackInfo<v8::Value>& info) {
  v8::Isolate* isolate = info.GetIsolate();
  ElectronPreload* self = Of(isolate);
  std::string port;
  CHECK(gin::ConvertFromV8(isolate, info[0], &port));
  if (self != nullptr && self->host_.is_bound()) {
    self->host_->PortClosed(port);
  }
}

// static
void ElectronPreload::PreloadFailed(
    const v8::FunctionCallbackInfo<v8::Value>& info) {
  v8::Isolate* isolate = info.GetIsolate();
  ElectronPreload* self = Of(isolate);
  std::string name;
  std::string message;
  std::string stack;
  // The bootstrap is the only caller, and it passes three strings.
  CHECK(gin::ConvertFromV8(isolate, info[0], &name) &&
        gin::ConvertFromV8(isolate, info[1], &message) &&
        gin::ConvertFromV8(isolate, info[2], &stack));
  // With the app gone, nobody hears it; the console still does.
  if (self != nullptr && self->host_.is_bound()) {
    self->host_->PreloadFailed(name, message, stack);
  }
}

// static
void ElectronPreload::Ready(const v8::FunctionCallbackInfo<v8::Value>& info) {
  v8::Isolate* isolate = info.GetIsolate();
  // The bootstrap is ours, so a call missing from it is the engine's bug.
  CHECK(info[0]->IsObject());
  v8::Local<v8::Object> calls = info[0].As<v8::Object>();
  for (const char* name : {"deliver", "deliverPost", "toPort", "closePort",
                           "settle", "documentEnd", "preloadFailed"}) {
    v8::Local<v8::Value> call;
    CHECK(calls
              ->Get(isolate->GetCurrentContext(),
                    gin::StringToSymbol(isolate, name))
              .ToLocal(&call) &&
          call->IsFunction())
        << "domicile: the Electron preload's bootstrap has no " << name;
  }
  if (ElectronPreload* self = Of(isolate)) {
    self->bootstrap_.Reset(isolate, calls);
  }
}

// static
void ElectronPreload::InsertCss(
    const v8::FunctionCallbackInfo<v8::Value>& info) {
  v8::Isolate* isolate = info.GetIsolate();
  ElectronPreload* self = Of(isolate);
  std::string css;
  // The bootstrap is the only caller: the CSS, and whether it is the user's.
  CHECK(gin::ConvertFromV8(isolate, info[0], &css) && info[1]->IsBoolean());
  if (self == nullptr) {
    isolate->ThrowException(v8::Exception::Error(gin::StringToV8(
        isolate, "this window's page is gone, so webFrame.insertCSS fails")));
    return;
  }
  const blink::WebStyleSheetKey key =
      self->render_frame()->GetWebFrame()->GetDocument().InsertStyleSheet(
          blink::WebString::FromUtf8(css), /*key=*/nullptr,
          info[1].As<v8::Boolean>()->Value() ? blink::WebCssOrigin::kUser
                                             : blink::WebCssOrigin::kAuthor);
  info.GetReturnValue().Set(gin::StringToV8(isolate, key.Utf8()));
}

// static
void ElectronPreload::RemoveInsertedCss(
    const v8::FunctionCallbackInfo<v8::Value>& info) {
  v8::Isolate* isolate = info.GetIsolate();
  ElectronPreload* self = Of(isolate);
  std::string key;
  CHECK(gin::ConvertFromV8(isolate, info[0], &key) && info[1]->IsBoolean());
  // A page that went took its style sheets with it.
  if (self == nullptr) {
    return;
  }
  self->render_frame()->GetWebFrame()->GetDocument().RemoveInsertedStyleSheet(
      blink::WebString::FromUtf8(key), info[1].As<v8::Boolean>()->Value()
                                           ? blink::WebCssOrigin::kUser
                                           : blink::WebCssOrigin::kAuthor);
}

// static
void ElectronPreload::ZoomLevel(
    const v8::FunctionCallbackInfo<v8::Value>& info) {
  v8::Isolate* isolate = info.GetIsolate();
  ElectronPreload* self = Of(isolate);
  blink::WebFrameWidget* widget =
      self ? self->render_frame()->GetWebFrame()->FrameWidget() : nullptr;
  if (widget == nullptr) {
    isolate->ThrowException(v8::Exception::Error(gin::StringToV8(
        isolate, "this window's page is gone, so it has no zoom")));
    return;
  }
  info.GetReturnValue().Set(v8::Number::New(isolate, widget->GetZoomLevel()));
}

// static
void ElectronPreload::SetZoomLevel(
    const v8::FunctionCallbackInfo<v8::Value>& info) {
  v8::Isolate* isolate = info.GetIsolate();
  ElectronPreload* self = Of(isolate);
  double level = 0;
  // The bootstrap passes a number.
  CHECK(gin::ConvertFromV8(isolate, info[0], &level));
  blink::WebFrameWidget* widget =
      self ? self->render_frame()->GetWebFrame()->FrameWidget() : nullptr;
  if (widget == nullptr || !self->host_.is_bound()) {
    isolate->ThrowException(v8::Exception::Error(gin::StringToV8(
        isolate, "this window's page is gone, so it has no zoom")));
    return;
  }
  // As Electron: here first, so the page is zoomed before it draws and
  // getZoomLevel says so, and in the browser, which else sets it back.
  widget->SetZoomLevel(level);
  self->host_->SetZoomLevel(widget->GetZoomLevel());
}

// static
void ElectronPreload::SetPageScaleLimits(
    const v8::FunctionCallbackInfo<v8::Value>& info) {
  v8::Isolate* isolate = info.GetIsolate();
  ElectronPreload* self = Of(isolate);
  double least = 0;
  double most = 0;
  // The bootstrap passes two numbers.
  CHECK(gin::ConvertFromV8(isolate, info[0], &least) &&
        gin::ConvertFromV8(isolate, info[1], &most));
  if (self == nullptr) {
    isolate->ThrowException(v8::Exception::Error(gin::StringToV8(
        isolate, "this window's page is gone, so it has no zoom")));
    return;
  }
  self->render_frame()->GetWebFrame()->View()->SetDefaultPageScaleLimits(
      least, most);
}

// static
void ElectronPreload::RunPreloadScripts(
    const v8::FunctionCallbackInfo<v8::Value>& info) {
  v8::Isolate* isolate = info.GetIsolate();
  ElectronPreload* self = Of(isolate);
  int32_t world = 0;
  std::vector<std::string> codes;
  std::vector<std::string> urls;
  // The bootstrap is the only caller: a number, a world it checked, as many
  // addresses as scripts, and whether to run as the user's gesture.
  CHECK(info[0]->IsNumber() && gin::ConvertFromV8(isolate, info[1], &world) &&
        gin::ConvertFromV8(isolate, info[2], &codes) &&
        gin::ConvertFromV8(isolate, info[3], &urls) &&
        codes.size() == urls.size() && info[4]->IsBoolean());
  const double id = info[0].As<v8::Number>()->Value();
  if (self == nullptr) {
    isolate->ThrowException(v8::Exception::Error(gin::StringToV8(
        isolate, "this window's page is gone, so no script runs in it")));
    return;
  }
  std::vector<blink::WebScriptSource> sources;
  for (size_t i = 0; i < codes.size(); ++i) {
    sources.emplace_back(blink::WebString::FromUtf8(codes[i]), GURL(urls[i]));
  }
  // At once, as Electron does. A script may end the frame, `self` with it.
  self->RunScripts(
      world, sources, info[4].As<v8::Boolean>()->Value(),
      blink::mojom::EvaluationTiming::kSynchronous,
      base::BindOnce(&ElectronPreload::ScriptsRan,
                     self->weak_factory_.GetWeakPtr(), self->document_, id));
}

// static
void ElectronPreload::GetPathForFile(
    const v8::FunctionCallbackInfo<v8::Value>& info) {
  v8::Isolate* isolate = info.GetIsolate();
  const blink::WebBlob file = blink::WebBlob::FromV8Value(isolate, info[0]);
  if (file.IsNull()) {
    // The bootstrap's `instanceof` takes an object made to look like one.
    isolate->ThrowException(v8::Exception::TypeError(gin::StringToV8(
        isolate, "webUtils.getPathForFile takes a File")));
    return;
  }
  info.GetReturnValue().Set(
      gin::StringToV8(isolate, file.FilePath().Utf8()));
}

// static
void ElectronPreload::CpuSeconds(
    const v8::FunctionCallbackInfo<v8::Value>& info) {
  // The renderer's sandbox hides /proc, where base::ProcessMetrics looks, but
  // allows this clock.
  timespec used;
  PCHECK(clock_gettime(CLOCK_PROCESS_CPUTIME_ID, &used) == 0);
  info.GetReturnValue().Set(base::TimeDelta::FromTimeSpec(used).InSecondsF());
}

// static
void ElectronPreload::HeapStatistics(
    const v8::FunctionCallbackInfo<v8::Value>& info) {
  v8::Isolate* isolate = info.GetIsolate();
  v8::HeapStatistics heap;
  isolate->GetHeapStatistics(&heap);
  // In the order the bootstrap reads them, in Electron's kilobytes.
  std::vector<v8::Local<v8::Value>> numbers;
  for (const size_t bytes :
       {heap.total_heap_size(), heap.total_heap_size_executable(),
        heap.total_physical_size(), heap.total_available_size(),
        heap.used_heap_size(), heap.heap_size_limit(), heap.malloced_memory(),
        heap.peak_malloced_memory()}) {
    numbers.push_back(
        v8::Number::New(isolate, static_cast<double>(bytes >> 10)));
  }
  numbers.push_back(v8::Boolean::New(isolate, heap.does_zap_garbage()));
  info.GetReturnValue().Set(
      v8::Array::New(isolate, numbers.data(), numbers.size()));
}

// static
void ElectronPreload::SystemVersion(
    const v8::FunctionCallbackInfo<v8::Value>& info) {
  info.GetReturnValue().Set(gin::StringToV8(
      info.GetIsolate(), base::SysInfo::OperatingSystemVersion()));
}

// static
void ElectronPreload::Expose(const v8::FunctionCallbackInfo<v8::Value>& info) {
  v8::Isolate* isolate = info.GetIsolate();
  ElectronPreload* self = Of(isolate);
  std::string key;
  CHECK(gin::ConvertFromV8(isolate, info[0], &key));
  if (self == nullptr) {
    return;
  }
  v8::Local<v8::Context> world = isolate->GetCurrentContext();
  v8::Local<v8::Context> page =
      self->render_frame()->GetWebFrame()->MainWorldScriptContext();
  // On failure the exception is pending, for the preload to see.
  std::ignore = ExposeAcrossWorlds(isolate, world, page, key, info[1]);
}

// static
void ElectronPreload::FunctionOfPage(
    const v8::FunctionCallbackInfo<v8::Value>& info) {
  v8::Isolate* isolate = info.GetIsolate();
  ElectronPreload* self = Of(isolate);
  std::string source;
  CHECK(gin::ConvertFromV8(isolate, info[0], &source));
  if (self == nullptr) {
    isolate->ThrowException(v8::Exception::Error(gin::StringToV8(
        isolate, "this window's page is gone, so no function runs in it")));
    return;
  }
  v8::Local<v8::Context> world = isolate->GetCurrentContext();
  v8::Local<v8::Context> page =
      self->render_frame()->GetWebFrame()->MainWorldScriptContext();
  // On failure the exception is pending, for the preload to see.
  v8::Local<v8::Function> function;
  if (FunctionOfWorld(isolate, world, page, source).ToLocal(&function)) {
    info.GetReturnValue().Set(function);
  }
}

}  // namespace domicile

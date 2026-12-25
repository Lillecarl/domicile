#!/usr/bin/env node
// A utility process an app forked: `utility-process-child.ts
// <resources path> <module> [arguments…]`. Gives the module Electron's
// `process.parentPort`, over the channel to the host, then runs it. See
// src/electron/utility-process.ts.

import { EventEmitter } from "node:events";
import { exit } from "node:process";

import type { MessagePortMain } from "./electron/message-port-main.ts";
import { createLinkedPorts } from "./electron/message-port-main.ts";
import { createNet } from "./electron/net.ts";
import { servedModules } from "./electron/served-modules.ts";
import type { UtilityMessage } from "./electron/utility-process.ts";
import {
  addUtilityProcessMembers,
  appNetwork,
  serveModules,
} from "./host-hand-offs.ts";

const send = (message: UtilityMessage) => {
  process.send?.(message);
};

let next = 1;
const ports = createLinkedPorts(
  (request) => {
    send(
      request.type === "post"
        ? {
            data: request.data,
            kind: "post",
            port: request.port,
            ports: request.ports ?? [],
          }
        : { kind: "close", port: request.port },
    );
  },
  () => `c${next++}`,
);

/** Electron's `process.parentPort`. */
class ParentPort extends EventEmitter<{
  message: [event: { data: unknown; ports: MessagePortMain[] }];
}> {
  readonly postMessage = (message: unknown) => {
    send({ data: message, kind: "parent" });
  };
}

const parentPort = new ParentPort();

// The host holds what the app sends until the module listens, as Electron's
// parentPort does.
parentPort.on("newListener", (event) => {
  if (event === "message" && parentPort.listenerCount("message") === 0) {
    send({ kind: "ready" });
  }
});

process.on("message", (message: UtilityMessage) => {
  switch (message.kind) {
    case "parent": {
      parentPort.emit("message", {
        data: message.data,
        ports: ports.take(message.ports ?? []),
      });
      break;
    }
    case "post": {
      ports.message(message.port, message.data, message.ports);
      break;
    }
    case "close": {
      ports.closed(message.port);
      break;
    }
    case "ready": {
      break;
    }
  }
});

// The channel keeps the process alive until the module exits or the host
// kills it, and it goes with the host. Taken now, as the module may replace
// `process.exit`: VSCodium's extension host does, and would outlive the app,
// busy logging that its channel is closed.
const exitProcess = exit;
process.on("disconnect", () => exitProcess());

const [resourcesPath, modulePath, ...args] = process.argv.slice(2);
if (resourcesPath === undefined || modulePath === undefined) {
  throw new Error(
    "usage: utility-process-child <resources path> <module> [arguments…], as electron-host's utilityProcess.fork runs it",
  );
} else {
  addUtilityProcessMembers(resourcesPath, parentPort);
  // Electron's utility processes have no `net.WebSocket`.
  const electron = { net: createNet(appNetwork(), undefined) };
  serveModules(servedModules(electron), { "original-fs": "node:fs" });
  process.argv = [process.execPath, modulePath, ...args];
  // Not awaited at the top level: a message that comes while this module
  // still evaluates can be lost.
  void import(modulePath);
}

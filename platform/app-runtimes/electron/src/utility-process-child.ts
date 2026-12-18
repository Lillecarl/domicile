#!/usr/bin/env bun
// A utility process an app forked: `utility-process-child.ts <module>
// [arguments…]`. Gives the module Electron's `process.parentPort`, over the
// channel to the host, then runs it. See src/electron/utility-process.ts.

import { EventEmitter } from "node:events";

import type { MessagePortMain } from "./electron/message-port-main";
import { createLinkedPorts } from "./electron/message-port-main";
import { createNet } from "./electron/net";
import type { UtilityMessage } from "./electron/utility-process";
import { MODULE_HOOKS_VARIABLE } from "./electron/utility-process";
import { readEnvironment } from "./environment";
import {
  addUtilityProcessMembers,
  giveNodeModuleHooks,
  giveUtilityModules,
} from "./host-hand-offs";
import { Priority, say } from "./journal";

/**
 * `value` as a list of strings; throws if it isn't one. By hand, not with
 * zod, which would cost this process about 11 MiB under the runtime sandbox
 * (`utility-process-child.test.ts`).
 */
const stringsOf = (value: unknown): string[] => {
  if (
    !Array.isArray(value) ||
    !value.every((item) => typeof item === "string")
  ) {
    throw new TypeError(
      `${MODULE_HOOKS_VARIABLE} is not a JSON list of strings`,
    );
  }
  return value;
};

const send = (message: UtilityMessage) => {
  process.send?.(message);
};

let next = 1;
const ports = createLinkedPorts(
  (request) => {
    send(
      request.type === "post"
        ? { data: request.data, kind: "post", port: request.port }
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
      ports.message(message.port, message.data);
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
// kills it, and it goes with the host.
process.on("disconnect", () => process.exit());

const [modulePath, ...args] = process.argv.slice(2);
if (modulePath === undefined) {
  throw new Error(
    "usage: utility-process-child <module> [arguments…], as electron-host's utilityProcess.fork runs it",
  );
} else {
  const moduleHooks = readEnvironment()[MODULE_HOOKS_VARIABLE];
  if (moduleHooks === undefined) {
    throw new Error(
      `${MODULE_HOOKS_VARIABLE} is unset: only electron-host's utilityProcess.fork runs utility-process-child`,
    );
  }
  giveNodeModuleHooks(stringsOf(JSON.parse(moduleHooks)), (why) => {
    say(Priority.Warning, `electron-host: ${why}`);
  });
  addUtilityProcessMembers(parentPort);
  // Electron's utility processes have no `net.WebSocket`.
  giveUtilityModules(createNet(undefined));
  process.argv = [process.execPath, modulePath, ...args];
  // Not awaited at the top level: a message that comes while this module
  // still evaluates can be lost.
  void import(modulePath).then(() => {
    // Only now does the host send what the app had for the module: before,
    // the module has no listener on parentPort, and the message would be lost.
    send({ kind: "ready" });
  });
}

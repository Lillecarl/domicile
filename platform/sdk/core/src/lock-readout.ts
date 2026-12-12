// Lock screen readouts as the compositor reads them. See
// docs/architecture/LOCK-READOUTS-FROM-THE-SHELL.md.

import type { LockReadout, ReadoutWord } from "./system";
import { Bus } from "./system";

/** `readout` as `set_lock_readouts` carries it. */
export const wireLockReadout = (readout: LockReadout): unknown => {
  if ("call" in readout) {
    const { call } = readout;
    return {
      call: {
        body: (call.body ?? []).map(wireWord),
        bus: wireBus(call.bus),
        destination: wireWord(call.destination),
        interface: call.interface,
        member: call.member,
        path: call.path,
        signature: call.signature ?? "",
      },
    };
  }
  if ("match" in readout) {
    const { bus, interface: through, member, path, sender } = readout.match;
    return {
      match: {
        bus: wireBus(bus),
        ...(sender === undefined ? {} : { sender }),
        ...(path === undefined ? {} : { path }),
        ...(through === undefined ? {} : { interface: through }),
        ...(member === undefined ? {} : { member }),
      },
    };
  }
  return {
    spawn: {
      argv: readout.spawn.argv.map(wireWord),
      env: { ...readout.spawn.env },
    },
  };
};

const wireWord = (word: ReadoutWord): unknown =>
  typeof word === "object" && "oneOf" in word
    ? { one_of: [...word.oneOf] }
    : word;

const wireBus = (bus: Bus): string => {
  switch (bus) {
    case Bus.Session: {
      return "session";
    }
    case Bus.System: {
      return "system";
    }
  }
};

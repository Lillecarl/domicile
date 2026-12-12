// Lock screen readouts as the compositor reads them. See
// docs/architecture/LOCK-READOUTS-FROM-THE-SHELL.md.

import type { LockReadout, ReadoutWord } from "./system";
import { Bus, LockReadoutKind, ReadoutWordKind } from "./system";

/** `readout` as `set_lock_readouts` carries it. */
export const wireLockReadout = (readout: LockReadout): unknown => {
  switch (readout.kind) {
    case LockReadoutKind.Call: {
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
    case LockReadoutKind.Match: {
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
    case LockReadoutKind.Spawn: {
      return {
        spawn: {
          argv: readout.spawn.argv.map(wireWord),
          env: { ...readout.spawn.env },
        },
      };
    }
  }
};

const wireWord = (word: ReadoutWord): unknown => {
  switch (word.kind) {
    case ReadoutWordKind.Is: {
      return { is: word.value };
    }
    case ReadoutWordKind.OneOf: {
      return { one_of: [...word.values] };
    }
    case ReadoutWordKind.Name: {
      return "name";
    }
    case ReadoutWordKind.Whole: {
      return { whole: word.bound };
    }
    case ReadoutWordKind.Under: {
      return { under: word.prefix };
    }
  }
};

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

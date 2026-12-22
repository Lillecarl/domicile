# @domicile-desktop/system-battery

The battery for a Domicile shell, from UPower over the system bus.

- Reads UPower's DisplayDevice: the combined charge of every battery and
  whether a charger is connected.
- Built on the desktop's `dbus` namespace
  ([`@domicile-desktop/sdk`](../../sdk/core/README.md)). See
  [SHELL-SYSTEM-ACCESS.md](/docs/SHELL-SYSTEM-ACCESS.md).
- Needs `upower` running. Without it, calls fail with a `Dbus` error.

## Usage

```ts
import { watchBattery } from "@domicile-desktop/system-battery/battery";

const watched = await watchBattery(domicile);
watched.match({
  Err: (error) => console.error(error.message),
  Ok: async ({ items }) => {
    for await (const battery of items) {
      // `None()` without a battery; else `Some({ charge, charging })`.
    }
  },
});
```

- `domicile` is the desktop, a `Domicile`; any object with its `dbus` works.
- `readBattery(domicile)`: the reading now, `Result<Option<Battery>, SystemError>`.
- `watchBattery(domicile)`: the reading now as the first item, then one per
  UPower change. `stop()` ends it.
- `charge` is 0 through 1. `charging` is true unless the battery is draining
  (discharging, empty or pending discharge), so a full battery on AC counts.
- **Lock:** both work while the desktop is locked, so a lock screen can show
  the battery ([LOCK.md](/docs/LOCK.md)).

## Dependencies

- `@domicile-desktop/sdk` for the system calls, `zod` to parse UPower's
  replies, `@cprussin/option-result` for `Result` and `Option`.

## React

`@domicile-desktop/system-battery/react`, for a shell on
[`@domicile-desktop/sdk-react`](../../sdk/react/README.md):

- `useBattery()`: the reading, `undefined` until UPower answers.
- `useHasBattery()`: whether `/sys` lists a battery, looked at again
  when the kernel says one came or went.
- `deskBattery(domicile)` and `deskBatteryHardware(domicile)`: the shared
  watches behind them, one per desktop, for components that take a watch.
- `followBattery(domicile, onReading)` (`./follow-battery`): the watch as
  callbacks, logging failures.

## Test

```sh
bun run turbo test --filter @domicile-desktop/system-battery
```

Tests answer with recorded UPower replies through a fake `System`.

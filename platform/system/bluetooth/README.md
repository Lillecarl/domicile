# @domicile-desktop/system-bluetooth

BlueZ for a Domicile shell: each adapter and whether it is powered or
scanning, the devices it knows, and the requests that change them. Built on
the desktop's `dbus` namespace ([`@domicile-desktop/sdk`](../../sdk/core/README.md)).

## Usage

```ts
import { setPowered, watchBluetooth } from "@domicile-desktop/system-bluetooth/bluetooth";

const stop = watchBluetooth(domicile, (bluetooth) => {
  bluetooth.match({
    Err: () => hide(),
    Ok: ({ adapters, devices }) => show(adapters, devices),
  });
});
await setPowered(domicile, "/org/bluez/hci0", false);
```

- Reads `GetManagedObjects` once, then again when an object comes or goes or
  one of these changes: an adapter's `Powered` or `Discovering`, a device's
  `Alias`, `Name`, `Connected` or `Paired`, or its battery's `Percentage`.
- `devices` holds paired devices and, from a scan, those with a name. Each
  has `battery` (0 through 100) from `org.bluez.Battery1`, or `undefined` when
  it reports none.
- Requests: `setPowered`, `startDiscovery`, `stopDiscovery`, `connect`,
  `disconnect`, `pair` (then trusts the device) and `forget`.
- `pair` registers no agent, so only devices that need no code pair. It makes
  the adapter pairable until it is done, or BlueZ would forget the device as it
  disconnects.
- An `Err` is a D-Bus failure, such as BlueZ not running or an adapter
  blocked by rfkill. The watch goes on after one, and tries again, up to a
  minute apart, while there is no system bus.
- A bug or an unexpected reply shape throws, logged to the console.
- **Lock:** `watchBluetooth` works while the desktop is locked, so a lock
  screen can show Bluetooth. Every request fails with `locked`
  ([LOCK.md](/docs/LOCK.md)).

See [SHELL-SYSTEM-ACCESS.md](/docs/SHELL-SYSTEM-ACCESS.md).

## React

`@domicile-desktop/system-bluetooth/react`, for a shell on
[`@domicile-desktop/sdk-react`](../../sdk/react/README.md):

- `useBluetooth()`: BlueZ's state, `undefined` until it answers.
- `useHasBluetooth()`: whether `/sys` lists Bluetooth hardware, looked at
  again when the kernel says some came or went.
- `deskBluetooth(domicile)` and `deskBluetoothHardware(domicile)`: the shared
  watches behind them, one per desktop.

## Test

```sh
bun run turbo test --filter @domicile-desktop/system-bluetooth
```

Tests replay D-Bus replies, in the compositor's JSON, through an injected
`System`.

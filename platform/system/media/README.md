# @domicile-desktop/system-media

MPRIS media players for a Domicile shell, over the session bus.

- A player is any name under `org.mpris.MediaPlayer2.`: mpv with its MPRIS
  script, Spotify, a browser that plays a page's media.
- Built on the desktop's `dbus` namespace
  ([`@domicile-desktop/sdk`](../../sdk/core/README.md)). See
  [SHELL-SYSTEM-ACCESS.md](/docs/SHELL-SYSTEM-ACCESS.md).

## Usage

```ts
import { playPause, watchPlayers } from "@domicile-desktop/system-media/media";

const stop = watchPlayers(domicile, (players) => {
  players.match({
    Err: (error) => console.error(error.message),
    Ok: (now) => {
      // Each `Player`: its name, identity, status, track and position.
    },
  });
});
await playPause(domicile, "org.mpris.MediaPlayer2.mpv");
```

- `domicile` is the desktop, a `Domicile`; any object with its `dbus` works.
- `watchPlayers(domicile, onPlayers)`: every player now, then again after a
  player starts or quits, changes or seeks. Returns what stops it.
- `readPlayers(domicile)` and `readPlayer(domicile, name)`: one reading.
- A reading leaves out a player that does not answer within 2 seconds, such as
  a suspended one.
- `playPause`, `next` and `previous` (or `control`): ask one player.
- `positionAt(player, now)`: where a playing track is at `now`, from the
  position it was read at. Times are in microseconds, as MPRIS has them.
- A property of the wrong type counts as missing. A capability a player leaves
  out counts as present, as MPRIS says.
- **Lock:** all of these work while the desktop is locked, so a lock screen
  can show what plays and control it ([LOCK.md](/docs/LOCK.md)). Seeking does
  not, so the library has no seek.

## Dependencies

- `@domicile-desktop/sdk` for the system calls, `zod` to parse the players'
  properties, `@cprussin/option-result` for `Result`.

## React

`@domicile-desktop/system-media/react`, for a shell on
[`@domicile-desktop/sdk-react`](../../sdk/react/README.md):

- `usePlayers()`: the players, `undefined` until the first read.
- `deskPlayers(domicile)`: the shared watch behind it, one per desktop.

## Test

```sh
bun run turbo test --filter @domicile-desktop/system-media
```

Tests answer with recorded player properties through a fake `dbus`.

# Idle and lock in a shell

What a shell does when the screens blank and when the desktop locks. Part of
[WRITING-A-SHELL.md](WRITING-A-SHELL.md). Config:
[SHELL-CONFIG.md](SHELL-CONFIG.md#idle) and
[SHELL-CONFIG.md](SHELL-CONFIG.md#lock). Implementation:
[IDLE.md](IDLE.md), [LOCK.md](LOCK.md).

React samples leave out the imports of React's own hooks and of `useDomicile`,
from `@domicile-desktop/sdk-react/domicile-provider`.

## Idle

After `idle.blank_after_seconds` without input, the screens turn off and
`domicile.session.idle` becomes `true`:

<!-- tab: React -->

```tsx
import { useIdle } from "@domicile-desktop/sdk-react/session";

const Desktop = () => {
  // true: the screens are off. false: input turned them back on.
  const idle = useIdle() === true;
  return <main className={idle ? "idle" : undefined}>…</main>;
};
```

<!-- tab: JavaScript -->

```js
const idle = () => {
  // true: the screens are off. false: input turned them back on.
  document.body.classList.toggle("idle", domicile.session.idle === true);
};
idle();
domicile.session.on("idlechange", idle);
```

<!-- /tabs -->

- Use this attribute to detect idle. Only the compositor sees all input. The
  page stays visible while the screens are off, so `visibilityState` and idle
  detectors are wrong.
- A newly loaded page reads the current state.
- `idlechange` fires as the screens go dark. To act sooner, watch for
  [idle after a time](#idle-after-a-time).
- Undo idle changes when `idle` is `false`. The repaint finishes before the screens
  relight.
- Input still reaches clients while blanked. Blanking does not lock; see
  [Locking](#locking).
- With no timeout configured, `idle` stays `undefined`.

### Idle after a time

`session.idleAfter(seconds)` streams `true` once nobody has been at the desk
that long, and `false` on the next input. Watch as many times as needed, such
as pausing media at two minutes:

<!-- tab: React -->

```tsx
import { eachOf } from "@domicile-desktop/sdk/streams";

const useIdleAfter = (seconds: number) => {
  const { session } = useDomicile();
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    const watching = session.idleAfter(seconds);
    watching.then((watch) =>
      watch.match({
        Err: (error) => console.error("no idle watch", error),
        Ok: ({ items }) => void eachOf(items, setIdle),
      }),
    );
    return () => {
      watching.then((watch) =>
        watch.match({ Err: () => {}, Ok: ({ stop }) => stop() }),
      );
    };
  }, [session, seconds]);
  return idle;
};
```

<!-- tab: JavaScript -->

```js
import { eachOf } from "@domicile-desktop/sdk/streams";

const watch = await domicile.session.idleAfter(120);
watch.match({
  Err: (error) => console.error("no idle watch", error),
  Ok: ({ items }) =>
    void eachOf(items, (idle) => {
      if (idle) {
        pauseMedia();
      }
    }),
});
```

<!-- /tabs -->

- Works with or without an idle timeout in the config.
- Apps holding the screens on hold it off too. One letting go after the time
  is up makes it `true` at once.
- A page that watches on a desk already still that long hears `true` at once.
- `seconds` must be at least `1`.
- Allowed while locked, so a lock screen can dim too.
- After a compositor restart the watch goes on and hears `false`: the new
  clock starts from then.

### Acting before blanking

`session.idleBeforeBlanking(seconds)` is the same watch, `seconds` before the
screens blank, to dim or count down:

```js
import { eachOf } from "@domicile-desktop/sdk/streams";

const watch = await domicile.session.idleBeforeBlanking(30);
watch.match({
  Err: (error) => console.error("no idle watch", error),
  Ok: ({ items }) =>
    void eachOf(items, (idle) => {
      document.body.classList.toggle("dimmed", idle);
    }),
});
```

- Any input keeps the screens on, so a dim that wakes on a key needs no code
  of its own.
- It stays `true` while the screens are dark, until input.
- Silent when the screens never blank, or blank in `seconds` or less.

### What keeps the screens on

`session.idleHolds()` streams the app ids of the applications holding the
screens on, at once and on each change, to name with `useAppNames`. The shell's own
hold is `"domicile"`. Allowed while locked. See
[IDLE.md](IDLE.md#what-holds-the-desktop-awake).

### When the screens sleep on demand

`displays.sleep()` turns the screens off with no `idle` message, and input a
second later lights them again. `displays.asleep()` streams whether every
screen sleeps that way, at once and on each change. A shell that locks some
time after the screens go dark cancels that lock when it hears `false`.
Allowed while locked. See [IDLE.md](IDLE.md#sleeping-on-demand).

## Locking

Every desktop has a lock; no config turns it on. The compositor locks it:

- when the shell calls `session.lock()`,
- before the machine sleeps, and when logind locks the session
  (`loginctl lock-session`),
- after `idle.lock_after_seconds` without input, if that is set. This clock is
  separate from blanking.

PAM is the only way to unlock it. The compositor checks the passphrase through
the PAM service `lock.pam_service`, or `domicile` when that is unset
([The config file](SHELL-CONFIG.md#lock)).

<!-- tab: React -->

```tsx
import { useLocked } from "@domicile-desktop/sdk-react/session";

const Desktop = () => {
  const { session } = useDomicile();
  return useLocked() === true ? (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        session.unlock(String(new FormData(event.currentTarget).get("passphrase")));
      }}
    >
      <input name="passphrase" type="password" />
    </form>
  ) : (
    // lock now; the lock screen goes up when `locked` is true
    <button onClick={() => session.lock()}>Lock</button>
  );
};
```

<!-- tab: JavaScript -->

```js
domicile.session.on("lockchange", () => {
  setLocked(domicile.session.locked === true);
});

domicile.session.unlock(typed); // submit a passphrase
domicile.session.lock();        // lock now; the lock screen goes up when `locked` is true
```

<!-- /tabs -->

The compositor enforces the lock. While `locked` is `true`:

- No client receives any key, click, scroll or pointer motion.
- `windows.close`, `processes.launch`, `clipboard.copy` and `clipboard.remove` do nothing and log a warning.
- `files.search` never settles. Retry once `locked` is `false`.
- `browser.fetch` rejects. The engine refuses it, from the compositor's
  `locked` message.
- `theme.set` still works.
- System calls fail with `locked`, except reads under `/sys`, the calls
  `system-battery`, `system-backlight` and `system-audio` make for the
  battery, brightness and output volume, `system-bluetooth`'s watch, and
  `system-media`'s watch and play, pause and skip
  ([LOCK.md](LOCK.md#lock-screen-readouts)).

Reloading the page, restarting the engine, loading another shell or editing
the page in devtools does not unlock the desktop.

### Drawing the lock screen

- Your page still receives keys, so it can take a passphrase in a field.
- To keep focus in the field, check it in one place, after every `focusin`,
  every `focusout` (focus can go to nothing, or to a `<webview>`'s page with
  no `focusin`), window `focus`, and any panel over the lock closing. Take it
  back once the focus change has finished (`setTimeout`), not inside the
  handler. Focused from inside it, the field takes keys but does not match
  `:focus` when a `<webview>` was taking focus. Check `:focus`, not just
  `document.activeElement`, for the same reason.
- `unlock` sends it to the compositor. On success, `locked` becomes `false` on
  every shell. Clear the lock screen then, not on your own submit.
- A passphrase that did not unlock fires `lockchange` with `locked` still
  `true`. Treat that while a passphrase is pending as a rejection: clear the
  field.
- To say why, listen with `session.unlockRefusals()`. Each refusal arrives
  before its `lockchange`:

  <!-- tab: React -->

  ```tsx
  import { eachOf } from "@domicile-desktop/sdk/streams";

  useEffect(() => {
    const listening = session.unlockRefusals();
    listening.then((refusals) =>
      refusals.match({
        Err: (error) => console.error(error),
        // refusal: WrongPassphrase, Unverifiable (the check could not run) or
        // TooSoon (sent during the wait, so not checked).
        Ok: ({ items }) => void eachOf(items, setRefused),
      }),
    );
    return () => {
      listening.then((refusals) =>
        refusals.match({ Err: () => {}, Ok: ({ stop }) => stop() }),
      );
    };
  }, [session]);
  ```

  <!-- tab: JavaScript -->

  ```js
  import { eachOf } from "@domicile-desktop/sdk/streams";

  const refusals = await domicile.session.unlockRefusals();
  refusals.match({
    Err: (error) => console.error(error),
    Ok: ({ items }) =>
      void eachOf(items, ({ refusal, failures, retryInMs }) => {
        // refusal: WrongPassphrase, Unverifiable (the check could not run) or
        // TooSoon (sent during the wait, so not checked).
      }),
  });
  ```

  <!-- /tabs -->

- After 3 refused passphrases the compositor waits before checking another,
  starting at 5 seconds and doubling up to 5 minutes. `retryInMs` is the wait
  left. See [LOCK.md](LOCK.md#refusals-and-the-wait).
- A check takes as long as PAM does. PAM delays a wrong password by a few
  seconds. Input stays blocked until `locked` is `false`, and an `unlock` sent
  during a check is dropped.
- A newly loaded page reads the current state. A reloaded shell must check it
  before drawing an unlocked desktop.
- Give each lock and each attempt a new passphrase field; do not keep one and
  empty it. In React, mount the form only while locked, and change the input's
  `key` on each refusal.
- `locked` is `undefined` only until the compositor's first message. After
  that it is `true` or `false`.
- Without the PAM service's file, nor `/etc/pam.d/domicile`, the
  desktop does not lock: `lock()` and the idle timeout do nothing, and no
  `lockchange` fires. If they go missing while locked, every passphrase
  is refused `Unverifiable`. Say so on the lock screen instead of "wrong
  password". Adding one fixes the next attempt, with no restart
  ([LOCK.md](LOCK.md#failures-fail-closed)).

Manganese's lock screen:
[`lock/src/Lock.tsx`](/shells/manganese/lock/src/Lock.tsx),
[`lock/src/LockBar.tsx`](/shells/manganese/lock/src/LockBar.tsx) and
[`lock/src/useLocked.ts`](/shells/manganese/lock/src/useLocked.ts).

# The screen lock

The desktop locks after `idle.lock_after_seconds` without input
([IDLE.md](IDLE.md#two-clocks)), before the machine sleeps, when logind locks
the session ([Sleep and logind](#sleep-and-logind)) or when the shell calls
`lock()`, and the user's password unlocks it. While locked, nothing the
chrome forwards reaches a client, and nothing it asks of the desktop is done.
What a shell does with this:
[SHELL-IDLE-AND-LOCK.md](SHELL-IDLE-AND-LOCK.md#locking).

## Where the lock is enforced

The compositor enforces the lock because it is the only process that outlives
the page.

- A lock in the page would fall to a reload, an engine restart or devtools.
- A lock at the chrome socket would block the shell's own keys, so nobody could
  type a passphrase.
- The page keeps all its keys while locked so it can draw the lock screen.
  A shell answers only the bindings that suit a lock screen; manganese's are in
  `useKeybindings.ts`.

The compositor checks each request in `handle_client_request`, and each
connection request in `answer_on_the_connection`, against
`crate::lock::refused`. That `match` is the source of truth. It has no
wildcard, so a new request does not compile until someone decides how a locked
desktop treats it.

| Category | Examples | Effect |
|---|---|---|
| Input | `Key`, pointer motion, buttons, axis, leave; the same from EIS clients (`domicile_eis`) | Dropped (`debug` log) |
| Commands | `CloseApp`, `Spawn`, `CopyClipboardEntry`, `RemoveClipboardEntry`, tray, notifications | Refused (`warn` log) |
| Reads on the connection | `SearchFiles` | Answered with nothing (`warn` log) |
| System calls | `SystemRequest`, except reads under `/sys`, lock screen readouts, listening for shell commands, unlock refusals or window requests, setting window states or the color temperature, and calls that stop something running | A call that starts something is answered `locked`; `stdin` is dropped (`warn` log) |
| Allowed | `ChromeHello`, `Lock`, `Unlock`, `KeyboardFocus`, output scale and size, window bounds and states, `ClipboardCopied`, theme | Handled normally |

Why some requests are allowed:

- `ChromeHello`: a reloaded page learns the desktop is locked from the answer.
- `SetOutputScale`, `SetOutputSize`, `SetAppBounds`, `set_window_states`,
  `set_color_temperature`: nothing replays them after unlock.
- `KeyboardFocus`: refusing it would leave the shell and the compositor disagreeing
  about focus after unlock. No key reaches the window while locked anyway: the
  engine keeps every key on the page.
- `ClipboardCopied`: it is a client's copy, and the history must match pastes.
- `SetTheme`: it opens and reads nothing.
- System reads under `/sys`: the user can change nothing there. Only an
  absolute path with no `..` counts. `watch_devices`, which hears the
  kernel's changes to what `/sys` shows, counts too.
- Lock screen readouts: the calls `system-battery`, `system-backlight`,
  `system-audio`, `system-bluetooth` and `system-media` make, so a lock screen
  shows the battery, Bluetooth and what plays, sets the brightness and volume,
  and plays, pauses and skips. See
  [Lock screen readouts](#lock-screen-readouts).
- `unwatch`, `close_stdin`, `kill`: they stop what the shell started.
- `shell_commands`, `window_requests`: they only listen. A page reloaded
  while locked still hears them after unlock. `send_shell` itself is refused.
- `unlock_refusals`: it only listens, and a lock screen needs it while locked.
- `keymaps`, `select_keymap`: a lock screen shows and switches the keymap the
  passphrase is typed on, among the config file's keymaps as it locked, not a
  page's temporary ones. An edit of the keymaps waits for the unlock. The switch
  reaches the windows too, which take no keys while locked.
- `screen_keyboard`, `screen_keyboard_input`, `screen_keyboard_key`: the
  on-screen keyboard keeps listening, but its text reaches no editor and its
  keys are refused while locked.

## Lock screen readouts

Each call reads state or changes what a laptop's brightness, volume and media
keys change, so someone at a locked desktop learns or does nothing more.
`domicile_host::lock_screen_readouts` lists each one field by field; `reach`
judges a request `Reach::Readout` only on a full match.
`platform/core/protocol/wire/lock-screen-readouts.jsonl` records what each
library sends; the libraries' tests and the allowlist's both check it.

| Library | Call |
|---|---|
| `system-battery` | UPower `DisplayDevice` `GetAll` of `org.freedesktop.UPower.Device`; a match on its `PropertiesChanged` with every field set |
| `system-backlight` | logind `Session.SetBrightness("backlight", device, level)` on `session/auto`; iio-sensor-proxy's `GetAll`, `ClaimLight` and a match on its `PropertiesChanged`, for automatic brightness |
| `system-audio` | `pactl -f json info`, `list` and `subscribe`; `pactl -- set-sink-volume NAME N` and `set-sink-mute NAME 0\|1` |
| A phone shell's sound in a call | `pactl -- set-card-profile NAME PROFILE`, where `PROFILE` is `HiFi (Earpiece, Mic)` or `HiFi (Mic, Speaker)` |
| `system-bluetooth` | BlueZ `GetManagedObjects` on `/`: adapters' power, connected devices and their batteries; a match on every BlueZ signal |
| `system-media` | On the session bus: `ListNames` and a match on `NameOwnerChanged`, to find MPRIS players; a player's `GetAll` of `org.mpris.MediaPlayer2` and `.Player`; its `PlayPause`, `Next` and `Previous`; a match on `/org/mpris/MediaPlayer2` from any sender |
| A phone shell's PIN pad | feedbackd `TriggerFeedback("org.domicile.Lock", "button-pressed", {}, -1)` on the session bus: one key's tap |

- System bus calls go to one named service each. Session bus calls go to the
  bus itself, to a name under `org.mpris.MediaPlayer2.`, a well-formed bus
  name of at most 255 bytes, or to feedbackd for the one key tap above.
- Left out of feedbackd: every other event, other app names, hints, a
  repeating event (timeout 0) and `EndFeedback`. A locked phone may buzz
  once per call, which a hand on the PIN pad does anyway.
- `system-battery`, `system-backlight` and `system-bluetooth` also match
  `NameOwnerChanged` on the system bus, to see their service stop and start.
  A locked shell so hears which programs join that bus, though not what they
  say. It hears the same of the session bus, for `system-media`.
- Any session client can own a player's name, so the player match names no
  sender. A player's track and status are what the lock screen shows anyway.
- Left out of MPRIS: seeking, `OpenUri`, `Raise`, `Quit` and setting the
  volume or a property.
- A spawn has no `cwd` or `stdin`, and exactly the library's `env`:
  `LC_ALL=C` for `pactl`.
- `argv[0]` is looked up on the compositor's `PATH`, like every spawn. The lock
  trusts whatever `pactl` that `PATH` finds.
- Left out: inputs (unmuting a microphone would let a locked desktop record),
  every other card profile, `parec` meters, and every other `pactl` command. `system-audio` also runs
  `pactl list`, for the names `pactl` can't write as JSON; while locked it
  keeps those it read before.
- Left out of BlueZ: power, scanning, pairing and connecting. Someone at a
  locked desktop must not pair a device.

## Polkit rules

A machine's owner can let the lock screen make a D-Bus call, or hear a D-Bus
match, that is not a readout. The compositor asks polkit about the action
`org.domicile.lock.dbus-call` or `org.domicile.lock.dbus-match`, and goes on
only when a rule answers `YES`. Only root writes polkit's rules, so neither the
shell nor the user's config can add one. `domicile_host::lock_policy` asks.

On NixOS:

```nix
programs.domicile.lockRules = {
  users = ["alice"];
  script = builtins.readFile ./lock.rules;
};
```

```js
// lock.rules
polkit.addRule(function(action, subject) {
  if (action.id == "org.domicile.lock.dbus-call" &&
      action.lookup("bus") == "system" &&
      action.lookup("destination") == "net.example.Light" &&
      action.lookup("interface") == "net.example.Light1" &&
      action.lookup("member") == "Set" &&
      JSON.parse(action.lookup("body"))[0] === false) {
    return polkit.Result.YES; // turn it off, but not on
  }
});
```

Elsewhere, install `distro/polkit/org.domicile.lock.policy` in
`/usr/share/polkit-1/actions` with `@owners@` replaced, and the rule in
`/etc/polkit-1/rules.d`. Without the `.policy` file, polkit doesn't know the
actions and all of it stays refused.

`distro/polkit/` has rules for a phone. Each is off until the machine's owner
turns it on, in `programs.domicile.lockRules.phone` on NixOS:

| File | Option | The lock screen may |
|---|---|---|
| `phone-calls.rules` | `calls` | see, answer and end a modem's calls |
| `phone-call-audio.rules` | `callAudio` | choose where a call plays; not mute or unmute |
| `phone-sensors.rules` | `sensors` | feel an ear at the screen |
| `phone-feedback.rules` | `feedbackApps`, the app ids that may | ring for a call, buzz for a cable |

Elsewhere, replace `@apps@` in `phone-feedback.rules` with those app ids,
separated by spaces.

- **What a rule reads** of a call with `action.lookup()`: `bus` (`system` or
  `session`), `destination`, `path`, `interface`, `member`, `signature`, and
  `body`, the arguments as a JSON array. Of a match: `bus`, `sender`, and
  `path`, `interface` and `member`, each `undefined` when the match leaves it
  open. Anything else it asks for itself, with `polkit.spawn` of a program such
  as `busctl`. That runs as polkitd's user, on the system bus.
- **A match lasts until the lock screen stops it,** locked or not. So a rule
  can't allow one only during a phone call.
- **A rule is as safe as its author makes it.** Whoever is at the locked screen
  may get any call it allows. Name the destination, the interface and the
  member, and check the body. On the session bus, any program of the user's can
  own a name.
- **Refused:** `NO`, an answer that wants a password, a rule that throws, no
  polkit, and no answer in 2 seconds.
- **One question at a time,** since polkitd runs one rule at a time for the
  whole machine. The same question asked again while it waits is put once.
  polkitd ends a rule after 15 seconds, and until then every call asked about
  is refused. The passphrase and the readouts never wait for a rule. What must
  work whatever the rules do, such as an emergency call, or comes with each
  key, such as the PIN pad's tap, belongs in the readouts.
- **Never asked about,** so no rule can allow them: logind, systemd, polkit, the
  bus itself, portals, Flatpak, the Secret Service and KWallet, by service or
  by interface, their properties included; unique names (`:1.42`); a match with
  no `sender`, which hears every service; app modules; and anything but D-Bus. A
  lock screen that starts a program needs a readout.
- **Don't log the whole `action`.** `polkit.log("" + action)` writes the call's
  arguments, such as a SIM's PIN, to the journal. Domicile and polkit log none.
- **What a rule allows is logged** at any log levels: a call's destination or a
  match's sender, with its path, interface and member.

## Ordering

- **Input counts as activity before it is refused.** `keep_the_desktop_awake`
  runs first, so a key at a locked desktop lights the screens.
- **The lock state changes before the shell is told.** `Lock` updates the state
  that `Seen` reads, under its mutex, before queuing `locked`. A search sent
  after `locked: true` is refused. One sent after `unlock` but before the
  verdict is also refused.
- **The shell is told before the modeset**, so the lock screen is up before the
  screens light.
- **The compositor releases held keys when the desktop locks** (`release_pressed_keys`).
  The refusal would drop the release and leave the key stuck down.
- **The page takes the keyboard when the desktop locks**, after `locked` is
  sent (`hand_the_keyboard_to_the_lock_screen`). Every chrome hears
  `focus_changed` with no window, so the engine stops sending keys to the
  window that had it. The shell gives it back after unlocking.
- **No app's menu takes the keyboard while locked.** Open ones go as it locks,
  and one that asks after is dismissed (`XdgShellHandler::grab`).
- **The engine keeps every key on the page while locked**, even if a window
  has the keyboard, and logs an error naming the window. A key sent for a
  client is dropped, so taking it from the lock screen would lose the
  passphrase. `guard-locked-keys-stay-on-the-page.sh` checks it.

## Sleep and logind

`crate::logind` listens to logind on the system bus.

- **Sleep:** the compositor holds a `delay` inhibitor on `sleep`. On
  `PrepareForSleep(true)` it locks, waits 1 second for the shell to draw its
  lock screen, then closes the inhibitor and the machine sleeps. On waking it
  takes a new one. Closing the lid sleeps the same way.
- **`loginctl lock-session`:** logind sends the session's `Lock` signal, and
  the compositor locks. `loginctl unlock-session` does nothing; only the
  passphrase unlocks.
- **No logind**: the log says so and the desktop runs as usual, without that
  lock, asking again at least once a minute.
- **A compositor in no session** still locks before sleep, not on
  `loginctl lock-session`.

## Verifiers

`crate::lock::Verifier` checks a passphrase. On a desk it is `crate::pam`:
`pam_authenticate` for the compositor's uid, through `lock.pam_service`, or
`domicile` when unset.

The machine declares the service; a home-manager module cannot:

- **NixOS:** `nixosModules.default`, or `security.pam.services.domicile = {};`.
- **Distribution packages** install `/etc/pam.d/domicile` (`distro/pam/`).
- **Anywhere else**, add `/etc/pam.d/domicile`: copy the file for your
  distribution from `distro/pam/`. Each includes the distribution's password
  stack.
- **Nix on another distribution** needs that file and
  `distro/tmpfiles-nix.conf` as `/etc/tmpfiles.d/domicile.conf`, then
  `sudo systemd-tmpfiles --create /etc/tmpfiles.d/domicile.conf`. Nix's PAM
  runs `/run/wrappers/bin/unix_chkpwd` to check a password, a path only NixOS
  has, and the file links it to the distribution's.

A service the config names and the machine lacks gives way to `domicile`, with
an error in the log.

Without either file, or from Nix without the link, the desktop does not lock:
locked, nothing could unlock it. `Lock::shut` asks the verifier on every lock,
so adding what is missing turns the lock on with no restart. The compositor
says so at startup in an urgent notification from Domicile, "This screen won't
lock", and logs each lock it skips. A desktop that starts locked ([A crash
while locked](#a-crash-while-locked)) stays locked instead, with no
notification. See [Failures fail closed](#failures-fail-closed).

Tests inject their own verifier: unit tests pass one to `Lock::held_by`, and
`tests/running` starts the compositor with `--pam-confdir` pointing at a
`pam_exec` service of its own.

## Reloading

A reload that changes `lock.pam_service` swaps the verifier
(`Lock::rekeyed`). It never unlocks the desktop.

- **The new service** checks the next passphrase. A check already running
  against the old one cannot unlock: its `Ok(true)` is refused, but not
  counted as a wrong passphrase.
- **The wait** after refused passphrases is kept
  ([Refusals and the wait](#refusals-and-the-wait)).
- **A machine without libpam** refuses the reload and logs it. The current lock
  stays.
- **A config whose service the machine lacks**, with no `domicile` either, keeps
  the current service if that one works.

## Checking a passphrase

- `pam_unix` sleeps on a wrong password, so the check runs on its own thread.
  `Lock::offered` starts it; the verdict returns over a calloop channel to
  `heard_the_verdict`, which calls `Lock::answered`.
- The desktop stays locked during the check. A second `unlock` during a check is
  dropped.
- A passphrase containing NUL is refused before PAM sees it. C would read only
  the part before the NUL.
- `domicile_protocol::Passphrase` does not print itself, so no log line holds
  what was typed. Linux-PAM overwrites its copy before freeing it.
- A refusal sends `SystemEvent::UnlockRefused` to every page listening with
  `unlock_refusals`, then `locked: true` to every chrome again.

## Refusals and the wait

`domicile_host::unlock_backoff` counts refused passphrases and makes the compositor
wait before checking the next. The shell cannot skip the wait: it never sees
the verifier.

- The first 2 refused passphrases cost nothing. The 3rd starts a 5 second
  wait, and each one after doubles it, up to 5 minutes.
- A passphrase offered during the wait is refused `too_soon`, unchecked.
- `unverifiable` counts too: some PAM stacks fail a wrong passphrase with
  something other than `PAM_AUTH_ERR`.
- Unlocking resets the count.
- The count and wait are kept in memory only. Restarting the compositor resets
  them, but not the lock ([A crash while locked](#a-crash-while-locked)).

| `refusal` | Meaning |
|---|---|
| `wrong_passphrase` | The verifier checked it, and it is wrong |
| `unverifiable` | The verifier could not check it (see [Failures fail closed](#failures-fail-closed)) |
| `too_soon` | Offered during the wait |

Each refusal carries `failures`, the refused passphrases since the last unlock,
and `retry_in_ms`, the wait left.

## A crash while locked

The compositor that replaces a crashed one starts as the last one was left.

- The launcher keeps the state, for the whole run (`domicile_launch::kept_lock`).
  The compositor's stdin is a socket to it, given with `--lock-on-stdin yes`:
  the first byte says how the desktop starts, and the compositor then says each
  change.
- The state is in no file, and no process the compositor starts gets the
  socket. Clearing it takes the access to alter the compositor's own memory.
- The compositor says `locked` before it locks, and `open` after it opens.
- Anything unclear counts as locked: a byte that is not `open`, no byte, or a
  socket something still holds.
- It starts locked even if the PAM service has gone missing.
- The lock is made before the chrome socket is bound, and a page hears `locked`
  before any window.
- A compositor started by hand has no launcher, and starts unlocked.
- Killing the launcher ends the desktop, and its lock with it: a login screen
  shows, or the tty's shell if `domicile` was typed there without `exec`. Any
  process of the user's could do the same.

### When the desktop ends locked

A desktop started from a login shell on a console gives that console back when
it ends. If it ends locked, because its parts kept crashing or somebody pressed
Ctrl+C between two of them, `domicile` asks for the password there first
(`domicile_launch::console_lock`).

- The compositor's program checks each password, run with
  `--check-console-passphrase`, against the `lock.pam_service` the lock screen
  used: the one in the last config the desktop took up. A later mistake in the
  file changes nothing here. With no such config, it uses the default service.
- A password that can't be checked is refused, a missing PAM service included.
- Wrong passwords wait as they do on the lock screen.
- No key ends the prompt. A logout or shutdown does, since both end the shell
  too.
- Until then, no key reaches a script that `domicile` was started from:
  `domicile` moves itself to a process group of its own.
- It guards only a `domicile` in the foreground of its console, with its stdin
  there, and not one that is itself killed. A display manager, or `exec domicile` from the login shell,
  leaves no shell behind.

## Failures fail closed

Only `PAM_AUTH_ERR` means a wrong passphrase. Any other PAM failure is
`Unlocking::Unverifiable`: the desktop stays locked and the log names the error.

| When | Missing | Result |
|---|---|---|
| Startup or reload | `/etc/pam.d/<service>`, but not `domicile` | An error names the file. `domicile` checks passphrases until it is added |
| Startup or reload | Both | An error names the file and what to declare, and a notification says the screen won't lock, unless it starts locked. The desktop starts |
| Each lock | Both | The desktop stays unlocked (`warn` log). Adding the file lets the next lock happen |
| Each attempt | Both | `Unverifiable`, naming the service's file: they went missing after the desktop locked. Adding the file fixes the next attempt, without a restart. Linux-PAM would otherwise fall back to its `other` service |
| Startup | `libpam.so.0` or its `pam_start_confdir` | The compositor exits, naming the library |
| Startup | a user for the uid | The compositor exits |

A desktop without libpam or a user cannot lock, so it does not start.

`pam_start_confdir` gets `/etc/pam.d` explicitly, so the checked directory and
the read directory match.

## Log lines

The routine ones (the machine can sleep, a refused request, a reloaded lock)
are debug. See them with `RUST_LOG=warn,domicile_compositor=debug`.

```
nobody is at this desktop; it locks itself
nothing holds this desktop awake now; it locks itself
the machine is going to sleep, so this desktop locks
this desktop is locked; the machine can sleep
logind asked for this desktop to be locked
this desktop does not hear logind, so it does not lock before the machine sleeps until logind answers
this desktop does not hear its logind session, so `loginctl lock-session` does not lock it
this desktop is locked; what the shell forwarded reaches no client
this desktop is locked; what the shell asked for is not done
this desktop is locked; a polkit rule allowed the lock screen's D-Bus call
this desktop is locked; a polkit rule allowed the lock screen's D-Bus match
this desktop is locked; polkit's rules did not allow what the lock screen asked
checking a passphrase; the desk stays locked meanwhile
a passphrase this desktop did not take; it stays locked
a passphrase offered during the wait after refused ones; it was not checked
the passphrase opened this desktop
this desktop could not check a passphrase, so it stays locked
this desktop does not lock until the file is added
this desktop does not lock: nothing could unlock it until the machine declares its PAM service (see docs/LOCK.md)
taking up a reloaded lock
the reloaded lock cannot be used; the current one stays
```

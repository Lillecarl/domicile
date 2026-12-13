# Lock screen readouts from the shell

A locked desktop refuses every system call except the lock screen readouts
([LOCK.md](../LOCK.md#lock-screen-readouts)). The shell gives the compositor
its list of readouts, so a new control on a lock screen, such as play and
pause, needs no engine change. The compositor keeps the lock, the grammar the
list is written in, and the rules that every list must pass. The shell
chooses only which calls the list holds.

`platform/core/host/src/lock_screen_readouts.rs` holds the grammar and the
deny list; `platform/core/compositor/src/lock.rs` holds the list.

## What the lock protects

The lock keeps a person at the machine, who does not know the passphrase,
from acting as the user.

| Who | What they can do while locked | In scope |
|---|---|---|
| A person at the locked desktop | Type and click on the lock screen page only. Every key stays on the page ([LOCK.md](../LOCK.md#ordering)). | Yes: this is the attacker |
| A process of the user (`domicile devtools`, `load-shell`, an agent seat) | Anything the user can do | No: it already is the user |
| A web page in a window | Nothing on the chrome socket, but its media title and artwork reach the lock page through MPRIS | Yes, as content: see below |
| A nearby Bluetooth device | Its name reaches the lock page through BlueZ | Yes, as content |
| An app connection | Files, processes and D-Bus as the user. While locked, it is held to the same list as the shell (`chrome_connection.rs`, `call_the_system`) | No, but it must not set the list (rule 2) |

The lock screen page is the user's own code. It is the only path from the
person at the desktop to the compositor. But it renders text that others
control: track titles, artwork addresses, device names, notifications. One
rendering bug makes the page run an attacker's script, and then the list is
the only bound. So the question for every readout is: what can a person do
with this call, with any argument the list lets through?

The lock page must not load remote content while locked: no `mpris:artUrl`
over the network, no `{@html}` of any readout's text.

## Why the shell may set the list

An unlocked shell can already spawn any program and call any D-Bus method.
A list that the shell sets while unlocked gives the shell no new power. It
gives new power only to the person at the locked desktop, and the list
bounds that power.

Setting the list once at shell start, instead of whenever unlocked, adds no
safety: the risk is not a hostile shell but an honest list with a loose word
in it. And a page reloaded while locked is also a start.

**The list's author owns the bound.** The rules and the grammar below stop
the mistakes a checker can see. They cannot stop a list that allows a call
which runs code, such as Konsole's `runCommand(s)` or KWallet's
`readPassword`, or a spawn of `curl -- NAME`. A list with such an entry opens
the desktop to anyone at it. The SDK's entries are reviewed; a hand-written
list is as safe as its review. This is a deliberate choice: the shell, not
the engine, decides what its lock screen controls.

## Rules

1. **Only while unlocked.** `SetLockReadouts` is `Reach::Acts`.
   `crate::lock::refused` refuses it while locked, as it refuses `Spawn`. The
   compositor judges it against the same lock state that `Lock` changes
   first, so a list sent after `locked: true` is refused
   ([LOCK.md](../LOCK.md#ordering)). A refused list keeps the list before it.
   The check and the swap happen together, under the `lock::State` mutex,
   so a list that arrives as the desktop locks cannot land after
   `locked: true`.
2. **Only from a chrome.** `refused_to_an_app` refuses it with
   `PermissionDenied`. An app connection never sets the list.
3. **One list per desktop, in the compositor.** The list lives in
   `lock::State`, not in a connection's `System`. A page reloaded while locked, or
   one more page on another monitor, keeps the list. The page cannot replace
   it until the desktop is unlocked again. Each accepted list replaces the
   one before it whole.
4. **Checked whole, or not at all.** The compositor parses and checks the
   whole list before it takes any of it. One bad entry refuses the list, and
   the answer names the entry and the rule it breaks. A list holds at most
   256 entries, and each `one_of` at most 64 words. Every exact string is
   checked against D-Bus syntax for its field (bus name, object path,
   interface, member, signature), so no string can change a match rule. The
   compositor builds match rules with zbus's `MatchRule` builder, not by
   formatting text.
5. **Fails closed.** Before the first list, a locked desktop runs no readout:
   only the reads under `/sys` and the other requests
   [LOCK.md](../LOCK.md#where-the-lock-is-enforced) allows. A shell that sends
   no list shows no battery while locked. It cannot accidentally get more.
6. **Visible.** Each accepted list is logged at `info`, entry by entry.
   `domicile lock-readouts` prints the list in force, so the user can audit
   what a locked desktop runs.

## The grammar

An entry is JSON (`LockReadout` in `platform/core/protocol`):

```json
{ "call":  { "bus": "system", "destination": {"is": "org.freedesktop.UPower"},
             "path": "/org/freedesktop/UPower/devices/DisplayDevice",
             "interface": "org.freedesktop.DBus.Properties", "member": "GetAll",
             "signature": "s", "body": [{"is": "org.freedesktop.UPower.Device"}] } }
{ "match": { "bus": "system", "sender": "org.freedesktop.UPower",
             "path": "...", "interface": "...", "member": "PropertiesChanged" } }
{ "spawn": { "argv": [{"is": "pactl"}, {"is": "-f"}, {"is": "json"},
                       {"one_of": ["info", "list", "subscribe"]}],
             "env": {"LC_ALL": "C"} } }
```

A word is `{"is": s}`, `{"one_of": [s, ...]}`, `"name"` (any non-empty
string), `{"whole": max}` (a whole number from 0 to `max`) or
`{"under": prefix}` (a well-known bus name below `prefix`). `max` is
required: `pactl -- set-sink-volume NAME 4000000000` would drive a speaker far
past 100 %.

In the SDK, `LockReadout.Call`, `LockReadout.Match` and `LockReadout.Spawn`
build entries, and `ReadoutWord.Is`, `OneOf`, `Name`, `Whole` and `Under`
build words (`@domicile-desktop/sdk/system`).

What the grammar cannot say is the point of it:

| Field | Allowed | Refused, so no list can say it |
|---|---|---|
| `call.destination` | `is`, or `under` a prefix of 2 or more elements that ends in `.` | `name`; a unique name (`:1.42`); `under` a short prefix such as `org.` |
| `call.path`, `interface`, `member`, `signature` | Exact strings | Any wildcard |
| `call.body` | One word per argument, by the signature | Container types (`a`, `(`, `{`, `v`) in the signature: a word cannot bound them |
| `match.sender` | Exact, and required on the system bus | No sender on the system bus |
| `match.path` | Exact, or left out only when `sender` is exact | No sender and no path |
| `match.interface` | Exact, and required with no sender, so the deny list judges it | No sender and no interface |
| `spawn.argv[0]` | `is`, a bare name with no `/` | Any other word; a path |
| `spawn.argv[1..]` | Any word; `name` only after an `is` word `--` | `name` before `--` |
| `spawn` `cwd`, `stdin` | Never | Any |
| `spawn.env` | Exact pairs of `LANG`, `LC_*` and `TZ` only | Every other variable |

`argv[0]` is looked up on the compositor's `PATH`, as now. The page names no
program of its own.

While locked, every readout call goes to the unique name that owns its
destination now (see below). Bus activation starts a service only for a
well-known name, so a locked desktop reaches only services that already run.
This does what D-Bus's `NO_AUTO_START` flag would, which zbus does not let a
caller set on `call_method`.

## Calls no list can hold

Defense in depth: the compositor refuses these even when a list names them,
because each one ends the lock or reaches the user's secrets.

The compositor judges a call by the service that answers it, not by the name
the list uses. An object belongs to a connection, and one connection can own
several names: gnome-keyring serves the Secret Service as
`org.gnome.keyring` too. So before each call the compositor resolves the
destination's unique owner (`GetNameOwner`), and refuses the call when that
owner also owns a denied name. It then sends the call to that unique name,
not to the well-known one, so the owner cannot change between the check and
the call. It judges the interface too, whatever the destination.

- `org.freedesktop.login1`: everything except `Session.SetBrightness`.
  Among them: `Session.Unlock`, `Manager.UnlockSession`, `Seat.SwitchTo`,
  `Seat.ActivateSession`, `User.Kill`, `Terminate*`.
- `org.freedesktop.secrets` and the `org.freedesktop.Secret.*` interfaces,
  `org.freedesktop.portal.*`, `org.freedesktop.impl.portal.*` (Domicile's
  own portal backend among them) and `org.freedesktop.Flatpak`, on either
  bus.
- `org.freedesktop.systemd1`, on either bus. `StartUnit` runs anything.
- On either bus, `org.freedesktop.DBus` except `ListNames`,
  `GetNameOwner`, `NameHasOwner` and a match on `NameOwnerChanged`.
  `StartServiceByName` would start a service by name.
- Spawn of a program that runs another program, or makes a D-Bus call, from
  its arguments. Such a program goes around every rule above:
  - shells and interpreters: `sh`, `dash`, `bash`, `zsh`, `ksh`, `fish`,
    `busybox`, `python*`, `perl`, `ruby`, `lua`, `php`, `node`, `bun`,
    `awk`, `gawk`, `sed`;
  - runners: `env`, `xargs`, `find`, `nohup`, `setsid`, `timeout`, `nice`,
    `stdbuf`, `chrt`, `unshare`, `bwrap`, `gdb`, `systemd-run`, `run0`,
    `machinectl`, `dbus-run-session`, `flatpak`, `sudo`, `pkexec`, `doas`,
    `ssh`, `git`, `tar`;
  - D-Bus and session tools: `busctl`, `dbus-send`, `gdbus`, `qdbus`,
    `systemctl`, `loginctl`, `xdg-open`, `gio`, `domicile`;
  - terminals, which take a command with `-e`.

This list is not the boundary. Rules 1 to 6 and the grammar are. It catches
the obvious mistakes, and it can never be complete: any program can run
another. That is why the [SDK's entries](#where-the-lists-come-from) are the
supported way to write a list.

## What still needs care from whoever writes a list

The grammar cannot know what a call does. The SDK documents this next to each
library's entries, and review must check it:

- **A `name` word is free text from the lock screen.** `OpenUri` with a
  `name` opens any address; `pactl set-source-mute NAME 0` unmutes a
  microphone. Prefer `is` and `one_of`. Use `name` only where the service
  bounds the value, such as logind with a backlight device.
- **A spawn's `name` word can be an option.** The grammar requires `--`
  before it, but some programs parse options again after a subcommand, or
  ignore `--`. Check the program.
- **A `name` word or an `under` prefix reaches more than it seems.**
  `under` `org.kde.` reaches every KDE program's methods. Use `under` only for
  a family whose every member has the same, harmless interface, such as
  `org.mpris.MediaPlayer2.`.
- **The session bus belongs to the user.** Any process of the user can own a
  name under `org.mpris.MediaPlayer2.`. That process already is the user, so
  it gains nothing. But the lock screen must not show what such a name sends
  as if it came from the system.
- **Reads leak.** A readout that lists notifications, files or messages shows
  them to the person at the desktop. That is a choice for the user, not a
  rule for the compositor.

## Where the lists come from

Each `@domicile-desktop/system-*` library exports the entries its own calls
need, next to the calls: `lockScreenReadouts` from `system-battery`,
`system-backlight`, `system-audio` and `system-bluetooth`. A shell sends the
ones for the readouts it shows:

```ts
import { lockScreenReadouts as audio } from "@domicile-desktop/system-audio/lock-screen";
import { lockScreenReadouts as battery } from "@domicile-desktop/system-battery/lock-screen";

await domicile.session.setLockReadouts([...battery, ...audio]);
```

Manganese sends the lists of the four libraries its lock bar uses
(`shells/manganese/shell/src/index.tsx`).

`platform/core/protocol/wire/lock-screen-readouts.jsonl` records the calls
each library sends, and `lock-screen-readout-lists.jsonl` the list each
exports. Each library's tests check both. The host's tests check that each
list passes the rules and admits its own library's calls.

## Tests

- Grammar: each refused shape in the tables above is refused, with the entry
  and the rule named.
- Rule 1: a list sent after `Lock` is refused, and the previous list stays.
  This includes a list sent after `unlock` but before the verdict.
- Rule 2: a list from an app connection is refused.
- Rule 3: a page reloaded while locked keeps the readouts, and its own list
  is refused until unlock.
- Rule 5: with no list, a locked desktop refuses the battery `GetAll`.
- Rule 1 race, a smoke test: a list sent while `Lock` runs on the Wayland
  thread is either in force before `locked: true` or refused. It cannot
  force the interleaving; the one mutex is the guarantee.
- Deny list: a call to `org.gnome.keyring` is refused when its owner also
  owns `org.freedesktop.secrets`.
- `NO_AUTO_START`: a readout to a service that is not running fails, and
  does not start it.
- Syntax: a string holding `'` or `,` in a match field is refused.
- End to end, on a running compositor (`compositor/tests/lock.rs`): set a
  list, lock, then a readout runs, a call outside the list is refused, and a
  new list is refused. No engine guard: the engine carries the call, and
  nothing in it judges one.

## Decisions

1. **No built-in list.** Rule 5 holds: before a shell sends a list, a locked
   desktop runs no readout. Manganese sends its list in the same change; the
   other shells here show no readout on their lock screens.
2. **Keep the deny list, short.** It is defense in depth, as above.
3. **Keep spawns, tightened.** In a spawn, a `name` word may appear only after
   a `--` word, so free text never reaches an option.
4. **No read-back for the page.** `domicile lock-readouts` covers the user.
5. **The shell decides the whole list.** No engine-held set of vetted entries
   for `name` and `under` words. The engine hardens what it can check;
   the list's author owns the rest (see above). Chosen over a hybrid in which
   only the engine could hold free-text entries, so a new lock screen control
   never needs an engine change.

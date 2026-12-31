# Lock rules from polkit

Keep the compiled lock screen readouts. When a locked shell makes a D-Bus call
or match they do not list, ask polkit before refusing it. Polkit's rules are JavaScript
functions in files only root can write, and Domicile passes the call to them.
This gives the machine's owner dynamic lock rules without a JavaScript engine,
a file format or an ownership check in Domicile.

- **In the fork:** the octopus lane `lock-polkit` builds this, for D-Bus calls
  and matches. `docs/LOCK.md` documents it, and this file holds the reasons.
- **Upstream:** a later, separate step ([Upstream](#upstream)).

Facts below come from octopus change `ruqpwplx`, upstream `bca4a656`,
polkit 128, sudo 1.9.17p2 and systemd from the pinned nixpkgs.

## What a locked desktop decides today

Everything is compiled. Only a new build changes it.

| Decision | Where | Shape |
|---|---|---|
| Requests from the page | `compositor/src/lock.rs`, `refused` | A `match` with no wildcard: input, commands, launcher searches |
| System calls | `host/src/system.rs`, `reach` | Each call gets a category; `refused` allows all but `Acts` |
| Processes, D-Bus calls and matches | `host/src/lock_screen_readouts.rs`, `READOUTS` | A list matched field by field: argv words, or bus, destination, path, interface, member, signature and body. 21 entries in the fork, 19 upstream |
| `domicile exec`, `focus-window`, `screenshot`, `pointer` and the like | `compositor/src/chrome_connection.rs` | One check each: refused |
| Agents | `agents/mcp/src/lib.rs`, `compositor/src/agent_seats.rs` | Refused |
| Input methods, virtual keyboards, keymaps | `compositor/src/text_input.rs`, `chrome_editor.rs`, `config_adoption.rs` | Text and keys dropped; keymap edits wait |
| Emulated input (EIS) | `core/eis`, through `refused` | Dropped |
| `browser.fetch`, keyboard focus | Engine: `shell_fetch.cc`, `desk_focus.cc`, `desk_focus_owner.cc` | Refused; keys stay on the page |
| Unlocking | PAM, `lock.pam_service` | Already outside the binary: a root-owned file in `/etc/pam.d`, named by the user's config |

Only the `READOUTS` row needs to be open to change. The others protect input,
the passphrase and what the lock screen hides, and stay compiled.

A change to `READOUTS` rebuilds the Rust binaries, with cargo's incremental
state (`nix/local-build.nix`), and not Chromium.

## Who the lock protects against

The attacker is a person at the locked screen, or text that takes over the
lock screen page, such as a crafted track title.

It does not contain a hostile shell. The lock judges a call when it starts, and
processes started before the lock keep running (`docs/SHELL-SYSTEM-ACCESS.md`).
A hostile shell starts a helper before the lock and needs no rule. The user's
account can also swap the compositor (`DOMICILE_COMPOSITOR`) or put another
`pactl` on its `PATH`.

So the risk in any rule source is an honest rule that is too loose. A
root-owned source does protect one thing: a careless or compromised shell
cannot loosen the rules for the person at the screen.

| Rules come from | Who can change them | What owning the shell gains | What owning the account gains |
|---|---|---|---|
| Compiled list | Domicile's reviewers, the distribution | Nothing new | Another compositor |
| The shell (#3358) | The shell | Any call, for whoever is at the screen | The same |
| A root-owned file, path set at startup | Root, and whoever sets the path | Nothing, unless it can set the path | Any rules, by pointing at another file |
| A root-owned file, fixed path | Root | Nothing new | Another compositor |
| polkit | Root | Nothing new | Another compositor |

## Why not a JavaScript file that Domicile runs

**Ownership does not prove root chose the file.** Measured on this host as a
normal user:

- `nix-store --add evil-policy.json` made a `root:root`, mode 0444 file in a
  root-owned directory, with contents the user chose. Nix lets users do this.
- In a user namespace (`unshare -Ur`), the user's own file has uid 0.

With a path that can be overridden at startup, an ownership check therefore
stops nobody on a Nix machine. Only a fixed path works, and then the
directory's permissions already do the job.

**A strict check refuses NixOS.** `/etc/static` is a symlink, and `/nix/store`
is writable by group `nixbld` with the sticky bit. "No symlinks, no
group-writable parent" fails on every NixOS file in `/etc`.

A correct check, if one is ever needed:

1. Start at `/` with an open directory descriptor, and open each component
   with `openat(O_PATH | O_NOFOLLOW)`.
2. `fstat` each descriptor: owner uid 0, and not writable by group or others,
   except for a sticky directory.
3. Follow symlinks by hand, only from root-owned directories, checking the
   target the same way.
4. Read from the checked descriptor, never by path again.
5. Take the path from the binary, not from argv, the environment or the config.

**The engine would sit next to the passphrase.** In the compositor, a rule
shares memory with the lock. QuickJS-ng is a 1.3 MB library and duktape
0.4 MB, both C. V8 is only in the engine, whose page the attacker drives. A
separate evaluator process is safest, and is what polkitd already is.

### Code in "any context"

A rule should read any fact it needs, but not run in every context. A rule
that evaluates code in the shell's page gets its answer from the program the
attacker drives. Facts must come from the compositor, or from a service that
the page cannot imitate.

## Prior art

- **polkit** does not check who owns its rules. It reads fixed directories and
  trusts their permissions. A rule that throws refuses. A rule that runs over
  15 seconds is killed, and `polkit.spawn` helpers over 10.
- **sudo** opens the file, then checks the descriptor: type, owner, not
  writable by others (`lib/util/secure_path.c`). It does not walk the parents;
  the path is fixed when sudo is built.
- **systemd** walks the path by descriptor and refuses a step from an
  unprivileged owner to another owner (`CHASE_SAFE` in `src/basic/chase.c`).
- **PAM** reads a service by name from a fixed directory. Domicile already
  relies on this.

The lesson: fix the path, and let directory permissions carry the trust.

## Can polkit use Domicile's state?

Yes. The caller of `CheckAuthorization` can attach details, and a rule reads
them with `action.lookup()`. A caller that is not root may do so when the
action names it in the `org.freedesktop.policykit.owner` annotation.

Tested with polkit 128 on a private bus in a sandbox, with this rule:

```js
if (action.lookup("member") == "MuteMic" &&
    action.lookup("call_active") == "true") return polkit.Result.YES;
return polkit.Result.NO;
```

| Case | Answer |
|---|---|
| `MuteMic`, `call_active=true` | Allowed |
| `MuteMic`, `call_active=false` | Refused |
| Another member | Refused |
| The rule throws | Refused |
| The rule runs a helper with `polkit.spawn` | Allowed, by the helper's output |
| Action with no owner annotation, details passed | Error |
| No `.policy` file | Error: not registered |
| The rule loops | Refused after 15 s. Another check waited 14 s |

A normal answer took 13–39 ms, including starting `pkcheck`.

That test ran the caller and polkitd as one user. A NixOS VM then ran the lane
as a machine would: polkitd in its own sandbox, the desktop and a service, each
as its own user.

| Case | Result |
|---|---|
| The rule asks the service with `busctl`, which says yes | Made, in 16–79 ms over two runs, and logged once per call |
| The service says no, or the rule throws | Refused |
| The rule loops | Refused after 2 s. The passphrase unlocked in 0.4 s meanwhile |
| Another user asks with a call's details | "Only trusted callers" |
| A machine without `lockRules` | Every call refused |

### Is it fast enough for a call to ring?

Yes. A VM of the phone, its 22 compiled phone entries removed and rules in
their place, against the compiled entries. Time from the call to the ring, and
from the tap to the answer:

| | Ring, idle | Ring, busy | Answer, idle | Answer, busy |
|---|---|---|---|---|
| Compiled | 0.05 s | 0.06 s | 0.06 s | 0.10 s |
| Rules, each question put | 1.1 s | 1.6 s | 0.14 s | 0.19 s |
| Rules, a waiting question put once | 0.16 s | 0.39 s | 0.07 s | 0.14 s |

polkitd answers one question at a time, in about 30 ms, and several readers in
the shell asked the same 28 questions before the ring. So a question that
already waits is not put again. A shell that reads once asks less still. These
are from a VM on a fast computer; the phone itself is not measured, and
`pkcheck` takes 40–50 ms there.

### What a rule can read

| Fact | Source |
|---|---|
| The whole call | Details from the compositor |
| User, groups, seat, active session | polkit's `subject` |
| Whether a call is up, or anything else a service knows | `polkit.spawn` of a program that asks the service, such as `busctl` |

`polkit.spawn` runs as `polkitd`'s user and holds up every other polkit check
while it runs. Use it for quick reads only. It reaches the system bus, not the
user's session bus.

### Why a rule does not call back into Domicile

A rule could ask Domicile for live state: Domicile passes its unique name on
the system bus as a detail, and the rule reads from it with `busctl`. In a test
on a private bus with an open policy, the answer followed the live value and
took 10–36 ms.

It is not built, because no rule needs it yet. Domicile knows whether the
desktop is locked and when input last came. The facts that rules want, such as
whether a call is up, live in other services, which a rule asks directly. If a
rule does need a fact of Domicile's, send it as one more detail first.

Domicile never runs JavaScript for a rule. Its only JavaScript is the shell's
page, which the attacker drives.

## Design

```
request while locked
  ├─ in READOUTS ────────────► run (no polkit)
  ├─ not a D-Bus call or match ► refuse
  ├─ on the deny list ───────► refuse
  └─ else ask polkit ── yes ─► run, and log it
                     └─ no, error, over 2 s ► refuse, `locked`
```

- **Actions:** `org.domicile.lock.dbus-call` and `org.domicile.lock.dbus-match`,
  with every default `no`. Their details are the request's fields, with `body`
  as JSON text. Two actions, so a rule for a call never lets the lock screen
  listen, and upstream can take calls alone.
- **A match names its sender.** One that does not hears every service, logind's
  and the Secret Service's included. So the media players' match, which has a
  path only, stays compiled.
- **A match outlives its answer.** It runs until the page stops it, so a rule
  cannot allow one only during a call. It must be able to start while locked:
  a shell that reloads there starts all of its matches again.
- **No processes.** A process has the user's whole account, and its argv says
  little about what it does. It still needs a readout.
- **No answer is remembered.** A rule may read a fact that changes, such as
  whether a call is up. polkitd runs one rule at a time, so asking in parallel
  gains nothing either.
- **What must work whatever the rules do stays compiled,** such as an emergency
  call, and what comes with each key, such as the PIN pad's tap.
- **Off unless installed.** The `.policy` file is a template that packagers
  install. Without it, polkit answers "not registered", and every call outside
  `READOUTS` stays refused.
- **The `.policy` names each user** as `unix-user:NAME`. polkit compares the
  owner with the caller's own identity, so a group does not work. The NixOS
  option `programs.domicile.lockRules` writes it.
- **Only yes counts.** An answer that asks for authentication is a refusal, and
  the request never allows interaction.
- **Never on the page's connection thread.** That thread also reads the
  passphrase. A slow rule there would stop the user from unlocking. A page that
  leaves while polkit decides starts nothing.
- **One question at a time, with a 2 second limit,** so a page cannot flood
  polkitd. A question over the limit keeps its place until polkitd ends it, up
  to 15 seconds, and calls made until then are refused.
- **A compiled deny list** holds whatever polkit says: the bus itself, systemd,
  logind, polkit, the Secret Service, KWallet, portals and Flatpak, by service
  or interface, and every unique name. Every service answers `Properties` and
  `ObjectManager` itself, so those are allowed, and the list judges the
  interface a property belongs to.
- **Names and paths only.** The bus takes a match as text, so a quote in one
  field could set another, and polkit would judge a different match.
- **Each call polkit allows is logged** at any log level, without its
  arguments.
- **Rules for a phone ship with Domicile,** in `distro/polkit/phone-*.rules`,
  each off until root turns it on. They are reviewed in the repository, as the
  compiled list is, and tested in polkit's own JavaScript engine.
- **What a desktop needs stays compiled:** battery, brightness, volume and
  media. A machine without polkit, or with a rule that hangs, keeps them. As
  rules, they would also need polkit to judge logind, processes and a match
  with no sender, which it is never asked about.

exists: `docs/architecture/LOCK-READOUTS-FROM-THE-SHELL.md` and its deny list
in commit `62cf2d4a` (#3358), reused here. The grammar from there is not
needed: a rule replaces it. `croshome/modules/nixos/plugd.nix` already writes
polkit actions and rules for the phone.

### Alternatives

| Option | Dynamic | New trusted code in Domicile | Verdict |
|---|---|---|---|
| polkit | Yes | One D-Bus call | Chosen |
| JavaScript file, own evaluator | Yes | Engine, sandbox, timeouts, facts API | Rebuilds polkitd |
| JSON or TOML list in `/etc/domicile` | No | Parser, grammar | Cannot say "only in a call" |
| NixOS option | No | A list as above | Useful only as a way to write the polkit rule |
| Root-installed service on the system bus | Yes, in the service | One prefix entry | Good for actions with state; see below |
| Compiled list only | No | None | Stays the base, and upstream's choice |

### Actions with state belong in a service

The microphone shows why a rule about one call is sometimes not enough.
callaudiod's `SelectMode` with any mode but "call" also unmutes the microphone
(`src/cad-pulse.c`, `cad_pulse_select_mode`). `phone-call-audio.rules` allows
the normal mode at any time, so someone at a locked screen can unmute it with no
call up. `parec` stays refused, so the page cannot record. A program already
recording would hear. A phone whose calls all run over IMS can leave that rule
off.

The lock screen's Mute therefore belongs to the service that owns the call.
imsd has `SetMuted(call, muted)` on the system bus:

- It silences one call's outgoing sound, and leaves the microphone itself alone.
  It refuses a call that is not up, so a rule can allow it at any time.
- A normal user cannot own a system bus name: this host answered "Access
  denied". Root's bus policy decides who may.
- It needs one line in the phone's own rule, and no change in Domicile.

## Upstream

Connor closed the shell-set list (#3358) on 2026-12-20: "Domicile, not the
shell, should decide what a locked desktop exposes", and "we'd rather keep that
bound in reviewed compositor code".

- polkit answers the first half. The shell gets no say.
- Nothing outside the binary fully answers the second. The deny list is
  reviewed code, but a loose rule from root still opens the desktop to whoever
  is at it.
- He took #2857's compiled readouts the day after, as #3441.
- His permissions plan (#3642, with #3748 and #3635) names each system call by
  purpose, "from the exact calls the lock screen already lists", and moves
  shells off raw D-Bus and processes. A file of argv and D-Bus patterns would
  not outlive that. An action per named purpose would.

So:

1. Run the polkit question and the phone's rules in the fork first.
2. Raise them upstream with that experience. Present it as "root may extend the
   list, as root already chooses the PAM service; off by default, bounded by a
   compiled deny list". The phone's rules are in the repository, so Domicile's
   reviewers still judge them.
3. Offer as compiled readouts only what must never wait for a rule, such as the
   PIN pad's tap. Keep plugd and imsd in the phone's configuration.

### Scope

Keep it to calls a locked desktop refuses. polkit could also judge shell
permissions or agents, but those have an owner upstream (#3636, #3638), and a
wider request is easier to decline.

## Plan

- [x] A call's mute in imsd
- [x] Ask polkit for a D-Bus call outside `READOUTS`, off the connection
      thread, with the time limit
- [x] Deny list
- [x] NixOS option that writes the `.policy` file and the rules
- [x] Test in a VM, with polkitd, the desktop and a service as three users
- [x] Rules for a phone, one switch each
- [x] Remove the phone's own entries from `READOUTS`, but for the PIN pad's tap
      and the card profile
- [x] Measure the ring on the phone itself: 0.26 and 0.27 s from imsd's call to
      the ring, two calls to an idle Fairphone 4. Three questions come before
      it, about 50 ms each. At rest the locked phone asks about its battery
      only: 6 questions in one minute. With a shell that polled, and 10 to 12
      questions, it was 0.38 and 0.50 s. No time exists from before the rules
- [ ] Emergency calls from a locked screen, compiled: refused today. See
      `EMERGENCY-CALLS-WHILE-LOCKED.md`

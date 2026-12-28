# Agents

Agents such as Claude Code drive the desktop through `domicile mcp`
([CLI.md](CLI.md#domicile-mcp)). The user decides what each one may reach,
sees it in the bar the whole time it's in, and can stop it.

## For users

The user guide's [Agents](use/AGENTS.md) page is the short version of this.

1. Add the server to the agent:
   `claude mcp add --scope user domicile -- domicile mcp`.
2. The first time the agent uses a tool, Domicile asks: **Let Claude Code use
   your desktop?**
   - **Full control**: every window, the pointer and keyboard, and with
     them any app or program. A red warning says it hands the agent the
     computer, and the button reads **Give full control**.
   - **Only these windows**: the windows you check. The agent reads and drives
     them through their accessibility trees and their own screenshots, and
     never moves your pointer or types elsewhere. Private browser windows are
     never offered.
   - Either way, an agent never sees a private window: its desktop
     `screenshot` blacks each one out, labeled "Contents hidden: private
     window", and `list_windows` lists it without its title or address. With
     full control it can still run a program that takes its own screenshot.
   - **Remember for Claude Code**, shown with full control, lets it in
     from then on without asking.
   - Cancel, or a minute without an answer, refuses it.
3. While it's in, a violet pill with its name sits in the bar. Every session
   shares the one pill, which counts them when there are several and reads
   "Agents" when they're different agents. Click it to see what each can reach
   and did last, **Change** to give it more or less, and **Stop** to end it.
   **Stop all** ends every session. Canceling a change keeps what it has.
4. An agent you cancel or stop is refused from then on, until you ask it to
   try again: its `ask_to_use_desktop` tool, or its next session, asks again.
   After a stop it asks even when it is remembered, until the desktop
   restarts.
   An agent done with the desktop, or about to wait on something else, ends
   its own session with `stop_using_desktop`. An agent that calls nothing for
   two minutes is let go the same way. Its next tool call asks again, as its
   first did; a remembered agent is let in without asking.
5. **Settings › Agents** lists each agent connected now or remembered, with
   what it reaches and when it was last used. **Stop** ends its sessions;
   **Forget** makes it ask again.
6. While any agent is in, apps are told to build accessibility trees (AT-SPI's
   `IsEnabled`), so Qt, Firefox and similar apps can be read as text. It goes
   back off when the last agent leaves, unless it was on before, or when the
   desktop next starts if it ended with an agent in. An app started before may
   need a restart. Filling in a login in an app that waits for it turns it on
   too, until the desktop next starts.

Agents are refused while the desktop is locked: every tool but
`stop_using_desktop` answers that it is. While any agent is in, the
desktop does not blank or lock on its own ([IDLE.md](IDLE.md#agents)).

Each agent session has its own seat: a pointer and a keyboard that never move
the user's ([AGENT-SEATS.md](architecture/AGENT-SEATS.md)). `click`,
`move_pointer`, `drag`, `scroll`, `key`, `type_text` and `focus_window` run on
it, as `domicile pointer --agent <session>` and the like:

- They reach native windows and browser windows at desk positions, so an
  agent can draw on a canvas, drag between pages, or use anything else a
  tree doesn't show. Over the shell they are refused, pointing the agent at
  the `browser_` tools on window `shell`.
- One seat drives an app at a time. They are refused in an app the user's
  keyboard is in, or for the pointer tools, their pointer. A browser window
  the user's keyboard is in, or another agent holds, refuses them too.
- The user wins, on real use only: their click, touch or key in a window
  takes it from the agent. Focus alone takes nothing, nor does their pointer
  passing or scrolling over it, which only moves the agent's pointer off a
  native window meanwhile. A window the user took, or the shell took with
  `domicile.seats.takeOver`, refuses the agent until the shell gives it back.
- An agent refused a window the user is in, or took from it, can ask for it
  with `ask_for_window`, saying why. The shell shows the ask on the window.
  **Hand over** moves the user's keyboard off it and lets the agent's pointer
  and keyboard use it, until the user clicks or types there again; their
  pointer passes over a native window meanwhile. **Not now** refuses the agent, which
  can't ask for that window again for a minute. Unanswered, the ask ends
  after two minutes.
- The seat has its own clipboard and middle-click selection. An app the
  agent types in copies to and pastes from the agent's, never the user's,
  and the clipboard history leaves them out. They go when the session ends.

Every tool that acts on a window (`close_window`, `key`, `type_text`, and the
`browser_` and `app_` tools) takes a `window`, by its `list_windows` id, and
`send_shell` takes `--window <id>` in the words of a command that acts on a
window. Left out, it acts on the window the agent's own keyboard is in, never
the user's. Given one, the agent's keyboard takes it first, as `focus_window`
does, so a window the user is in is refused.
`send_shell` runs a shell command on that window at once: the compositor sends
the shell only a command on a window the agent's seat holds, and Manganese runs
its window commands, such as `move container to workspace <name>` or
`floating toggle`, that way. A command that acts on the desk rather than a
window is refused, except one the shell marks `agent: true`, which acts on the
agent's own windows: Manganese's `workspace 9` opens the agent's next windows
there and changes no screen.
`open` and `exec` open what they open on the agent's own workspace, one the
user isn't on, unless the agent passes `show_to_user`: each sends the shell
`workspace own` or `workspace with_user` first, so the rule holds for clients
that never show the server's instructions. One that shows the user a window
answers with its id once it opens, and sends `workspace own` then, so only that
window opens beside the user's.
The `browser_` and `app_` tools act by ref and run any time. The `browser_`
tools reach a browser window through DevTools on its own page, which gives
that page focus of its own: the user's focus stays where it is, and typed
text goes to the agent's page, never the one the user is typing in.
Each `browser_` act in a window's own page, and each `app_` act, also gives
that window the agent's seat keyboard, as a hand's click or typing would, so
the shell shows the window as the agent's and `key` and `type_text` type there.

`browser_eval` runs an agent's JavaScript in a page, a view, or the shell's
own page. It takes the whole desktop: a script could take a shared window to
another site. It never reaches a private window, and reaches the shell only
while none is open, since the shell's page holds their titles. A
script left running in the shell could still see one opened later: the whole
desktop is full control. Blocking script there
would protect nothing, since the whole desktop already lets an agent start
any program.

A file chooser an agent's click or key opens, such as an upload button's,
goes to the agent, never to a picker in the user's shell. The act says the
page waits on it, and `browser_choose_files` answers it with absolute paths
or cancels it. Paths take the whole desktop: with only some windows, it only
cancels. The user's own press or key in that page sends its next
chooser to the shell again.

### Full control without asking

A desk nobody can answer the dialog on, such as a remote machine a developer
works on, starts with `domicile --agents-full-control`
([CLI.md](CLI.md#domicile-shell)). Every agent that asks is then let in with
full control, as a remembered one is, though none is remembered for it.

- Only the command line that starts the desk sets it. No config key,
  `domicile` command, MCP tool or agent can turn it on.
- The launcher warns on the terminal or in the journal, and the compositor
  logs each agent it lets in this way.
- The shell is told with the portal requests (`agents_full_control`;
  `domicile.portals.agentsFullControl` in the SDK). Manganese's bar shows an
  outlined "Agents: full control" pill the whole time, and the violet pill
  wears a warning while one is in, paused or not.
- The first stop of any agent ends it for the rest of the run: every agent
  asks again, under any name, since an agent names itself. Agents it let in
  are stopped too, since the user never let them in. A compositor
  restarted after a crash asks too (the stop writes a file in the runtime
  directory). On a desk nobody answers, agents stay out until the desk
  restarts.

### Agents that sign in

An agent that connects to a URL, rather than running `domicile mcp` itself,
uses `domicile mcp --http 127.0.0.1:7465`
([CLI.md](CLI.md#over-http)). The first time it connects, it opens a page
that waits while the desktop asks whether to let it sign in. Page and dialog
show the same number: **Allow** signs it in. It still asks, as above, before it uses anything.

### Agents on the web

An agent on the web, such as claude.ai, can't reach a desk behind a router.
Turning on **Connect from the web** in Settings › Agents (`agents.web`,
[SHELL-CONFIG.md](SHELL-CONFIG.md#agents)) has the desktop run `domicile mcp
--relay` ([CLI.md](CLI.md#through-the-relay)), which dials out to a relay
(below). Settings then shows the desk's address,
`https://<label>.mcp.domicile-desktop.com/mcp`, with a Copy button, to add to
the agent as a custom connector, and whether it is ready. When it can't get
ready it says why, with **Try again**. Signing in and
asking work as above. Each agent signed in is listed there too: **Sign out**
drops its tokens and forgets it, so it asks to sign in and to be let in again.

## Design

```
agent ── MCP (stdio) ── domicile mcp ── domicile agent <name> ── control socket
                             │                                        │
                             │ every tool call is checked             supervisor
                             │ against the grant                      │ (agent_lending)
                             ▼                                        ▼
                        domicile <verb>                  compositor: system call `agent`
                                                          │ portal queue: `agent` dialog
                                                          │ capturing: `agent` session
                                                          ▼
                                                        shell (PortalDialogs, bar)
```

- **The desk holds the grant; `domicile mcp` enforces it.** `domicile mcp`
  runs `domicile agent <name>` on its first tool call and holds it for as long
  as it serves. That connection is the grant: while it's open the session is
  listed. When the user refuses the agent or stops it, `domicile agent` exits
  3, and `domicile mcp` refuses every call until the user asks for the agent
  again. Any other end, such as the compositor restarting before or after the
  user answers, makes the next tool call ask again. Each tool call checks the grant first
  (`mcp::guarded`). With only some windows, `list_windows` lists only those,
  `close_window` and the browser and app tools take only those, and every tool
  that reaches the whole desk is refused. The app tools act only on elements
  `app_snapshot` showed in that window.
- **It guards consent, not a hostile process.** A local agent that can run
  `domicile` itself can bypass `domicile mcp`; so can anything else running as
  the user. The ask is about the user knowing and choosing what an agent they
  connect may touch. A remote agent reaches the desk only through
  `domicile mcp`, which holds the grant.
- **The ask is a portal dialog, though no portal asks.** The `agent` system
  call (`SystemRequest::Agent`) puts a `PortalKind::Agent` dialog in the queue
  every portal uses, so a shell draws it with its other dialogs and a shell
  that doesn't know it refuses it like any unknown kind. The answer is
  `PortalAnswer::Agent { reach }`; the compositor drops windows the dialog
  didn't offer (`domicile-agents`).
- **A session is a capturing session.** `CapturingKind::Agent` carries the
  agent's name, its reach and its last five actions, newest first. The shell
  stops it with the stop every session takes. `domicile mcp` reports each
  action as one line, such as `Clicked in Notes`, never what it typed.
- **An agent on this computer names itself.** Its name comes from the
  client's `initialize` (`clientInfo.title`, else `name`) and is not checked.
- **An agent that signs in is named for its site.** Its name is the one it
  registered, then every site its sign-in may go back to, such as "Claude
  (claude.ai)" (`oauth::Auth::named`), whatever its `initialize` says. Both
  are its own word, so it is remembered, and a stop holds, by its sign-in as
  well (`AskingAgent`): another that signs in under the same name is asked
  about.
- **Only the whole desk is remembered.** A list of windows means nothing in
  the next session, so `PortalAnswer::Agent { remember }` is refused with
  windows. The compositor keeps remembered agents, by name and sign-in, with when each was
  last let in, in `$XDG_STATE_HOME/domicile/agents.json` (`domicile-agents`).
  A file it can't read remembers nobody, so each agent asks again. An agent
  on this computer that calls itself a remembered name is let in: it already
  runs as the user.
- **A change asks again, from the session.** `PortalAnswer::Change` on an
  agent session puts the dialog up again, with its reach picked and
  `current` set. Its answer replaces the reach, and the holder of the grant
  gets `SystemEvent::AgentReach`, which `domicile agent` prints as another
  line and `domicile mcp` applies from the next tool call. The whole desk
  with Remember on remembers it; anything else forgets it.
- **Settings lists and forgets through system calls.** `agents` lists
  sessions and remembered agents, `stop_agent` ends a session and
  `forget_agent` forgets a name. `domicile list-agents`, `stop-agent` and
  `forget-agent` are the same, and Settings' host calls them on the control
  socket. All three are refused to apps. While the desk is locked, only
  `stop_agent` works.
- **Private windows are never offered, nor seen.** The dialog lists every
  window but private browser windows, the engine refuses DevTools on them
  anyway, and `list_windows` lists them with no title or `url`. `screenshot`
  runs `domicile screenshot --hide-private`: the supervisor asks the engine's
  command socket for `private_areas` before and after the shot, and blacks out
  both, so one that moves meanwhile stays hidden. The engine answers each
  private page the shell shows, and what each element of the shell's marked
  `data-domicile-private` draws (through open shadow roots), such as a private
  window's title and tab icon: its box and its descendants', shadows and
  outlines included, and nothing while it is not drawn, under `opacity: 0`,
  `visibility: hidden` or `clip-path: inset(50%)`. A private page's popups, such as a
  `<select>`'s list, are its own widgets and are blacked out with it. When it can't say, the
  screenshot is refused. Reading the shell as window `shell`,
  `browser_snapshot` puts "(hidden: private window)" in place of each marked
  element, and of any name or value holding a private window's title or
  address, as a tab's button does; `browser_screenshot` of the shell is
  refused while it shows a private window.
- **Signing in is allowed on the desk; the dialog still decides.**
  `domicile mcp --http` is its own OAuth 2.1 authorization server
  (`mcp::oauth`): dynamic registration, PKCE S256 only, and an authorization
  page that waits while the desk asks "Let <client> sign in to your
  desktop?" through its own `Access` portal, naming the site it goes back
  to (redirects with a user in the address are refused) and a four-digit
  number the page shows too, so the user allows their own browser's request
  and someone who merely has the URL can't sign in. The page reloads itself (no script) holding a secret ask id, bound to that
  request's client, redirect, challenge and state; an answer lets in once.
  One ask at a time, two minutes to answer; someone with the URL can keep
  that one ask busy, but not get past it. A token only reaches `/mcp`;
  each session is an `Agent`, as on stdio, on a thread of its own, and asks
  at its first tool call. Access tokens last an hour and refresh tokens
  rotate: one works until its client uses either token it got for it, so an
  answer lost on the way signs nobody out.
- **A conversation is one agent, however many sessions it opens.** ChatGPT
  opens a session for each tool call, and names its chat in the call's
  `_meta["openai/session"]`. A tool call that names a conversation goes to
  that conversation's `Agent`, shared by every session of the same signed-in
  client in it, so a chat asks once, shows one pill, and `stop_using_desktop`
  ends it whichever session sends it. A call that names none goes to its
  session's own `Agent`, which is how Claude, with one session per chat,
  stays per chat. Conversations, like sessions, end after 30 minutes unused.
  The first tool call of each session logs its client and its `_meta` keys,
  to see what another client names its chats with. The `Host` and `Origin` checks keep
  a web page on another site from reaching a server on `localhost`.

## The relay

Agents on the web, such as claude.ai, connect from the internet, and most
desks are behind a router. `domicile-relay` (`platform/agents/relay`, `nix
run .#relay`) runs on a server and passes their connections to the desk
without being able to read them:

```
claude.ai ── TLS for <label>.<zone> ──▶ relay :443 ──── spliced ────▶ desk
                                          │  reads only the            ▲
                                          │  ClientHello's name        │ dials out; opens one
                                          └── "open <token>" ──────────┘ connection per client
```

- **A desk's address is named for its key.** The desk dials the relay's desk
  port over TLS, checks its certificate, sends its Ed25519 public key and
  signs a challenge; its address is `<label>.<zone>`, the label 16 base32
  letters of the key's SHA-256. Nobody can take an address without its key. A
  desk dialing in again replaces its old connection. Each connection it opens
  back is checked the same way.
- **TLS ends on the desk.** The relay reads the server name from the
  ClientHello, which is sent in the clear, asks the desk on its connection to
  open one back with a one-time token, and splices the two, the ClientHello
  first. A client for no desk, or for a name outside the zone, is hung up on.
  So is a connection past the most the relay holds, one that doesn't open
  within 10 seconds, and one silent for an hour. The limits are constants in
  `platform/agents/relay/src/lib.rs`. There is none per address: many users'
  agents connect from the same few.
  So the relay holds no key that decrypts what the agent and desk say; the
  desk holds the certificate for its address.
- **Its operator could still get a certificate for an address,** since they
  run the zone's DNS, and with it read and change what its agents and desk
  say. Certificate Transparency logs would show it.
- **Each address needs its own certificate.** Let's Encrypt allows 50 a week
  per registered domain, so a zone shared by many desks needs to be on the
  Public Suffix List.
- **The desk's side** (`domicile mcp --relay`, `domicile_mcp::web`) keeps its key,
  its ACME account and its certificate in
  `$XDG_STATE_HOME/domicile/relay.json`, readable only by its user. It gets
  the certificate from Let's Encrypt with TLS-ALPN-01: the authority connects
  to the address through the relay, and the desk answers `acme-tls/1` with
  the challenge's certificate, so nothing about the zone's DNS is needed. It
  renews with a third of the certificate's life left, retries hourly, dials again when the relay hangs up,
  waiting up to five minutes, and sends a blank line every 30 seconds so a
  quiet connection isn't dropped. Each connection's TLS ends on the desk, and
  what's inside goes to the HTTP server on 127.0.0.1.
- **Domicile's own relay is `mcp.domicile-desktop.com`,** on fly.io
  (`platform/agents/relay/fly.toml`), deployed by `.github/workflows/relay.yml`
  each time main changes it. Set up once: `fly apps create domicile-relay`,
  `fly ips allocate-v4`, and the `publish` environment's secret
  `FLY_API_TOKEN` from `fly tokens create deploy -a domicile-relay`. Desks
  dial it on 7445, where fly.io ends TLS with a certificate the deploy asks
  for; the zone's `_acme-challenge` CNAME is the one `fly certs setup` names.
  7444 takes desks from before 1.4.0 in plain TCP.
- **Anyone can run another.** It needs two ports, a wildcard DNS name for the
  zone, and one process, since a desk and the agents reaching it must meet on
  the same relay. It speaks plain TCP to desks, so put TLS in front of
  it, or give desks `tcp://<host>:<port>`.
- **`--timings` says where an agent's call waits.** As each client's
  connection ends, the relay says on stderr when it reached each step (its
  hello, asking the desk, the desk opening) and when each burst of bytes went
  each way, from its being accepted, on the relay's clock. It says no
  address and nothing sent, only sizes. Domicile's relay runs without it;
  add it to the `CMD` in `platform/agents/relay/Dockerfile` while looking
  into a slow agent, and read it with `fly logs -a domicile-relay`.

## Shells

`<PortalDialogs />` draws the dialog (`AgentDialog`) and lists a running agent
in its capturing indicator. A shell that shows agents itself, as Manganese's
bar does, passes `omitAgents`. The SDK parses the dialog as `PortalKind.Agent`,
answers it with `PortalAnswer.Agent(reach, remember)`, and lists a session as
`CapturingKind.Agent`. `body.current` is set when the dialog changes a running
agent, and `body.remembered` when the agent is remembered.
`domicile.portals.changeAgent(id)` asks again for a running agent;
`agents()` and `forgetAgent(agent)` back a settings page.

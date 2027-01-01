# Agent seats: agents with their own pointer and focus

Each agent session gets a seat of its own: a pointer, a keyboard focus and a
clipboard that never touch the user's. The user and any number of agents work
on the desk at once, each in their own windows. The user wins any window they
both want.

What the user sees, and what each tool reaches: [AGENTS.md](../AGENTS.md). The
`browser_` and `app_` tools act by ref and move no pointer.

Manganese shows a violet agent cursor with its name, a ring and name tag on
held windows, a "You're using this window" banner with Give back, and held
windows listed in the bar pill.

## Design

### Seats

- **The user's seat** is the one `wl_seat` clients see. The engine reads
  its devices, and the shell decides its pointer target and focus.
- **An agent seat** exists for each `domicile agent` grant and ends with it.
  The compositor decides its pointer target and focus. It has no devices: the
  MCP server drives it.
- **A seat holds windows.** An agent seat holds the windows it focused,
  clicked, scrolled or typed in, acted on by ref or opened, until the agent
  leaves or the window closes, but those the user took. Its `holds` is the one
  place that says a window is an agent's: the shell marks what it lists. The
  user's seat holds every other window. One seat holds a window at most: the
  last to act there. The user keying or pressing in any window it holds,
  native or browser, takes it (see Taking over). Driving rights stay narrow:
  `list-windows`' `held_by`, shell commands and `--window` count only the
  window its pointer or keyboard is in.

### One `wl_seat` per client

Clients still see one `wl_seat`. Each client is driven by one seat at a time,
and the compositor sends that seat's events down the client's existing
`wl_pointer` and `wl_keyboard`:

- An agent focusing a window of client C sends C `wl_keyboard.enter` for that
  window. Client D, where the user types, keeps its own `enter`. Each client
  sees a consistent single seat.
- Both seats' windows are `activated`, so both render and take input as
  focused.
- While the user's keyboard is in a client, or for the pointer tools their
  pointer, the agent can't drive any window of it with the seat. It gets "the
  user is using this app" and falls back to refs.

Multiplex over a second `wl_seat` global because Chromium, Electron and
Firefox bind only the first seat, and GTK and Qt treat several as one person.

Smithay's `Seat` sends only to resources bound to its own global, so this
needs a change in the Smithay fork: a seat that borrows another seat's
resources per client.

### What each kind of window gets

| Window | Agent pointer and keys |
|---|---|
| Native Wayland | Agent seat, multiplexed |
| Browser and Electron windows | Agent seat at desk positions, routed compositor → browser (patch 0277); refs through CDP on the window's own page (the `browser_` tools), which moves neither the engine's pointer nor its focus (patch 0276) |
| X11 apps | Agent seat, multiplexed. xwayland-satellite is one client, so one seat drives every X11 window at a time: refused while the user is in any of them |
| The shell | Refs only (`browser_*` on window `shell`) |

### Browser windows at desk positions

The engine draws every browser window inside the shell's one Wayland
surface, so the compositor can't send a seat's events to a browser window as
it does to a client. It asks the browser instead:

- When an agent's pointer is over the shell's surface and no client window,
  the compositor sends `agent_input` on the control channel: the seat, a
  serial, the input (a pointer move to a desk point, a button, a scroll, a
  key, a focus, or the agent leaving the pages), and the windows the agent
  is barred from (the ones the user took, and the ones other agents hold).
- The browser hit tests the desk point through the shell's views to the
  widget under it. A point that lands in the shell's own page is refused:
  agents act on the shell by ref. A point in a browser window, its views or
  its popups is sent to that widget in its own coordinates, keeping the
  user's focus (patch 0276), and gives that window's page focus of its own
  for the agent's keys.
- Keys go to the page the agent last clicked or focused, as evdev codes
  through the desk's keyboard layout: a key down, the character it types,
  and a key up.
- A page an agent's keyboard is in runs as shown wherever the shell puts its
  window, `display: none` on a workspace nobody is looking at included: it
  draws, runs its frames and timers, and is `visible` to its scripts, until
  the keyboard leaves. Each `devtools` call does the same for its page until
  it answers. A page nobody draws presents no frame, so a `devtools`
  `Page.captureScreenshot` also lists its window as captured (`isCaptured`)
  until it answers, as the desktop's own screenshot of a window does. A shell
  lays a captured window out, where nobody sees it if it must, and the picture
  is the page's next frame. A shell that ignores `isCaptured` leaves the
  screenshot waiting until it times out.
- A page that runs as shown is still not laid out while its shell hides it,
  and the agent's click at one of its elements, by the box DevTools gives it,
  misses. So a shell lays out the hidden browser windows an agent may drive:
  manganese, those a seat holds and those an agent opened while any agent is
  let in, under the wallpaper (`unseenOf`). A browser window the user opened
  that an agent first clicks into, on a workspace nobody is looking at, is
  laid out only once the agent's keyboard follows that click, so that first
  click by ref still misses.
- A popup an agent's input opens, such as a `<select>`'s list, grabs nothing
  of the user's: no mouse capture, and the shell's view hands it none of the
  user's keys (patch 0311). Upstream's grab sent the user's next click
  anywhere to the popup, which only closed it and focused the agent's page.
  The agent's keys still reach it through its page. Upstream still closes
  it when the user presses in its page, when its page loses a focus the
  user gave it, or when another popup opens over the same shell.
- A popup is drawn over the whole desk, whatever covers its page, so a list
  opened in a window laid out under the wallpaper showed on the user's
  screen. A shell marks such a page `<webview unseen>` (manganese: a covered
  tab, a hidden workspace's window, every window in the overview), and the
  engine hides its popups (patch 0335). An agent's stays open, hidden, and
  shows again when the shell drops `unseen`; the user's own closes.
- The menu an agent's right click opens, and an Electron app's popup menu, are
  the shell's to draw. Manganese draws them in the window, without the user's
  keyboard or focus (`AgentMenu`), and not at all while the window is unseen:
  a `browser_click` in the shell lands on whatever is on top there. The event
  doesn't say who clicked, so it goes by whether the user is in the window
  (`useMenuOpener`). "Open in new window" is left out, as that window would be
  the user's.
- A drag that starts from an agent's press is carried page to page by the
  browser, never as a platform drag that would move the user's pointer
  (patch 0277).
- The browser answers each ask with `agent_input_reached`: the window it
  reached, or why it refused. The compositor holds the agent's next steps
  until it does, so the agent's tool call answers with the real outcome.
- The person wins here too. The browser watches the user's own presses and
  the keys a page gets (`WebViewGuest`'s `KeyDelivered`); one in a window an
  agent holds (the `seats` line's `holds`, which the browser reads too) is
  reported with `person_in_agents_window`, and the compositor takes it from
  the agent, as it does for a client window. Their pointer
  moving over it takes nothing (`TakenBy` in
  `components/domicile/browser/agent_seat_takeover.h`), nor does their press on
  what the shell draws over it, such as the overview or a dialog: the browser
  asks the shell's page where a press goes (`DomicileFindPressedWidget`).

### Taking over

- The user wins, on real use only. Their click, touch, or key the window
  gets moves it to the user's seat at once, whether the agent was typing or
  pointing there or only used it, by ref or before. It is then taken, so the
  shell offers **Give back**. The agent's input in progress stops, and its
  next call there, raw or by ref, or in its popups, fails with "the user took
  over window …: wait until they give it back, then read it again before
  acting on it". Reads (snapshots, text) still work.
- Focus alone takes nothing. The shell's focus moving onto a native window
  an agent is in leaves the user's keyboard waiting outside the app, so the
  agent keeps it; their first key that isn't a modifier or a repeat, or
  their press, sends it in. Alt-Tab passing over a window, or the shell's
  own chords, take nothing. The keyboard also goes in once the agent leaves.
- The user's pointer moving or scrolling over a native window moves the
  agent's pointer off while it is there, since a client has one pointer
  focus, but takes nothing. Agent refs survive the scroll: a browser ref is
  scrolled into view and measured when the agent acts on it, and an app ref
  is an AT-SPI action.
- A taken window is recorded on the seat it was taken from, so it frees up
  when that agent leaves or the window closes.
- **Give back** returns it. **Take over** in the bar pill's list does the
  same as a click.
- A window an agent opens with `open` or `exec` starts held by the agent and
  does not take the user's focus. The compositor knows it by the process
  that `exec` started, or a descendant of it, and sends the seats before it
  announces the window, so `heldBy` is set when the shell first sees it. A
  shell opens such a window without focusing it. Manganese opens a tiled one
  in a group of its own beside the user's, so it shows, and still focuses one
  that opens on an empty workspace, where the user's keyboard has nowhere
  else to be.
- A window an app that was already running opens for such a program, as an
  Emacs daemon does for `emacsclient`, is the agent's too. The compositor
  finds the program by its connection to the app's Unix socket
  (`app_sockets.rs`), and gives each program one window. If the user is typing
  in that app, the agent holds the window without its keyboard. An app asked
  over D-Bus is not found this way.
- A URL an agent opens gets a new browser window. The engine lists it with
  `agent` set, so the shell opens it unfocused, and answers its id; `domicile`
  then puts the seat's keyboard in it, as `focus_window` does.
- A window a page opens (`target="_blank"`, `window.open()`) is listed with
  `opener` and no `agent`. Manganese opens it for the agent whose seat holds
  the opener, and for the user once they took the opener over.

### Asking for a window

An agent refused a window the user is in, or took, asks for it:

- `ask_for_window` runs `domicile ask-for-window --agent <session> <id>
  <why>`. The compositor puts `asking: { window, why }` on the seat and
  answers the call when the user does, or after two minutes.
- The shell shows the ask on the window and answers with
  `domicile.seats.answer(seat, window, handOver)`. Before handing over it
  moves the user's keyboard off the window, since a client has one keyboard
  focus. Handing over also gives back a taken window.
- Not now refuses the agent, and its next ask for that window within a
  minute, so it can't nag. The ask ends when the agent leaves or the window
  closes.
- Person wins still holds: the user's next click or key in the window takes
  it back. Until then a native window is lent: the user's pointer passes
  over it without entering it, so the agent's pointer keeps it, and their
  click there only takes it back. A browser window isn't: the browser takes
  the agent's input apart from the user's.

### Clipboard

Each seat has its own clipboard and primary selection. A client sees the
selection of the seat driving it, so an agent's copy never replaces the
user's clipboard. Clipboard managers (data control) and the clipboard
history see only the user's. An agent's selection ends with its session. Copying
between them is explicit: a future `clipboard_read` / `clipboard_write` tool.

Browser windows share the engine's one process clipboard, so the engine keeps
an agent's apart:

- A page an agent seat last pressed or keyed in, by DevTools or at a desk
  position, copies to and pastes from that seat's own in-memory clipboard
  (`AgentClipboards`, patch 0289). The user's press or key there gives the
  page back the desktop's. An Electron app's view is a page of its own, apart
  from its window's.
- `domicile mcp` sends its input methods with `call-devtools --agent <session>`,
  so the engine knows the seat. Without `--agent`, `domicile call-devtools`
  copies to the desktop's.
- The compositor never sees an agent's browser copies. They end with its
  session (`agent_input` `gone`), and are not shared with its native windows'
  selection. A page it left open has an empty clipboard until the user presses
  or keys in it.

### File choosers

A file request an agent's input sets off is the agent's to answer, never a
picker in the user's shell: an `<input type="file">`, a page's
`showOpenFilePicker()` or `showSaveFilePicker()`, or a download's save.

- Each browser window's page remembers who last pressed or keyed in it: an
  agent (DevTools input or its seat) or the person. A request made while an
  agent did is held for the agent; the shell gets no
  `domicile-file-chooser`.
- The agent reads it with `Domicile.fileChooser` and answers it with
  `Domicile.chooseFiles`, the engine's own `devtools` methods. A path that
  isn't there is refused and the request keeps waiting. A newer request
  cancels the older one.
- MCP: an act that leaves the page waiting says so, and
  `browser_choose_files` answers it.

### Shell primitives

Any shell can build the mockup's UX from these:

```ts
domicile.seats.list; // [{ id, name, pointer: {x, y} | undefined, focused, holds, taken, asking }]
window.heldBy; // agent seat id, or undefined for the user's
domicile.seats.takeOver(windowId);
domicile.seats.giveBack(windowId);
domicile.seats.answer(seatId, windowId, handOver); // an agent's `asking`
```

- `seats.list` lists agent seats only: the user's seat holds every window no
  agent seat does.
- The compositor sends the seats after each run of an agent's input and each
  take or give back, so the shell draws the agent's cursor in the page. The
  hardware cursor plane stays the user's.
- A window the user took (`taken`) stays theirs after their pointer and
  keyboard leave it, until given back.
- The person-wins rule is the compositor's default. Turning it off per window,
  e.g. to let a user watch without interrupting, is not built.

### MCP

- `click`, `move_pointer`, `drag`, `scroll`, `key`, `type_text` and
  `focus_window` use the agent's seat.
- Every `browser_` and `app_` act runs `domicile hold-window --agent
  <session> <id>` on its window, in a view too, before it sends the window
  anything, and doesn't act when the seat can't hold it. An agent shared only
  some windows has no seat, so holds nothing. The seat holds the
  window with neither its keyboard nor its pointer, so the shell marks it from
  the start of the act, even in an app the user is in.
- Every tool that acts on a window takes an optional `window`; left out, it
  is the window the agent's seat keyboard is in (`focused_by` in
  `list-windows --json`), never the user's focus. The CLI does the same:
  `--agent` with no `--window` acts on the agent's focus.
- `send_shell` acts on a window the agent's seat holds, or on the agent's own
  desk, and doesn't wait. `SystemRequest::SendShell` names the agent session,
  and its words maybe `--window <id>`; the compositor fills in the seat's
  focus when they name none, checks the seat holds it, and names it as the
  shell knows it. The shell hears `agent` (the seat id) beside `window`. With
  no window, only a page with a command marked `agent` hears it.
- An agent keeps its windows off the user's workspace with a workspace of its
  own: manganese takes an agent's `workspace <name>` as that, and opens every
  window the agent's seat opens there without changing any screen. An agent
  that chose none gets the last empty workspace no screen shows, so one that
  never read the MCP instructions keeps out of the way too. `workspace
  with_user` opens its windows beside the user's instead; the MCP's `open`
  and `exec` send it for `show_to_user`, then `workspace own` once the window
  shows, and `workspace own` otherwise.
- `list_windows` adds `held_by` and `focused_by`.

## Key decisions

- **Multiplex over extra `wl_seat` globals**, because most clients bind only
  the first seat.
- **One seat per client at a time**, because a client has one focus. Two
  windows of one app can't be split between the user and an agent.
- **Person wins**, so an agent can never lock the user out of a window.
- **The browser routes an agent's input in browser windows**, because only
  it knows what is under a desk point inside the shell's surface. The
  compositor still owns the seat, and the browser answers each step.
- **A window an agent works in stays shown**, because agents are most
  useful on a workspace the user isn't watching, and a hidden page stalls.
  The browser keeps it shown, so no shell has to draw it somewhere.
- **An agent's file chooser skips the shell**, because the agent can't use a
  picker drawn in the user's shell, and the picker would interrupt the user.
- **The shell draws agent cursors**, because there is one hardware cursor
  plane per CRTC and the page already knows where windows are.

## Plan

- [x] Smithay fork: a seat that sends through another seat's resources for a
      client
- [x] compositor: agent seats per grant, per-client routing, person-wins
      takeover (`src/agent_seats.rs`)
- [x] compositor: emulated input tagged with its seat (`ChromeMessage::Emulate`
      names the grant)
- [x] compositor: a selection per seat (Smithay `share_selection_devices`)
- [x] engine: CDP input for browser windows leaves the user's focus (patch
      0276): a press sent to a window's own page target does not focus its
      WebContents, and keys and text go to the frame focused in that page
- [x] protocol and SDK: `seats`, `heldBy`, `takeOver`, `giveBack`
- [x] MCP: raw tools on the agent seat
- [x] MCP: `heldBy` in `list_windows` (`held_by`)
- [x] manganese: agent cursor, ring and name tag, "You're using this
      window" banner with Give back, held windows in the agent pill
- [x] new windows from an agent's `open`/`exec` start held by it
- [x] engine and compositor: an agent seat's pointer, buttons, scrolls,
      keys and drags reach browser windows at desk positions
      (`agent_input`, patch 0277); the shell refuses them; the user's press
      or key takes the window
- [x] manganese: ring, name tag and cursor on browser windows too
- [x] engine and MCP: an agent's copies and pastes in browser windows use
      its own clipboard (patch 0289)
- [x] engine and MCP: file choosers an agent's input opens wait for the
      agent (`Domicile.fileChooser`, `Domicile.chooseFiles`,
      `browser_choose_files`)
- [x] an agent asks for a window the user is in (`ask_for_window`,
      `asking`, `seats.answer`); manganese asks on the window

## Open questions

- **Several people on one desk** (a second mouse and keyboard, a remote
  desktop session as its own seat). Recommend later, on the same seats: it
  needs the engine to tag devices with seats and the shell to route per seat.
- **Agent seat over the shell.** Recommend refs only. Raw input to the page
  would need a second focus in the engine.

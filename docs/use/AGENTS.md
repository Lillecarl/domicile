# Agents

Claude Code, claude.ai and other AI agents can use your desktop: open apps,
read windows, click and type. You choose what each one can reach, see it in
the bar while it works, and can stop it at any time.

## Claude Code

Add your desktop to Claude Code, in a terminal:

```sh
claude mcp add domicile -- domicile mcp
```

Other agents that run on your computer take the same command, `domicile mcp`.

## Codex

Add your desktop to Codex, the app or the CLI, as a local server in
`~/.codex/config.toml`:

```toml
[mcp_servers.domicile]
command = "domicile"
args = ["mcp"]
```

Use this rather than a ChatGPT connector when Codex runs on your desktop. A
connector's calls go through OpenAI's servers and take about 4 seconds each.
The local server answers in about a tenth of a second.

## claude.ai and ChatGPT

1. Open **Settings**, then **Agents**, and turn on **Connect from the web**.
   In the config file, that's `{ "agents": { "web": true } }`.
2. Copy your desktop's address from there.
3. Add it to the agent:
   - **claude.ai**: add it as a custom connector.
   - **ChatGPT**: turn on **Developer mode** in **Settings › Apps › Advanced
     settings**, then **Create** an app with the address as its MCP server
     URL and OAuth to sign in. For Codex on your desktop, use the
     [local server](#codex) instead.
4. Connect. Your desktop asks whether to let it sign in: click **Allow** if
   it shows the same number as your browser.

Each chat asks to use your desktop on its own, and has its own pill.

## Letting an agent in

The first time an agent tries to use your desktop, you're asked whether to
let it in:

- **Full control**: everything you can do. The agent can use every window,
  your pointer and your keyboard, run any program, read and change your files,
  run code in any page and in the desktop itself, and act as you on sites
  you're signed in to. Only give it to agents you trust.
- **Only these windows**: just the windows you check. The agent never moves
  your pointer or types anywhere else, and can't choose files to upload or
  save.
- **Remember**, with full control, lets it in from then on without
  asking.

Cancel to keep it out.

On a machine you can't reach to answer, such as a remote one you develop on,
start the desktop with `domicile --agents-full-control`. Every agent then
gets full control without asking. The bar shows "Agents: full control" the
whole time it's on. Stopping any agent turns it off until the desktop
restarts, and stops every agent it let in.

## While it works

A violet pill with the agent's name sits in the bar. With several sessions it
shows how many, and reads "Agents" when they're different agents. Click it to
see what each can reach and what it did last, **Change** to give it more or
less, or **Stop** to end it. **Stop all** ends every session.

A window the agent is using has a violet ring with the agent's name, and its
pointer is violet with its name too. The pill's panel lists the windows it's
using now: **Take over** makes one yours, and so does clicking, touching or
typing in it. Moving the pointer over it, scrolling it, or switching windows
past it with the keyboard leaves it with the agent.

Agents usually work on a workspace you aren't on, so they stay out of your
way, unless what you asked is better done in front of you. Their windows keep
working there while you can't see them, and a violet dot on the workspace's
number in the bar shows an agent is working there.

**Settings › Agents** lists every agent connected or remembered. **Stop** ends
it, **Forget** makes it ask again, and **Sign out** makes an agent on the web
ask to sign in again.

## Good to know

- Agents can't use your desktop while it's locked.
- An agent that does nothing for two minutes leaves your desktop, and its pill
  goes from the bar. If it comes back, it asks again, unless you told it to
  remember.
- An agent has a pointer and keyboard of its own, so it can click and type
  in one app or browser window while you work in another. It never moves
  your pointer or changes what you're typing in.
- An app an agent opens is the agent's from the start, and opens without
  taking you away from what you're doing.
- An agent copies and pastes on a clipboard of its own, so it never
  replaces what you copied, and what it copies stays out of your clipboard
  history.
- An app or browser window you're using is yours. Click or type in one the
  agent is using and it lets go at once. A banner on the window says
  **You're using this window**, the agent's pill turns amber and says
  **Paused**, and the agent waits until you click **Give back**, then reads
  the window again before it goes on. **Stop** on the banner ends the agent's
  session, as **Stop** in the pill's panel does.
- An agent that needs a window you're using asks for it on the window, with
  its reason. **Hand over** moves your typing off the window and lets the
  agent work there until you click or type in it again. **Not now** turns it
  away, and it can't ask for that window again for a minute. Unanswered, the
  ask goes after two minutes.
- An agent waits to run shell commands, like switching workspaces, until
  you've left the keyboard and mouse alone for 30 seconds.
- Private browser windows are never offered to an agent, and an agent's
  screenshots black them out, title, address and menus included.
- An agent you cancel or stop asks again the next time it tries.
- An agent can leave on its own when it's done, and its pill goes away. It
  asks again the next time it needs your desktop.

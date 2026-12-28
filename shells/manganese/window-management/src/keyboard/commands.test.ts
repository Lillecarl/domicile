import { describe, expect, it } from "bun:test";
import { KeyActionKind } from "@domicile-desktop/sdk/key-action";

import { parseCommand } from "./command";
import {
  addressBar,
  brightness,
  clearNotifications,
  DEFAULT_KEYBINDINGS,
  dictation,
  exec,
  fillLogin,
  focus,
  hints,
  idleInhibitor,
  keymap,
  launcher,
  layer,
  micMute,
  nightLight,
  notifications,
  overview,
  player,
  removeVirtualMonitor,
  reopen,
  screenshot,
  searchClipboard,
  stepWorkspace,
  terminal,
  tour,
  virtualMonitor,
  volume,
} from "./commands";

describe("manganese's command builders", () => {
  it("build the notification, idle and night light commands manganese parses", () => {
    expect([
      notifications(),
      clearNotifications(),
      idleInhibitor(),
      nightLight(),
    ]).toEqual([
      { args: ["notifications"], kind: KeyActionKind.SendShell },
      { args: ["notifications", "clear"], kind: KeyActionKind.SendShell },
      { args: ["idle-inhibitor"], kind: KeyActionKind.SendShell },
      { args: ["night-light"], kind: KeyActionKind.SendShell },
    ]);
  });

  it("build the tour command manganese parses", () => {
    expect(tour()).toEqual({ args: ["tour"], kind: KeyActionKind.SendShell });
  });

  it("build the hint commands manganese parses", () => {
    expect([hints(), hints(true)]).toEqual([
      { args: ["hints"], kind: KeyActionKind.SendShell },
      { args: ["hints", "window"], kind: KeyActionKind.SendShell },
    ]);
  });

  it("build the virtual monitor commands manganese parses", () => {
    expect([
      virtualMonitor(),
      virtualMonitor({ height: 1440, width: 2560 }),
      removeVirtualMonitor(),
    ]).toEqual([
      { args: ["virtual-monitor", "add"], kind: KeyActionKind.SendShell },
      {
        args: ["virtual-monitor", "add", "2560x1440"],
        kind: KeyActionKind.SendShell,
      },
      { args: ["virtual-monitor", "remove"], kind: KeyActionKind.SendShell },
    ]);
  });

  it("build the address bar commands manganese parses", () => {
    expect([
      addressBar("toggle"),
      addressBar("show"),
      addressBar("hide"),
    ]).toEqual([
      { args: ["address-bar", "toggle"], kind: KeyActionKind.SendShell },
      { args: ["address-bar", "show"], kind: KeyActionKind.SendShell },
      { args: ["address-bar", "hide"], kind: KeyActionKind.SendShell },
    ]);
  });
});

describe("manganese's default keys", () => {
  // Every default binding must parse, or that key does nothing.
  it("are every one a command manganese knows", () => {
    for (const [chord, action] of Object.entries(DEFAULT_KEYBINDINGS)) {
      const actions =
        action.kind === KeyActionKind.Hold
          ? [action.press, action.release]
          : [action];
      for (const { kind, ...sent } of actions) {
        expect(kind, chord).toBe(KeyActionKind.SendShell);
        if ("args" in sent) {
          expect(
            parseCommand(sent.args).match({
              Err: () => false,
              Ok: () => true,
            }),
            chord,
          ).toBe(true);
        }
      }
    }
  });

  it("are sway's: workspaces on Meta and a digit", () => {
    expect(DEFAULT_KEYBINDINGS["Meta+1"]).toEqual({
      args: ["workspace", "1"],
      kind: KeyActionKind.SendShell,
    });
    expect(DEFAULT_KEYBINDINGS["Meta+0"]).toEqual({
      args: ["workspace", "10"],
      kind: KeyActionKind.SendShell,
    });
  });

  it("take a screenshot on Print", () => {
    expect(DEFAULT_KEYBINDINGS.Print).toEqual(screenshot());
    expect(screenshot()).toEqual({
      args: ["screenshot"],
      kind: KeyActionKind.SendShell,
    });
  });

  it("dictate while Meta+M is held", () => {
    expect(DEFAULT_KEYBINDINGS["Meta+m"]).toEqual(dictation());
    expect(dictation()).toEqual({
      kind: KeyActionKind.Hold,
      press: { args: ["dictation", "start"], kind: KeyActionKind.SendShell },
      release: { args: ["dictation", "stop"], kind: KeyActionKind.SendShell },
    });
  });

  it("change the volume and brightness on the media keys", () => {
    expect(DEFAULT_KEYBINDINGS).toMatchObject({
      XF86AudioLowerVolume: volume("down"),
      XF86AudioMicMute: micMute(),
      XF86AudioMute: volume("mute"),
      XF86AudioRaiseVolume: volume("up"),
      XF86MonBrightnessDown: brightness("down"),
      XF86MonBrightnessUp: brightness("up"),
    });
    expect([volume("up"), micMute(), brightness("down")]).toEqual([
      { args: ["volume", "up"], kind: KeyActionKind.SendShell },
      { args: ["mic", "mute"], kind: KeyActionKind.SendShell },
      { args: ["brightness", "down"], kind: KeyActionKind.SendShell },
    ]);
  });

  it("play, stop and skip on the player keys", () => {
    expect(DEFAULT_KEYBINDINGS).toMatchObject({
      XF86AudioNext: player("next"),
      XF86AudioPause: player("play-pause"),
      XF86AudioPlay: player("play-pause"),
      XF86AudioPrev: player("previous"),
      XF86AudioStop: player("stop"),
    });
    expect(player("next")).toEqual({
      args: ["player", "next"],
      kind: KeyActionKind.SendShell,
    });
  });

  it("leave filling a login to the password manager's own keys", () => {
    expect(Object.values(DEFAULT_KEYBINDINGS)).not.toContainEqual(fillLogin());
    expect(fillLogin()).toEqual({
      args: ["fill-login"],
      kind: KeyActionKind.SendShell,
    });
  });

  it("search the clipboard on Meta+Shift+space", () => {
    expect(DEFAULT_KEYBINDINGS["Meta+Shift+space"]).toEqual(searchClipboard());
    expect(searchClipboard()).toEqual({
      args: ["search-clipboard"],
      kind: KeyActionKind.SendShell,
    });
  });

  it("swipe four fingers between the screen's workspaces", () => {
    expect(DEFAULT_KEYBINDINGS).toMatchObject({
      "swipe:4:left": stepWorkspace("next"),
      "swipe:4:right": stepWorkspace("prev"),
    });
    expect(stepWorkspace("next")).toEqual({
      args: ["workspace", "next_on_output"],
      kind: KeyActionKind.SendShell,
    });
  });

  it("swipe in from the touchscreen's side edges between its workspaces", () => {
    expect(DEFAULT_KEYBINDINGS).toMatchObject({
      "edge:left": stepWorkspace("prev"),
      "edge:right": stepWorkspace("next"),
    });
  });

  it("step between the scratchpad, the desk and the overview with four fingers up and down", () => {
    expect(DEFAULT_KEYBINDINGS).toMatchObject({
      "swipe:4:down": layer("down"),
      "swipe:4:up": layer("up"),
    });
    expect(layer("up")).toEqual({
      args: ["layer", "up"],
      kind: KeyActionKind.SendShell,
    });
  });

  it("open the launcher on Meta+T, as a new tab does", () => {
    expect(DEFAULT_KEYBINDINGS["Meta+t"]).toEqual(launcher());
  });

  it("reopen the window closed last on Meta+Shift+T", () => {
    expect(DEFAULT_KEYBINDINGS["Meta+Shift+t"]).toEqual(reopen());
    expect(reopen()).toEqual({
      args: ["reopen"],
      kind: KeyActionKind.SendShell,
    });
  });

  it("open the launcher by spreading three fingers", () => {
    expect(DEFAULT_KEYBINDINGS["pinch:3:outward"]).toEqual(launcher());
  });

  it("move focus where three fingers swipe", () => {
    expect(DEFAULT_KEYBINDINGS).toMatchObject({
      "swipe:3:down": focus("down"),
      "swipe:3:left": focus("left"),
      "swipe:3:right": focus("right"),
      "swipe:3:up": focus("up"),
    });
  });

  it("open the overview on Meta+O, a tap of Super or a four-finger pinch in", () => {
    expect(DEFAULT_KEYBINDINGS).toMatchObject({
      Meta: overview(),
      "Meta+o": overview(),
      "pinch:4:inward": overview("show"),
    });
    expect(overview()).toEqual({
      args: ["overview"],
      kind: KeyActionKind.SendShell,
    });
  });

  it("close the overview on a four-finger spread", () => {
    expect(DEFAULT_KEYBINDINGS["pinch:4:outward"]).toEqual(overview("hide"));
    expect(overview("hide")).toEqual({
      args: ["overview", "hide"],
      kind: KeyActionKind.SendShell,
    });
  });

  // The config's `terminal`; Domicile names no default one.
  it("open the desk's terminal on Meta+Return", () => {
    expect(DEFAULT_KEYBINDINGS["Meta+Return"]).toEqual(terminal());
    expect(terminal()).toEqual({
      args: ["terminal"],
      kind: KeyActionKind.SendShell,
    });
  });
});

describe("exec", () => {
  it("is Domicile's `exec`, which the SDK starts without the shell", () => {
    expect(exec("kitty", "--hold")).toEqual({
      argv: ["kitty", "--hold"],
      kind: KeyActionKind.Exec,
    });
  });
});

describe("keymap", () => {
  it("names the next keymap, or one by name", () => {
    expect([keymap("next"), keymap("us")]).toEqual([
      { args: ["keymap", "next"], kind: KeyActionKind.SendShell },
      { args: ["keymap", "us"], kind: KeyActionKind.SendShell },
    ]);
  });
});

import { describe, expect, it } from "bun:test";
import { desktop } from "./desktop/desktop";
import { FakeDomicileHost } from "./fake-host";
import { fireGlobalShortcuts } from "./global-shortcuts";

const TALK = { app_id: "org.example.App", chord: "Ctrl+Alt+t", id: 3 };

/** Push the chords applications hold, as the compositor does. */
const bind = (fake: FakeDomicileHost, shortcuts: readonly object[]) => {
  fake.dispatch("portalrequests", {
    data: JSON.stringify({ items: [], shortcuts, type: "portal_requests" }),
  });
};

const press = (fake: FakeDomicileHost, chord: string) => {
  fake.dispatch("shortcut", { chord });
};

const release = (fake: FakeDomicileHost, chord: string) => {
  fake.dispatch("shortcutrelease", { chord });
};

const recorded = (fake: FakeDomicileHost, name: string) =>
  fake.calls.filter(([called]) => called === name).map(([, ...args]) => args);

describe("fireGlobalShortcuts", () => {
  it("grabs each bound chord once and reports a press under its id", () => {
    const fake = new FakeDomicileHost();
    fireGlobalShortcuts(desktop(fake.host));
    bind(fake, [TALK]);
    bind(fake, [TALK, { ...TALK, chord: "Ctrl+Alt+m", id: 4 }]);

    press(fake, "Ctrl+Alt+m");
    press(fake, "Meta+Return");

    expect(recorded(fake, "grabShortcut")).toEqual([
      ["Ctrl+Alt+t"],
      ["Ctrl+Alt+m"],
    ]);
    expect(recorded(fake, "answerPortalRequest")).toEqual([
      [4, JSON.stringify({ kind: "pressed" })],
    ]);
  });

  it("reports a release under its id", () => {
    const fake = new FakeDomicileHost();
    fireGlobalShortcuts(desktop(fake.host));
    bind(fake, [TALK]);

    press(fake, "Ctrl+Alt+t");
    release(fake, "Ctrl+Alt+t");

    expect(recorded(fake, "answerPortalRequest")).toEqual([
      [3, JSON.stringify({ kind: "pressed" })],
      [3, JSON.stringify({ kind: "released" })],
    ]);
  });

  it("gives back a chord no longer bound, and reports nothing for it", () => {
    const fake = new FakeDomicileHost();
    fireGlobalShortcuts(desktop(fake.host));
    bind(fake, [TALK]);
    bind(fake, []);

    press(fake, "Ctrl+Alt+t");

    expect(recorded(fake, "answerPortalRequest")).toEqual([]);
    expect(recorded(fake, "ungrabShortcut")).toEqual([["Ctrl+Alt+t"]]);
  });

  it("stops, and gives back its chords, when the returned function is called", () => {
    const fake = new FakeDomicileHost();
    const stop = fireGlobalShortcuts(desktop(fake.host));
    bind(fake, [TALK]);
    stop();

    press(fake, "Ctrl+Alt+t");
    release(fake, "Ctrl+Alt+t");

    expect(recorded(fake, "answerPortalRequest")).toEqual([]);
    expect(recorded(fake, "ungrabShortcut")).toEqual([["Ctrl+Alt+t"]]);
  });

  it("gives its chords back while the desktop is locked, so the passphrase can hold them", () => {
    const fake = new FakeDomicileHost();
    fireGlobalShortcuts(desktop(fake.host));
    bind(fake, [{ ...TALK, chord: "grave" }]);

    fake.set({ locked: true });
    bind(fake, [
      { ...TALK, chord: "grave" },
      { ...TALK, chord: "a", id: 4 },
    ]);

    expect(recorded(fake, "ungrabShortcut")).toEqual([["grave"]]);
    expect(recorded(fake, "grabShortcut")).toEqual([["grave"]]);
  });

  it("grabs every chord applications hold again once the desktop unlocks", () => {
    const fake = new FakeDomicileHost();
    fake.set({ locked: true });
    fireGlobalShortcuts(desktop(fake.host));
    bind(fake, [{ ...TALK, chord: "grave" }]);
    expect(recorded(fake, "grabShortcut")).toEqual([]);

    fake.set({ locked: false });
    press(fake, "grave");

    expect(recorded(fake, "grabShortcut")).toEqual([["grave"]]);
    expect(recorded(fake, "answerPortalRequest")).toEqual([
      [3, JSON.stringify({ kind: "pressed" })],
    ]);
  });
});

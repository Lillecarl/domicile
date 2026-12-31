import { describe, expect, it } from "bun:test";

import { completeElectron, completeInstances } from "./complete.ts";
import { ELECTRON_SURFACE } from "./surface.ts";

const hooks = () => {
  const said: string[] = [];
  return {
    hooks: {
      absent: (why: string) => {
        said.push(`absent: ${why}`);
      },
      unsupported: (why: string): never => {
        said.push(`unsupported: ${why}`);
        throw new Error(why);
      },
      warn: (why: string) => {
        said.push(`warn: ${why}`);
      },
    },
    said,
  };
};

describe(completeElectron, () => {
  it("gives every module and member of Electron's Linux surface", () => {
    const electron = completeElectron({}, "Slack", hooks().hooks);

    for (const [name, { methods }] of Object.entries(ELECTRON_SURFACE)) {
      expect(electron[name]).toBeDefined();
      for (const method of methods) {
        expect(typeof (electron[name] as Record<string, unknown>)[method]).toBe(
          "function",
        );
      }
    }
  });

  it("keeps what the host has, and gives up on the app on a call to what it hasn't", () => {
    const { hooks: h, said } = hooks();
    const getName = () => "Slack";
    const electron = completeElectron({ app: { getName } }, "Slack", h);
    const app = electron.app as {
      getName: () => string;
      showAboutPanel: () => unknown;
    };

    expect(app.getName()).toBe("Slack");
    expect(() => app.showAboutPanel()).toThrow();
    expect(said).toEqual([
      "unsupported: Slack called app.showAboutPanel, which Domicile's Electron doesn't have yet",
    ]);
  });

  it("sets a member that keeps a private field, as LosslessCut sets app.name", () => {
    class App {
      #name = "host";
      get name() {
        return this.#name;
      }
      set name(name: string) {
        this.#name = name;
      }
    }
    const electron = completeElectron(
      { app: new App() },
      "LosslessCut",
      hooks().hooks,
    );
    const app = electron.app as App;

    app.name = "LosslessCut";

    expect(app.name).toBe("LosslessCut");
  });

  it("logs once a read of what Electron doesn't have, and gives undefined", () => {
    const { hooks: h, said } = hooks();
    const electron = completeElectron({ app: {} }, "Slack", h);
    const app = electron.app as Record<string, unknown>;

    expect(app.makeCoffee).toBeUndefined();
    expect(app.makeCoffee).toBeUndefined();
    expect(app.then).toBeUndefined();
    expect(said).toEqual([
      "absent: Slack reached for app.makeCoffee, which Electron 45.2.1 doesn't have on Linux",
    ]);
  });

  it("reads a getter on its own object, so private fields work", () => {
    class App {
      #name = "Element";
      get name() {
        return this.#name;
      }
    }
    const electron = completeElectron(
      { app: new App() },
      "Element",
      hooks().hooks,
    );
    expect((electron.app as App).name).toBe("Element");
  });
});

describe("what Electron's typings mark as macOS's or Windows'", () => {
  it("isn't there when Electron's Linux build lacks it, as apps ask", () => {
    const { hooks: h, said } = hooks();
    const electron = completeElectron({ app: {} }, "Element", h);
    const app = electron.app as Record<string, unknown>;

    expect(app.dock).toBeUndefined();
    expect(app.hide).toBeUndefined();
    expect(said).toEqual([
      "absent: Element reached for app.dock, which Electron 45.2.1 doesn't have on Linux",
      "absent: Element reached for app.hide, which Electron 45.2.1 doesn't have on Linux",
    ]);
  });

  it("is never called missing from Electron when its Linux build has it", () => {
    const { hooks: h, said } = hooks();
    const electron = completeElectron({ app: {} }, "Slack", h);
    const app = electron.app as Record<string, unknown>;

    expect(app.accessibilitySupportEnabled).toBeUndefined();
    expect(typeof app.setAppUserModelId).toBe("function");
    expect(said).toEqual([
      "warn: Slack reached for app.accessibilitySupportEnabled, which Domicile's Electron doesn't have yet",
    ]);
  });
});

describe("completeInstances", () => {
  it("fills a class's prototype, leaves its own members, and lets an object set a property", () => {
    const { hooks: h, said } = hooks();
    class Window {
      readonly getTitle = () => "Notes";
      isVisible() {
        return true;
      }
    }
    completeInstances({ BrowserWindow: Window.prototype }, "Element", h);
    const window = new Window() as Window & {
      flashFrame: (on: boolean) => void;
      excludedFromShownWindowsMenu: boolean;
      accessibleTitle: string;
    };

    expect(window.getTitle()).toBe("Notes");
    expect(window.isVisible()).toBe(true);
    expect("setWindowButtonVisibility" in window).toBe(false);
    window.accessibleTitle = "Notes";
    expect(window.accessibleTitle).toBe("Notes");
    expect(() => window.flashFrame(true)).toThrow();
    expect(said).toEqual([
      "unsupported: Element called BrowserWindow.flashFrame, which Domicile's Electron doesn't have yet",
    ]);
  });
});

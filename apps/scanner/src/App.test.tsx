import { describe, expect, it, mock } from "bun:test";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { App } from "./App";
import { pagesOf } from "./documents";
import type { User } from "./fake-app";
import { press, renderApp } from "./fake-app";
import { SCANNED } from "./fake-arrange";
import { scannerOption, testScanner } from "./fake-scanner";
import { Scanned } from "./scanner-service";

const preview = async (user: User) => {
  await press(user, "Preview");
  return screen.findByRole("button", { name: "Box 1" });
};

/** Presses a picker, which waits for the page's colors. */
const pickTone = async (user: User, name: string) => {
  const button = await screen.findByRole("button", { name });
  await waitFor(() => {
    expect(button).toBeEnabled();
  });
  await user.click(button);
};

/** Lays the glass out as 200 by 200, a pixel a millimeter. */
const layOut = () => {
  const glass = screen.getByTestId("glass");
  glass.getBoundingClientRect = () => new DOMRect(0, 0, 200, 200);
  glass.setPointerCapture = mock();
  return glass;
};

const dragOver = (
  target: Element,
  glass: Element,
  from: [number, number],
  to: [number, number],
) => {
  fireEvent.pointerDown(target, {
    clientX: from[0],
    clientY: from[1],
    pointerId: 1,
  });
  fireEvent.pointerMove(glass, {
    clientX: to[0],
    clientY: to[1],
    pointerId: 1,
  });
  fireEvent.pointerUp(glass, { pointerId: 1 });
};

describe(App, () => {
  describe("choosing a scanner", () => {
    it("lists the scanners and opens the one pressed", async () => {
      const { user } = renderApp({}, { fresh: true });
      await press(user, /Epson ET-3760/);
      expect(
        await screen.findByRole("heading", { name: "Document" }),
      ).toBeInTheDocument();
    });

    it("helps when there is none, and looks again", async () => {
      const devices = mock(() => Promise.resolve([]));
      const { user } = renderApp({ devices }, { fresh: true });
      expect(await screen.findByText("No scanner found")).toBeInTheDocument();
      await press(user, "Look again");
      expect(devices).toHaveBeenCalledTimes(2);
    });

    it("opens a network scanner by its address", async () => {
      const { service, user } = renderApp(
        { devices: () => Promise.resolve([]) },
        { fresh: true },
      );
      await press(user, "Add by address");
      const field = screen.getByRole("textbox", { name: "Scanner's address" });
      await user.type(field, "not an address{Enter}");
      expect(screen.getByRole("alert")).toHaveTextContent(
        "That isn't an address.",
      );
      await user.clear(field);
      await user.type(field, "10.0.0.5{Enter}");
      expect(service.open).toHaveBeenCalledWith(
        "airscan:escl:10.0.0.5:http://10.0.0.5/eSCL/",
      );
    });

    it("goes back to the list for another scanner", async () => {
      const { user } = renderApp();
      await user.click(
        await screen.findByRole("combobox", { name: "Scanner" }),
      );
      await user.click(
        await screen.findByRole("option", { name: "Other scanner…" }),
      );
      expect(
        await screen.findByRole("heading", { name: "Choose a scanner" }),
      ).toBeInTheDocument();
    });
  });

  describe("keyboard focus", () => {
    /** Presses the button `name` by keyboard, once it is there. */
    const enter = async (user: User, name: string | RegExp) => {
      const button = await screen.findByRole("button", { name });
      button.focus();
      await user.keyboard("{Enter}");
    };

    it("goes to the scanner opened, and to the list for another", async () => {
      const { user } = renderApp({}, { fresh: true });
      await enter(user, /Epson ET-3760/);
      expect(
        await screen.findByRole("heading", { name: "Document" }),
      ).toHaveFocus();
      await user.click(screen.getByRole("combobox", { name: "Scanner" }));
      await user.click(
        await screen.findByRole("option", { name: "Other scanner…" }),
      );
      expect(
        await screen.findByRole("heading", { name: "Choose a scanner" }),
      ).toHaveFocus();
    });

    it("stays put as the app starts", async () => {
      renderApp();
      await screen.findByRole("heading", { name: "Document" });
      expect(document.body).toHaveFocus();
    });

    it("returns to the button that looks again", async () => {
      const { user } = renderApp(
        { devices: () => Promise.resolve([]) },
        { fresh: true },
      );
      await enter(user, "Look again");
      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: "Look again" }),
        ).toHaveFocus();
      });
    });

    it("returns to the button that asked for an address", async () => {
      const { user } = renderApp({}, { fresh: true });
      await enter(user, "Add by address");
      await user.keyboard("nowhere at all{Enter}");
      expect(
        screen.getByRole("textbox", { name: "Scanner's address" }),
      ).toHaveAccessibleDescription("That isn't an address.");
      await enter(user, "Cancel");
      expect(
        screen.getByRole("button", { name: "Add by address" }),
      ).toHaveFocus();
    });

    it("returns to the button that asked for a preset's name", async () => {
      const { user } = renderApp();
      await user.click(await screen.findByRole("radio", { name: "Gray" }));
      await enter(user, "Save as preset");
      await enter(user, "Cancel");
      expect(
        screen.getByRole("button", { name: "Save as preset" }),
      ).toHaveFocus();
      await enter(user, "Reset");
      expect(screen.getByRole("heading", { name: "Document" })).toHaveFocus();
    });

    it("goes to the pages scanned, and back", async () => {
      const { user } = renderApp();
      await enter(user, "Scan");
      expect(
        await screen.findByRole("heading", { name: "Arrange pages" }),
      ).toHaveFocus();
      await enter(user, "Scan settings");
      expect(screen.getByRole("heading", { name: "Document" })).toHaveFocus();
    });

    it("stays on the button that scans while it scans", async () => {
      const { user } = renderApp({
        scan: () => ({ cancel: mock(), done: new Promise(() => undefined) }),
      });
      await enter(user, "Scan");
      expect(
        await screen.findByRole("button", { name: "Scanning…" }),
      ).toHaveFocus();
      await user.keyboard("{Enter}");
      expect(screen.getByRole("button", { name: "Scanning…" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
    });
  });

  describe("the glass", () => {
    it("moves, sizes and removes a box", async () => {
      const { user } = renderApp({
        findThings: () =>
          Promise.resolve([
            { angle: 0, height: 0.5, width: 0.5, x: 0.1, y: 0.1 },
          ]),
      });
      const box = await preview(user);
      const glass = layOut();
      expect(screen.getByRole("status")).toHaveTextContent("3.9 × 3.9 in");
      dragOver(box, glass, [50, 50], [60, 55]);
      expect(box.style.insetInlineStart).toBe("15%");
      box.focus();
      await user.keyboard("{Shift>}{ArrowLeft}{/Shift}{Delete}");
      expect(screen.queryByRole("button", { name: "Box 1" })).toBeNull();
    });

    it("sizes a box with Ctrl and the arrows, in larger steps with Shift", async () => {
      const { user } = renderApp({
        findThings: () =>
          Promise.resolve([
            { angle: 0, height: 0.5, width: 0.5, x: 0.1, y: 0.1 },
          ]),
      });
      const box = await preview(user);
      expect(box).toHaveAccessibleDescription(/Ctrl/);
      box.focus();
      await user.keyboard("{Control>}{ArrowRight}{ArrowUp}{/Control}");
      expect(screen.getByRole("status")).toHaveTextContent("4.0 × 3.9 in");
      await user.keyboard(
        "{Control>}{Shift>}{ArrowLeft}{ArrowDown}{/Shift}{/Control}",
      );
      expect(screen.getByRole("status")).toHaveTextContent("3.6 × 4.3 in");
    });

    it("draws a second box", async () => {
      const { user } = renderApp();
      await preview(user);
      const glass = layOut();
      dragOver(glass, glass, [140, 140], [180, 190]);
      expect(screen.getByRole("button", { name: "Box 2" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(
        screen.getByRole("button", { name: "Scan 2" }),
      ).toBeInTheDocument();
    });
  });

  describe("scanning", () => {
    it("scans, and says how many pages there are", async () => {
      // One was scanned before: drawing the pages twice is what takes the time.
      const pages = [{ ...SCANNED, id: "page" }];
      const { user } = renderApp({}, { unsaved: [{ id: "document", pages }] });
      expect(await screen.findByText(/1 page scanned/)).toBeInTheDocument();
      await press(user, "Scan next");
      await press(user, "Scan settings");
      expect(screen.getByText(/2 pages scanned/)).toBeInTheDocument();
    });

    it("arranges what it scanned", async () => {
      const { user } = renderApp();
      await press(user, "Scan");
      await press(user, "Scan settings");
      await press(user, "Arrange and save");
      expect(
        screen.getByRole("heading", { name: "Arrange pages" }),
      ).toBeInTheDocument();
    });

    it("says why it can't, until dismissed", async () => {
      const { user } = renderApp({
        scan: () => ({
          cancel: mock(),
          done: Promise.reject(new Error("no light")),
        }),
      });
      await press(user, "Scan");
      expect(await screen.findByRole("alert")).toHaveTextContent("Can't scan");
      await press(user, "Dismiss");
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("asks for the stack to be turned over for both sides", async () => {
      const page = { height: 200, path: "/pages/raw.png", width: 200 };
      const sheets = [
        Scanned.Page(page),
        Scanned.FeederEmpty(),
        Scanned.Page(page),
        Scanned.FeederEmpty(),
      ];
      const { store, user } = renderApp({
        scan: () => ({
          cancel: mock(),
          done: Promise.resolve(sheets.shift() ?? Scanned.FeederEmpty()),
        }),
      });
      const kept = () => pagesOf(store.unsaved?.read() ?? []);
      await user.click(await screen.findByRole("radio", { name: "Feeder" }));
      await user.click(screen.getByRole("switch", { name: /^Both sides/ }));
      await press(user, "Scan all");
      expect(
        await screen.findByText("Turn the whole stack over and put it back"),
      ).toBeInTheDocument();
      // The app may close before the backs are scanned.
      expect(kept()).toHaveLength(1);
      await press(user, "Scan backs");
      expect(
        await screen.findAllByRole("button", { name: /^Page \d/ }),
      ).toHaveLength(2);
      expect(kept()).toHaveLength(2);
    });

    it("empties a scanner that has only a feeder", async () => {
      const options = [
        scannerOption("source", {
          limits: {
            type: "texts",
            values: ["ADF Front", "ADF Back", "ADF Duplex"],
          },
          value: { text: "ADF Front", type: "text" },
        }),
      ];
      const read = () => Promise.resolve(options);
      const sheet = Scanned.Page({ height: 100, path: "/raw.png", width: 100 });
      const scan = mock()
        .mockReturnValueOnce({ cancel: mock(), done: Promise.resolve(sheet) })
        .mockReturnValueOnce({ cancel: mock(), done: Promise.resolve(sheet) })
        .mockReturnValueOnce({
          cancel: mock(),
          done: Promise.resolve(Scanned.FeederEmpty()),
        });
      const { user } = renderApp({
        open: read,
        refresh: read,
        scan,
        set: read,
      });
      expect(
        await screen.findByRole("switch", { name: "Both sides" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Preview" })).toBeDisabled();
      await press(user, "Scan all");
      await press(user, "Scan settings");
      expect(screen.getByText(/2 pages scanned/)).toBeInTheDocument();
    });

    it("has no preview of the feeder", async () => {
      const { user } = renderApp();
      await user.click(await screen.findByRole("radio", { name: "Feeder" }));
      expect(screen.getByRole("button", { name: "Preview" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Scan all" })).toBeEnabled();
    });
  });

  describe("settings", () => {
    it("finds any option, down to the driver's own", async () => {
      const { user } = renderApp();
      await screen.findByRole("heading", { name: "Document" });
      await user.keyboard("/hand-scanner");
      await user.click(screen.getByRole("switch", { name: "hand-scanner" }));
      expect(screen.queryByText("Brightness")).toBeNull();
      await user.clear(
        screen.getByRole("searchbox", { name: "Find an option" }),
      );
      expect(screen.getByText("Brightness")).toBeInTheDocument();
    });

    it("copies the driver's options as a command", async () => {
      const { desk, user } = renderApp();
      await press(user, /^Advanced/);
      await press(user, "Copy as a command");
      expect(desk.copyText).toHaveBeenCalledWith(
        expect.stringContaining("scanimage -d test:0"),
      );
      expect(
        await screen.findByRole("button", { name: "Copied" }),
      ).toBeInTheDocument();
    });

    it("keeps changed settings as a preset, and deletes it", async () => {
      const { store, user } = renderApp();
      await user.click(await screen.findByRole("radio", { name: "Gray" }));
      await press(user, "Save as preset");
      await user.type(
        screen.getByRole("textbox", { name: "Preset name" }),
        "Bills{Enter}",
      );
      expect(
        screen.getByRole("heading", { name: "Bills" }),
      ).toBeInTheDocument();
      expect(store.presets.read()).toMatchObject([
        { name: "Bills", settings: { colors: "gray" } },
      ]);
      await press(user, "Delete the preset Bills");
      expect(store.presets.read()).toEqual([]);
      expect(
        screen.getByRole("heading", { name: "Document" }),
      ).toBeInTheDocument();
    });

    it("keeps what the scanner's button scans, whatever the preset", async () => {
      const options = [
        ...testScanner(),
        scannerOption("scan", {
          kind: "switch",
          option: 99,
          settable: false,
          value: { on: false, type: "switch" },
        }),
      ];
      const { store, user } = renderApp({
        open: () => Promise.resolve(options),
        refresh: () => Promise.resolve(options),
      });
      await press(user, /^Advanced/);
      const what = () =>
        screen.getByRole("combobox", { name: "Scan button on the scanner" });
      await user.click(what());
      await user.click(
        await screen.findByRole("option", { name: "Always Photos" }),
      );
      await press(user, /^Photos/);
      expect(what()).toHaveTextContent("Always Photos");
      expect(store.button.read()).toBe("photos");
    });

    it("puts a preset back as it was", async () => {
      const { user } = renderApp();
      await user.click(await screen.findByRole("radio", { name: "Gray" }));
      await press(user, "Reset");
      expect(screen.getByRole("radio", { name: "Color" })).toBeChecked();
    });

    it("sets the levels from a spot on the page", async () => {
      const { readColor, user } = renderApp();
      await preview(user);
      const glass = layOut();
      await pickTone(user, "Pick white from the page");
      fireEvent.pointerDown(glass, { clientX: 70, clientY: 70, pointerId: 1 });
      await waitFor(() => {
        expect(readColor).toHaveBeenCalledTimes(1);
      });
      await user.click(
        within(screen.getByRole("group", { name: "Channel" })).getByRole(
          "radio",
          { name: "Red" },
        ),
      );
      await waitFor(() => {
        expect(
          screen.getByRole("slider", { name: "White point" }),
        ).toHaveAttribute("aria-valuenow", "179");
      });
    });

    it("says when a spot can't be read", async () => {
      const { unread, user } = renderApp();
      await preview(user);
      const glass = layOut();
      await pickTone(user, "Pick black from the page");
      unread();
      fireEvent.pointerDown(glass, { clientX: 70, clientY: 70, pointerId: 1 });
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Can't read that spot",
      );
    });
  });
});

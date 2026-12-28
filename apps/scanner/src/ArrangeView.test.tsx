import { describe, expect, it, mock } from "bun:test";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

import type { User } from "./fake-app";
import { press, renderApp } from "./fake-app";
import { renderArrange, SCANNED } from "./fake-arrange";
import { fakeStorage } from "./fake-scanner";
import type { AddedPage, ScannerService } from "./scanner-service";
import { Saved } from "./scanner-service";

const pageButton = (number: number, card = 0) =>
  within(documentCards()[card] as HTMLElement).getByRole("button", {
    name: `Page ${String(number)}`,
  });

const documentCards = () =>
  screen
    .getAllByRole("textbox", { name: "Document name" })
    .map((field) => field.closest("section"));

const menuOf = (at: number) =>
  within(documentCards()[at] as HTMLElement).getByRole("button", {
    name: /^Actions for/,
  });

/** How many pages each document says it has. */
const counts = () =>
  documentCards().map(
    (card) => /\d+ pages?(, saved)?/.exec(card?.textContent ?? "")?.[0],
  );

const choose = async (user: User, name: string | RegExp) => {
  await user.click(await screen.findByRole("menuitem", { name }));
};

const rightClick = (user: User, element: HTMLElement) =>
  user.pointer({ keys: "[MouseRight]", target: element });

/** A letter page from a file. */
const ADDED = {
  dpi: 300,
  height: 3300,
  path: "/pages/letter.png",
  width: 2550,
};

const TRANSFER = { effectAllowed: "", setData: mock() };

describe("ArrangeView", () => {
  it("shows what was scanned, in one document", async () => {
    const { user } = renderApp();
    await press(user, "Scan");
    await press(user, "Scan another page");
    await screen.findByRole("button", { name: "Page 2" });
    expect(counts()).toEqual(["2 pages"]);
    expect(
      screen.getByDisplayValue(/^\d{4}-\d\d-\d\d Scan$/),
    ).toBeInTheDocument();
  });

  it("splits a document, and undoes it from the keyboard", async () => {
    const { user } = renderArrange([3]);
    await press(user, "Split here, at page 2");
    expect(counts()).toEqual(["1 page", "2 pages"]);
    await user.keyboard("{Control>}z{/Control}");
    expect(counts()).toEqual(["3 pages"]);
    await press(user, "Redo");
    expect(counts()).toEqual(["1 page", "2 pages"]);
    // The same key on a Russian keyboard.
    fireEvent.keyDown(document.body, {
      code: "KeyZ",
      ctrlKey: true,
      key: "я",
    });
    expect(counts()).toEqual(["3 pages"]);
  });

  it("joins a document with the one above from its menu", async () => {
    const { user } = renderArrange([1, 1, 1]);
    await user.click(menuOf(1));
    await choose(user, "Join with the one above");
    expect(counts()).toEqual(["2 pages", "1 page"]);
  });

  it("picks and removes a document's pages from its menu", async () => {
    const { user } = renderArrange([2, 1]);
    await user.click(menuOf(0));
    await choose(user, "Select all pages");
    expect(screen.getByText("2 pages selected")).toBeInTheDocument();
    await user.click(menuOf(0));
    await choose(user, "Remove");
    expect(counts()).toEqual(["1 page"]);
  });

  it("picks pages by click, Ctrl and Shift", async () => {
    const { user } = renderArrange([3]);
    await user.click(pageButton(1));
    expect(screen.getByText("1 page selected")).toBeInTheDocument();
    await user.keyboard("{Shift>}");
    await user.click(pageButton(3));
    await user.keyboard("{/Shift}{Control>}");
    await user.click(pageButton(2));
    await user.keyboard("{/Control}");
    expect(pageButton(1)).toHaveAttribute("aria-pressed", "true");
    expect(pageButton(2)).toHaveAttribute("aria-pressed", "false");
    expect(pageButton(3)).toHaveAttribute("aria-pressed", "true");
  });

  it("picks every page with Ctrl+A, and none with Escape", async () => {
    const { user } = renderArrange([3]);
    await user.keyboard("{Control>}a{/Control}");
    expect(screen.getByText("3 pages selected")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByText(/selected/)).toBeNull();
  });

  it("removes the pages picked with Delete, but not while typing", async () => {
    const { user } = renderArrange([3]);
    await user.click(pageButton(1));
    await user.click(screen.getByRole("textbox", { name: "Document name" }));
    await user.keyboard("{Delete}");
    expect(counts()).toEqual(["3 pages"]);
    await user.click(pageButton(1));
    await user.keyboard("{Delete}");
    expect(counts()).toEqual(["2 pages"]);
  });

  it("acts on every page picked from the right-click menu", async () => {
    const { user } = renderArrange([3]);
    await user.keyboard("{Control>}a{/Control}");
    await rightClick(user, pageButton(1));
    expect(screen.queryByRole("menuitem", { name: "Open" })).toBeNull();
    await choose(user, "Duplicate");
    expect(counts()).toEqual(["6 pages"]);
  });

  it("picks the page right-clicked, and starts a document there", async () => {
    const { user } = renderArrange([3]);
    await rightClick(user, pageButton(2));
    await choose(user, "Start a new document here");
    expect(counts()).toEqual(["1 page", "2 pages"]);
  });

  it("splits a page in half", async () => {
    const { service, user } = renderArrange([1]);
    await rightClick(user, pageButton(1));
    await choose(user, "Split in half");
    await waitFor(() => {
      expect(counts()).toEqual(["2 pages"]);
    });
    expect(service.develop).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        area: { angle: 0, height: 1, width: 0.5, x: 0.5, y: 0 },
      }),
    );
  });

  it("moves pages by drag, into a document or a new one", async () => {
    renderArrange([3]);
    fireEvent.dragStart(pageButton(3), { dataTransfer: TRANSFER });
    const strip = await screen.findByText("Drop here for a new document");
    fireEvent.dragOver(strip);
    fireEvent.drop(strip);
    expect(counts()).toEqual(["2 pages", "1 page"]);

    fireEvent.dragStart(pageButton(1, 1), { dataTransfer: TRANSFER });
    await screen.findByText("Drop here for a new document");
    fireEvent.dragOver(pageButton(1));
    fireEvent.drop(pageButton(1));
    expect(counts()).toEqual(["3 pages"]);
    expect(screen.queryByText("Drop here for a new document")).toBeNull();
  });

  it("lights the drop box only while a page is over it", async () => {
    renderArrange([3]);
    fireEvent.dragStart(pageButton(3), { dataTransfer: TRANSFER });
    const strip = await screen.findByText("Drop here for a new document");
    fireEvent.dragOver(strip);
    expect(strip).toHaveAttribute("data-target");
    fireEvent.dragOver(screen.getByRole("main"));
    expect(strip).not.toHaveAttribute("data-target");

    fireEvent.dragOver(strip);
    // Out of the window. happy-dom has no DragEvent to say so.
    fireEvent(strip, new MouseEvent("dragleave", { bubbles: true }));
    expect(strip).not.toHaveAttribute("data-target");
  });

  it("opens a page, and crops it", async () => {
    const { service, user } = renderArrange([1]);
    await user.dblClick(pageButton(1));
    expect(screen.getByText("Page 1 of 1")).toBeInTheDocument();
    await press(user, "Crop");
    const box = await screen.findByRole("button", { name: "Box 1" });
    expect(box).toBeInTheDocument();
    await press(user, "Crop");
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    });
    expect(service.develop).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        area: { angle: 0, height: 1, width: 1, x: 0, y: 0 },
      }),
    );
  });

  it("crops a page from the keyboard, and returns to it", async () => {
    const { service, user } = renderArrange([2]);
    pageButton(2).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "All pages" })).toHaveFocus();
    screen.getByRole("button", { name: "Crop" }).focus();
    await user.keyboard("{Enter}");
    const box = await screen.findByRole("button", { name: "Box 1" });
    expect(box).toHaveFocus();
    await user.keyboard("{Control>}{Shift>}{ArrowLeft}");
    await user.keyboard("{/Shift}{/Control}");
    expect(box.style.inlineSize).not.toBe("100%");
    await press(user, "Crop");
    await waitFor(() => {
      expect(pageButton(2)).toHaveFocus();
    });
    expect(counts()).toEqual(["2 pages"]);
    expect(service.develop).toHaveBeenCalled();
  });

  it("keeps the crop drawn while the pages are made ready", async () => {
    const ready =
      Promise.withResolvers<Awaited<ReturnType<ScannerService["prepare"]>>>();
    const { service, user } = renderArrange([1], {
      prepare: mock(() => ready.promise),
    });
    await user.click(pageButton(1));
    await press(user, "More for these pages");
    await choose(user, "Crop…");
    const box = await screen.findByRole("button", { name: "Box 1" });
    await waitFor(() => {
      expect(service.prepare).toHaveBeenCalled();
    });
    await act(async () => {
      ready.resolve({
        bytes: 100_000,
        firstLine: "Harbor Hardware",
        plainBytes: 1_000_000,
        text: "read",
      });
      await ready.promise;
    });
    expect(box).toBeInTheDocument();
    expect(service.remove).not.toHaveBeenCalled();
  });

  it("keeps the page being cropped from Delete, drawn or not", async () => {
    const drawn =
      Promise.withResolvers<Awaited<ReturnType<ScannerService["develop"]>>>();
    const { user } = renderArrange([1], { develop: () => drawn.promise });
    await user.click(pageButton(1));
    await press(user, "More for these pages");
    await choose(user, "Crop…");
    await user.keyboard("{Delete}");
    drawn.resolve({
      blank: false,
      histogram: { blue: [], green: [], red: [] },
      page: SCANNED,
    });
    expect(await screen.findByRole("button", { name: "Box 1" })).toHaveFocus();
    await user.keyboard("{Delete}{Escape}");
    expect(counts()).toEqual(["1 page"]);
  });

  it("keeps focus on the pages as they come and go", async () => {
    const { user } = renderArrange([3]);
    pageButton(2).focus();
    await user.keyboard(" {Delete}");
    expect(counts()).toEqual(["2 pages"]);
    expect(pageButton(2)).toHaveFocus();
    await user.keyboard(" {Delete}");
    expect(pageButton(1)).toHaveFocus();
  });

  it("keeps focus as a document is split, and that is undone", async () => {
    const { user } = renderArrange([3]);
    screen.getByRole("button", { name: "Split here, at page 2" }).focus();
    await user.keyboard("{Enter}");
    expect(pageButton(1, 1)).toHaveFocus();
    const undo = screen.getByRole("button", { name: "Undo" });
    undo.focus();
    await user.keyboard("{Enter}");
    expect(undo).toHaveFocus();
    expect(undo).toHaveAttribute("aria-disabled", "true");
  });

  it("keeps focus on Save as it saves", async () => {
    const { user } = renderArrange([1], {
      save: () => new Promise(() => undefined),
    });
    const save = screen.getByRole("button", { name: "Save PDF" });
    save.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(save).toHaveAttribute("aria-disabled", "true");
    });
    expect(save).toHaveFocus();
  });

  it("acts on the open page alone, whatever else is picked", async () => {
    const { user } = renderArrange([3]);
    await user.dblClick(pageButton(1));
    await press(user, "More");
    await choose(user, "Select everything");
    await press(user, "Remove");
    expect(counts()).toEqual(["2 pages"]);
    await user.dblClick(pageButton(1));
    await user.click(screen.getByRole("main"));
    await press(user, "Remove");
    expect(counts()).toEqual(["1 page"]);
  });

  it("picks nothing else with Ctrl+A while a page is open", async () => {
    const { user } = renderArrange([2]);
    await user.dblClick(pageButton(1));
    await user.keyboard("{Control>}a{/Control}");
    await press(user, "All pages");
    expect(screen.getByText("1 page selected")).toBeInTheDocument();
  });

  it("keeps the page when Delete is pressed on its crop", async () => {
    const { user } = renderArrange([2]);
    await user.dblClick(pageButton(1));
    await press(user, "Crop");
    const box = await screen.findByRole("button", { name: "Box 1" });
    box.focus();
    await user.keyboard("{Delete}");
    await press(user, "Cancel");
    expect(counts()).toEqual(["2 pages"]);
  });

  it("names a document, and saves it where the user says", async () => {
    const { chooser, onFolder, onSaved, service, user } = renderArrange([2]);
    const name = screen.getByRole("textbox", { name: "Document name" });
    await user.clear(name);
    await user.paste("Lease");
    await user.keyboard("{Enter}");
    expect(
      await screen.findByText("Shrunk from 2.0 MB, text is searchable"),
    ).toBeInTheDocument();
    expect(screen.getByText("2 pages, 200 KB")).toBeInTheDocument();
    await press(user, "Save PDF");
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith([
        expect.objectContaining({ path: "/home/me/Scans/Lease.pdf" }),
      ]);
    });
    expect(chooser.saveOne).toHaveBeenCalledWith({
      folder: undefined,
      name: "Lease.pdf",
    });
    expect(service.save).toHaveBeenCalledTimes(1);
    expect(counts()).toEqual(["2 pages, saved"]);
    expect(onFolder).toHaveBeenCalledWith("/home/me/Scans");
  });

  it("saves each document as a file of one folder", async () => {
    const { chooser, onSaved, user } = renderArrange([1, 1]);
    await press(user, "Save 2 PDFs");
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    expect(chooser.saveAll.mock.calls[0]?.[0].names).toEqual([
      expect.stringMatching(/ Scan 1\.pdf$/) as unknown as string,
      expect.stringMatching(/ Scan 2\.pdf$/) as unknown as string,
    ]);
  });

  it("asks before it replaces files, when told to ask", async () => {
    const save = mock<ScannerService["save"]>(async (files, _making, clash) =>
      clash === "replace"
        ? Saved.Saved(files.map(({ path }) => ({ bytes: 1, path })))
        : Saved.NameTaken(["/home/me/Scans/1.pdf"]),
    );
    const { onSaved, user } = renderArrange([1, 1], { save });
    await press(user, "Save 2 PDFs");
    expect(
      await screen.findByText("“1.pdf” is there already."),
    ).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
    await press(user, "Replace");
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
  });

  it("starts anew at once when all is saved, and asks when not", async () => {
    const { service, user } = renderApp();
    await press(user, "Scan");
    await press(user, "New scan");
    expect(
      await screen.findByText("One document isn't saved yet."),
    ).toBeInTheDocument();
    await press(user, "Keep these pages");
    await press(user, "Save PDF");
    await screen.findByText(/^Saved /);
    await press(user, "New scan");
    expect(
      await screen.findByRole("button", { name: "Preview" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/scanned/)).toBeNull();
    expect(service.remove).toHaveBeenCalledWith(["/pages/2.png"]);
  });

  it("adds the user's files after the page picked, and picks them", async () => {
    const reading = Promise.withResolvers<AddedPage[]>();
    const { chooser, user } = renderArrange([2], {
      add: () => reading.promise,
    });
    await user.click(pageButton(1));
    await press(user, "More");
    await choose(user, "Add files…");
    expect(
      await screen.findByRole("button", { name: "Adding…" }),
    ).toHaveAttribute("aria-disabled", "true");
    reading.resolve([ADDED, { ...ADDED, path: "/pages/letter-2.png" }]);
    await waitFor(() => {
      expect(counts()).toEqual(["4 pages"]);
    });
    expect(chooser.open).toHaveBeenCalledTimes(1);
    expect(pageButton(2)).toHaveAttribute("aria-pressed", "true");
    expect(pageButton(3)).toHaveAttribute("aria-pressed", "true");
  });

  it("adds blank paper of the size of the page picked", async () => {
    const { service, user } = renderArrange([2]);
    await user.click(pageButton(1));
    await press(user, "More");
    await choose(user, "Add a blank page");
    await waitFor(() => {
      expect(counts()).toEqual(["3 pages"]);
    });
    expect(service.blank).toHaveBeenCalledWith({
      dpi: SCANNED.dpi,
      height: SCANNED.height,
      width: SCANNED.width,
    });
  });

  it("adds nothing when no file is chosen, and says why one can't be", async () => {
    const { chooser, service, user } = renderArrange([1], {
      add: mock(() => Promise.reject(new Error("not a picture"))),
    });
    chooser.open.mockResolvedValueOnce(undefined);
    await press(user, "More");
    await choose(user, "Add files…");
    expect(service.add).not.toHaveBeenCalled();
    await press(user, "More");
    await choose(user, "Add files…");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Can't add letter.pdf",
    );
    expect(counts()).toEqual(["1 page"]);
  });

  it("mails the pages picked", async () => {
    const { desk, service, user } = renderArrange([2]);
    await user.click(pageButton(2));
    await press(user, "Print or share");
    await choose(user, "Email…");
    await waitFor(() => {
      expect(desk.email).toHaveBeenCalledTimes(1);
    });
    // Only a name, so the service keeps it for the mail.
    const path = expect.stringMatching(/^[^/]*\.pdf$/);
    expect(service.save).toHaveBeenCalledWith(
      [expect.objectContaining({ pages: [expect.anything()], path })],
      expect.anything(),
      // Beside the last file sent, which a mail may still need.
      "number",
    );
    expect(desk.email).toHaveBeenCalledWith(expect.any(String), [path]);
    // It isn't saved anywhere the user knows of.
    expect(counts()).toEqual(["2 pages"]);
  });

  it("opens the pages in their app", async () => {
    const { desk, user } = renderArrange([1]);
    await press(user, "Print or share");
    await choose(user, "Open in its app");
    await waitFor(() => {
      expect(desk.open).toHaveBeenCalledWith(expect.stringMatching(/\.pdf$/));
    });
  });

  it("faxes with the user's program, which it remembers", async () => {
    const { desk, store, user } = renderApp();
    await press(user, "Scan");
    await press(user, "Print or share");
    await choose(user, "Fax…");
    await user.click(
      await screen.findByRole("textbox", { name: "Fax number" }),
    );
    await user.paste("555'0199");
    await user.clear(screen.getByRole("textbox", { name: "Send with" }));
    await user.paste("efax -t {number}");
    await press(user, "Send fax");
    await waitFor(() => {
      expect(desk.run).toHaveBeenCalledWith("efax -t '555'\\''0199'", [
        expect.stringMatching(/\.ps$/),
      ]);
    });
    expect(store.fax.read()).toBe("efax -t {number}");
  });

  it("copies the text, or the one picture", async () => {
    const { desk, service, user } = renderArrange([2]);
    await press(user, "Print or share");
    expect(
      screen.queryByRole("menuitem", { name: "Copy the picture" }),
    ).toBeNull();
    await choose(user, "Copy the text");
    await waitFor(() => {
      expect(desk.copyText).toHaveBeenCalledTimes(1);
    });
    expect(service.save).toHaveBeenCalledWith(
      [expect.anything()],
      expect.objectContaining({ format: "text", language: "eng" }),
      "number",
    );
    await user.click(pageButton(1));
    await press(user, "Print or share");
    await choose(user, "Copy the picture");
    await waitFor(() => {
      expect(desk.copyPicture).toHaveBeenCalledWith(new Uint8Array([1]));
    });
  });

  it("prints every page once they are drawn", async () => {
    const { desk, user } = renderArrange([2]);
    await press(user, "Print or share");
    await choose(user, "Print…");
    const sheets = await waitFor(() => {
      const found = document.querySelectorAll("[data-print] img");
      expect(found).toHaveLength(2);
      return found;
    });
    expect(desk.print).not.toHaveBeenCalled();
    for (const sheet of sheets) {
      fireEvent.load(sheet);
    }
    expect(desk.print).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-print]")).toBeNull();
  });

  it("keeps pages for the next time until they are saved, and shows where", async () => {
    const { desk, store, user } = renderApp();
    await press(user, "Scan");
    await screen.findByRole("heading", { name: "Arrange pages" });
    expect(store.unsaved?.read()).toMatchObject([
      { pages: [{ dpi: 300, turned: 0 }] },
    ]);
    await press(user, "Save PDF");
    await screen.findByText(/^Saved /);
    expect(store.unsaved?.read()).toEqual([]);
    expect(store.folder.read()).toBe("/home/me/Scans");
    await press(user, "Show in folder");
    expect(desk.open).toHaveBeenCalledWith("/home/me/Scans");
  });

  it("comes back with the pages left unsaved", async () => {
    const left = { ...ADDED, id: "a", turned: 1 as const };
    const { service, user } = renderApp(
      {},
      { unsaved: [{ id: "d", name: "Lease", pages: [left] }] },
    );
    await press(user, /Arrange and save/);
    expect(screen.getByDisplayValue("Lease")).toBeInTheDocument();
    expect(service.tidy).toHaveBeenCalledWith(["/pages/letter.png"]);
  });

  it("saves the pages left unsaved without a scanner", async () => {
    const left = { ...ADDED, id: "a", turned: 0 as const };
    const { store, user } = renderApp(
      {
        devices: async () => [],
        open: () => Promise.reject(new Error("it is off")),
      },
      { unsaved: [{ id: "d", name: "Lease", pages: [left] }] },
    );
    expect(await screen.findByText("No scanner found")).toBeInTheDocument();
    await press(user, "Arrange and save");
    expect(
      screen.getByRole("button", { name: "Scan another page" }),
    ).toHaveAttribute("aria-disabled", "true");
    await press(user, "Save PDF");
    await screen.findByText(/^Saved /);
    expect(store.unsaved?.read()).toEqual([]);
    await press(user, "Scan settings");
    expect(screen.getByText("No scanner found")).toBeInTheDocument();
  });

  it("keeps no pages once told not to, whatever the preset", async () => {
    const storage = fakeStorage();
    const { store, user } = renderApp({}, { storage });
    await press(user, "Scan");
    await press(user, /^Automation/);
    await user.click(
      screen.getByRole("switch", { name: "Keep unsaved pages if this closes" }),
    );
    expect(store.unsaved?.read()).toEqual([]);
    await press(user, "Scan settings");
    await press(user, /^Photos/);
    await press(user, "Scan next");
    await screen.findByRole("heading", { name: "Arrange pictures" });
    expect(store.unsaved?.read()).toEqual([]);

    cleanup();
    const again = renderApp({}, { storage });
    await press(again.user, "Scan");
    await screen.findByRole("heading", { name: "Arrange pages" });
    expect(again.store.unsaved?.read()).toEqual([]);
  });

  it("leaves the first window's pages alone in a second", async () => {
    const { service, store, user } = renderApp({}, { first: false });
    await press(user, "Scan");
    await screen.findByRole("heading", { name: "Arrange pages" });
    expect(store.unsaved).toBeUndefined();
    expect(service.tidy).not.toHaveBeenCalled();
  });

  it("goes back once every page is removed", async () => {
    const { user } = renderApp();
    await press(user, "Scan");
    await user.click(pageButton(1));
    await press(user, "Remove");
    expect(
      await screen.findByRole("button", { name: "Preview" }),
    ).toBeInTheDocument();
    await press(user, "Undo");
    expect(screen.getByText("1 page scanned")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Arrange and save" }),
    ).toHaveFocus();
  });

  it("brings the last page back from the keyboard, but not while typing", async () => {
    const { user } = renderApp();
    await press(user, "Scan");
    await user.click(pageButton(1));
    await user.keyboard("{Delete}");
    expect(await screen.findByText("No pages left")).toBeInTheDocument();
    screen.getAllByRole("textbox")[0]?.focus();
    await user.keyboard("{Control>}z{/Control}");
    expect(screen.getByText("No pages left")).toBeInTheDocument();
    screen.getByRole("button", { name: "Preview" }).focus();
    await user.keyboard("{Control>}z{/Control}");
    expect(screen.getByText("1 page scanned")).toBeInTheDocument();
  });

  it("says why it can't save", async () => {
    const { user } = renderArrange([1], {
      save: () => Promise.reject(new Error("full")),
    });
    await press(user, "Save PDF");
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't save");
    await press(user, "Dismiss");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("gives each photo its own file, with no documents to split", async () => {
    const { user } = renderApp();
    await press(user, /^Photos/);
    await press(user, "Scan");
    expect(
      await screen.findByRole("heading", { name: "Arrange pictures" }),
    ).toBeInTheDocument();
    await press(user, "Scan another picture");
    await screen.findByRole("button", { name: "Picture 2" });
    expect(screen.queryByRole("button", { name: /^Split here/ })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Save 2 JPEGs" }),
    ).toBeInTheDocument();
  });
});

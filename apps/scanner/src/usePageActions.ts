// What the user can do to the pages picked, or to the one open, from the bar,
// the menu and the keyboard alike.

import { useState } from "react";

import type { Page } from "./documents";
import {
  pagesOf,
  withCopies,
  withInserted,
  withNewDocument,
  withoutPages,
  withReplaced,
  withReversed,
  withSplit,
  withTurned,
} from "./documents";
import type { FileChooser } from "./file-chooser";
import type { Part } from "./page-cuts";
import { cutPage, HALVES, shownSize } from "./page-cuts";
import type { AddedPage, PageMaker } from "./scanner-service";
import type { Arrange } from "./useArrange";
import { nameOf } from "./useSaving";

type Options = {
  arrange: Arrange;
  /** The pages acted on. */
  on: ReadonlySet<string>;
  maker: Pick<PageMaker, "add" | "blank" | "develop">;
  chooser: Pick<FileChooser, "open">;
  /** Keeps 16 bits a color in the pages cut. */
  deep: boolean;
  fail: (error: unknown, doing: string) => void;
};

export type PageActions = {
  /** Whether files are being read. */
  adding: boolean;
  /** Adds the pages of files the user chooses after those picked. */
  addFiles: () => void;
  /** Adds blank paper as large as the page before it. */
  addBlank: () => void;
  turn: (by: 1 | -1) => void;
  remove: () => void;
  duplicate: () => void;
  /** Moves them to a document of their own. */
  separate: () => void;
  /** Starts a document at a page. */
  splitAt: (id: string) => void;
  halve: () => void;
  crop: (part: Part) => void;
  /** Reverses the pages picked, or every document's when none is. */
  reverse: () => void;
};

export const usePageActions = ({
  arrange: { change, documents, pick },
  chooser,
  deep,
  fail,
  maker,
  on,
}: Options): PageActions => {
  const [adding, setAdding] = useState(false);

  /** Puts `parts` of each page picked in its place, as one step. */
  const cut = async (parts: readonly Part[]): Promise<void> => {
    const pages = pagesOf(documents).filter(({ id }) => on.has(id));
    const made: { of: Page; pages: Page[] }[] = [];
    for (const page of pages) {
      const cuts: Page[] = [];
      for (const part of parts) {
        cuts.push(
          await cutPage(maker, page, part, {
            deep,
            newId: () => crypto.randomUUID(),
          }),
        );
      }
      made.push({ of: page, pages: cuts });
    }
    change((all) =>
      made.reduce((now, { of, pages: cuts }) => {
        // The user may have turned or removed it since.
        const { turned } = pagesOf(now).find(({ id }) => id === of.id) ?? of;
        return withReplaced(
          now,
          of.id,
          cuts.map((page) => ({ ...page, turned })),
        );
      }, all),
    );
    pick(made.flatMap(({ pages: cuts }) => cuts.map(({ id }) => id)));
  };

  const insert = (added: readonly AddedPage[]) => {
    const pages = added.map(
      (page): Page => ({ ...page, id: crypto.randomUUID(), turned: 0 }),
    );
    change((all, newId) => withInserted(all, on, pages, newId));
    pick(pages.map(({ id }) => id));
  };

  const addFiles = async () => {
    const paths = (await chooser.open()) ?? [];
    if (paths.length > 0) {
      setAdding(true);
      try {
        const added: AddedPage[] = [];
        const failed: { error: unknown; name: string }[] = [];
        for (const path of paths) {
          try {
            added.push(...(await maker.add(path)));
          } catch (error) {
            failed.push({ error, name: nameOf(path) });
          }
        }
        if (added.length > 0) {
          insert(added);
        }
        const [first] = failed;
        if (first !== undefined) {
          const names = failed.map(({ name }) => name).join(", ");
          fail(first.error, `Can't add ${names}`);
        }
      } finally {
        setAdding(false);
      }
    }
  };

  const addBlank = async () => {
    const all = pagesOf(documents);
    const before = all.findLast(({ id }) => on.has(id)) ?? all.at(-1);
    if (before !== undefined) {
      insert(await maker.blank({ dpi: before.dpi, ...shownSize(before) }));
    }
  };

  return {
    addBlank: () => {
      addBlank().catch((error: unknown) => {
        fail(error, "Can't add a page");
      });
    },
    addFiles: () => {
      addFiles().catch((error: unknown) => {
        fail(error, "Can't add the file");
      });
    },
    adding,
    crop: (part) => {
      cut([part]).catch((error: unknown) => {
        fail(error, "Can't crop");
      });
    },
    duplicate: () => {
      change((all, newId) => withCopies(all, on, newId));
    },
    halve: () => {
      cut(HALVES).catch((error: unknown) => {
        fail(error, "Can't split in half");
      });
    },
    remove: () => {
      change((all) => withoutPages(all, on));
    },
    reverse: () => {
      change((all) => withReversed(all, on));
    },
    separate: () => {
      change((all, newId) => withNewDocument(all, on, newId));
      pick([]);
    },
    splitAt: (id) => {
      change((all, newId) => withSplit(all, id, newId));
    },
    turn: (by) => {
      change((all) => withTurned(all, on, by));
    },
  };
};

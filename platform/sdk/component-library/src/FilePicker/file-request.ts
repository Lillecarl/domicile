// What `FilePicker` asks for and how it answers, independent of who asked.

import type { ReactNode } from "react";

import type { Folders } from "./folders";

/** The kind of file chooser. */
export enum ChooserMode {
  Open,
  OpenMultiple,
  OpenFolder,
  Save,
  /** Picks the folder to save several files in. */
  SaveInFolder,
}

/** A named group of accepted extensions, such as "Images". */
export type FileFilter = {
  /** Lowercase and without the dot. */
  extensions: readonly string[];
  name: string;
};

/**
 * A pending file chooser request and its callbacks.
 *
 * Answers are absolute paths.
 */
export type FileRequest = {
  /** Accepted extensions, lowercase and without the dot; empty accepts any. */
  accept: readonly string[];
  /** The confirm button's label; one for `mode` if unset. */
  acceptLabel?: string | undefined;
  cancel: () => void;
  /** `filter` is the index in `filters` in use, if any. */
  choose: (paths: readonly string[], filter?: number | undefined) => void;
  /** Shown beside the buttons, such as an application's extra questions. */
  controls?: ReactNode | undefined;
  /** The index in `filters` to start with; the first if unset. */
  currentFilter?: number | undefined;
  /** The absolute folder to start in; the home if unset. */
  currentFolder?: string | undefined;
  /**
   * Groups the user switches between, in place of `accept`. `currentFilter`
   * applies until another is picked.
   */
  filters?: readonly FileFilter[] | undefined;
  /** The absolute home directory. */
  home: string;
  /** The folders browsed, listed, watched and created in. */
  folders: Folders;
  mode: ChooserMode;
  /** The suggested file name for a save; `""` otherwise. */
  suggestedName: string;
  /** The dialog's title; one for `mode` if unset. */
  title?: string | undefined;
};

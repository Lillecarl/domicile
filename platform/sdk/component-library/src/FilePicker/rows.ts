// The file picker's rows for a listed directory.

import { ChooserMode } from "./file-request";
import { pathIn } from "./path-in";
import { parentOf } from "./walk-path";

/** A row's kind, which decides what choosing it does. */
export enum RowKind {
  /** `..`, the parent directory. */
  Parent,
  Directory,
  File,
}

export type Row = {
  kind: RowKind;
  name: string;
  /** The absolute path. */
  path: string;
};

type Listed = {
  /** Accepted extensions, lowercase and without the dot; empty accepts any. */
  accept: readonly string[];
  directory: string;
  /** The entries in `directory`; subdirectory names end in `/`. */
  entries: readonly string[];
  /** The filter text. */
  filter: string;
  /** Whether to show dotfiles without a dot typed. */
  hidden: boolean;
  mode: ChooserMode;
};

/**
 * The rows for `directory`: `..` (except at root), then directories, then
 * files. Open modes show accepted files, folder mode shows none, and save
 * shows all so taken names are visible.
 *
 * The filter matches case-insensitively, prefix matches first, so Enter after
 * typing a name picks it. Dotfiles are hidden, unless `hidden` is set, until
 * the filter starts with a dot, as in a shell.
 */
export const rowsIn = ({
  accept,
  directory,
  entries,
  filter,
  hidden,
  mode,
}: Listed): readonly Row[] => {
  const lowered = folded(filter);
  const rows = entries
    .map((entry) => rowOf(directory, entry))
    .filter(
      ({ kind, name }) =>
        folded(name).includes(lowered) &&
        (hidden || !name.startsWith(".") || filter.startsWith(".")) &&
        (kind === RowKind.Directory || offersFile(mode, accept, name)),
    )
    .map((row) => ({ row, starts: startsWith(row, lowered) }))
    .toSorted(
      (a, b) =>
        a.row.kind - b.row.kind ||
        Number(b.starts) - Number(a.starts) ||
        byName.compare(a.row.name, b.row.name),
    )
    .map(({ row }) => row);
  const parent = parentOf(directory);
  return parent !== undefined && "..".startsWith(filter)
    ? [{ kind: RowKind.Parent, name: "..", path: parent }, ...rows]
    : rows;
};

// One for all rows: `localeCompare` makes one per call, which took seconds in
// a big folder.
const byName = new Intl.Collator(undefined, { sensitivity: "base" });

const rowOf = (directory: string, entry: string): Row => {
  const isDirectory = entry.endsWith("/");
  const name = isDirectory ? entry.slice(0, -1) : entry;
  return {
    kind: isDirectory ? RowKind.Directory : RowKind.File,
    name,
    path: pathIn(directory, name),
  };
};

const offersFile = (
  mode: ChooserMode,
  accept: readonly string[],
  name: string,
): boolean => {
  switch (mode) {
    case ChooserMode.Open:
    case ChooserMode.OpenMultiple: {
      return takes(accept, name.toLowerCase());
    }
    case ChooserMode.OpenFolder:
    case ChooserMode.SaveInFolder: {
      return false;
    }
    case ChooserMode.Save: {
      return true;
    }
  }
};

const startsWith = ({ name }: Row, lowered: string): boolean =>
  folded(name).startsWith(lowered);

/**
 * `text` in lower case, each accent joined to its letter. A keyboard types
 * `é` as one character; a name from macOS can hold it as two.
 */
const folded = (text: string): string => text.normalize("NFC").toLowerCase();

/**
 * Whether the lowercase file name has an accepted extension. Matches after a
 * dot, so `tar.gz` matches `backup.tar.gz` but not `notargz`.
 */
const takes = (accept: readonly string[], lowered: string): boolean =>
  accept.length === 0 ||
  accept.some((extension) => lowered.endsWith(`.${extension}`));

import { SERIES } from "./patch-code";
import { isPolicyFile, sensitivePathFindings } from "./sensitive-paths";
import { SUPPLY_CHAIN_FILES } from "./supply-chain";
import { readsUses } from "./uses";

/** Each kind of file some rule reads, by its path. */
const KINDS: readonly ((path: string) => boolean)[] = [
  readsUses,
  (path) => path.endsWith(".patch"),
  (path) => SERIES.match(path),
  (path) => SUPPLY_CHAIN_FILES.match(path),
  (path) => sensitivePathFindings([{ path }]).length > 0,
];

/**
 * Whether the same rules read a file at `from` and at `to`. What a file held
 * at a path they don't read was never judged, so it counts as new at one they
 * do. A manifest is new wherever it moves: its policy grants what it says to
 * other code there.
 */
export const sameKind = (from: string, to: string): boolean =>
  !isPolicyFile(to) && KINDS.every((isKind) => isKind(from) === isKind(to));

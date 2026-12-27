// The stand-in for Electron's `protocol.registerSchemesAsPrivileged`. The
// engine registers an app's own schemes only as it starts, from the schemes
// apps registered on earlier runs, so a scheme it lacks is kept for the next
// start and the app doesn't open this time. See "Requests" in
// docs/architecture/ELECTRON-APPS.md.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import type { CustomScheme } from "./protocol.ts";

/** One of the apps' own schemes the engine registered, as `ready` names it. */
export type RegisteredScheme = {
  readonly scheme: string;
  readonly privileges: readonly string[];
};

/**
 * The privileges the engine grants, by Electron's names. Electron's
 * `stream` and `codeCache` aren't granted yet, so an app asking for them is
 * not held back for them.
 */
const GRANTED = [
  "standard",
  "secure",
  "bypassCSP",
  "corsEnabled",
  "supportFetchAPI",
  "allowServiceWorkers",
] as const;

/**
 * Schemes Chromium or the whole desk already has, which an app may name but
 * whose privileges aren't one app's to change.
 */
const SHARED = new Set(["file", "http", "https", "mailto", "tel"]);

/**
 * Schemes the engine or the web gives a meaning, which no app may register.
 * Matches `IsElectronHandleableScheme` in
 * components/domicile/common/electron_schemes.cc.
 */
const RESERVED = new Set([
  "about",
  "blob",
  "chrome",
  "chrome-error",
  "chrome-extension",
  "chrome-native",
  "chrome-search",
  "chrome-untrusted",
  "data",
  "devtools",
  "domicile",
  "filesystem",
  "googlechrome",
  "intent",
  "isolated-app",
  "javascript",
  "view-source",
  "ws",
  "wss",
]);

/** Whether the engine can register `scheme` for an app. */
const registrable = (scheme: string) =>
  /^[a-z][a-z0-9+.-]*$/.test(scheme) && !RESERVED.has(scheme);

/** The privileges the engine grants that `scheme` asks for. */
const asked = (scheme: CustomScheme): string[] =>
  GRANTED.filter((privilege) => scheme.privileges?.[privilege] === true);

/**
 * The record of apps' schemes, as `domicile` reads it at the desktop's start:
 * each app's package name, then its schemes and the privileges each asked
 * for. Matches `electron_schemes` in platform/core/launch.
 */
const record = z.record(
  z.string(),
  z.array(z.object({ privileges: z.array(z.string()), scheme: z.string() })),
);

/**
 * The granted privileges an app opens without, as it did before the engine
 * granted them: a scheme that lacks only these is kept for the next start.
 */
const OPENS_WITHOUT = new Set(["allowServiceWorkers"]);

/**
 * Electron's `protocol.registerSchemesAsPrivileged` for the app `app`, its
 * package name, on an engine that registered `registered`.
 *
 * A scheme the engine lacks, or lacks a privilege of, is added to the record
 * at `recordPath`, and `refuse` gives up on the app, which doesn't open until
 * the desktop starts again, unless all it lacks is {@link OPENS_WITHOUT}. A
 * scheme no app may register is refused without being kept.
 */
export const createSchemeRegistration = ({
  app,
  recordPath,
  refuse,
  registered,
}: {
  readonly app: string;
  readonly recordPath: string;
  readonly refuse: (why: string) => never;
  readonly registered: readonly RegisteredScheme[];
}) => {
  /** What `scheme` asks for that the engine didn't give it, if it has it. */
  const lacks = (scheme: CustomScheme): string[] | undefined => {
    const found = registered.find(({ scheme: name }) => name === scheme.scheme);
    return found === undefined
      ? undefined
      : asked(scheme).filter(
          (privilege) => !found.privileges.includes(privilege),
        );
  };

  return (schemes: CustomScheme[]) => {
    const missing = schemes.filter(
      (scheme) => !SHARED.has(scheme.scheme) && lacks(scheme)?.length !== 0,
    );
    const needed = missing.filter(
      (scheme) =>
        lacks(scheme)?.every((privilege) => OPENS_WITHOUT.has(privilege)) !==
        true,
    );
    const unregistrable = missing.find(({ scheme }) => !registrable(scheme));
    if (unregistrable !== undefined) {
      refuse(
        `this app registers ${unregistrable.scheme}:, which Domicile's engine keeps for itself`,
      );
    } else if (missing.length > 0) {
      keep(recordPath, app, missing);
      if (needed.length > 0) {
        refuse(
          `this app registers ${needed.map(({ scheme }) => `${scheme}:`).join(", ")}, which Domicile's engine registers only as the desktop starts. It's kept for the next start: restart the desktop to open this app`,
        );
      }
    }
  };
};

/** Adds `schemes` to `app`'s in the record at `path`. */
const keep = (path: string, app: string, schemes: CustomScheme[]) => {
  const kept = readRecord(path);
  const theirs = new Map(
    (kept[app] ?? []).map((scheme) => [scheme.scheme, scheme] as const),
  );
  for (const scheme of schemes) {
    const before = theirs.get(scheme.scheme)?.privileges ?? [];
    theirs.set(scheme.scheme, {
      privileges: [...new Set([...before, ...asked(scheme)])],
      scheme: scheme.scheme,
    });
  }
  kept[app] = [...theirs.values()];
  mkdirSync(dirname(path), { recursive: true });
  // Renamed over it, so a full disk doesn't cut short what it held, and over
  // the file itself when the path is a link.
  const file = existsSync(path) ? realpathSync(path) : path;
  const fresh = `${file}.${process.pid.toString()}`;
  try {
    writeFileSync(fresh, `${JSON.stringify(kept, null, 2)}\n`);
    renameSync(fresh, file);
  } catch (error) {
    rmSync(fresh, { force: true });
    throw error;
  }
};

/** The record at `path`, empty when there is none yet. */
const readRecord = (path: string): z.infer<typeof record> => {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return {};
    } else {
      throw error;
    }
  }
  return record.parse(JSON.parse(text));
};

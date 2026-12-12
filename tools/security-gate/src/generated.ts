/**
 * Generated files: unreadable by design, so the gate makes each from its
 * source at the change's head and refuses the change unless the file is what
 * that makes. The line, capability and endpoint rules skip the file and read
 * its source, in the package it belongs to.
 *
 * Only the gate's own code makes the file, never the pull request's: a
 * generator or a check the pull request could change would prove whatever it
 * printed.
 */
import {
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import {
  BUNDLED,
  LAYER_ENTRY,
} from "../../../platform/sdk/core/codegen/generate-engine-layer";
import type { Finding } from "./finding";
import { runCommand } from "./run-command";

/** The engine's bundle of the SDK's `src/desktop/layer.ts` (its generator, which the gate holds). */
export const ENGINE_LAYER =
  "platform/core/engine/src/third_party/blink/renderer/modules/domicile/domicile_layer.js";

/** What the layer is made from: the SDK's sources and the lockfile. */
const LAYER_SOURCES = "platform/sdk/core/src";
const LAYER_INPUTS = new Bun.Glob(`{${LAYER_SOURCES}/**,bun.lock}`);

/** Whether `path` is a generated file, which the line and policy rules skip. */
export const isGenerated = (path: string): boolean => path === ENGINE_LAYER;

/** Where the gate's own checkout is, whose bundler script and install it uses. */
type Trusted = { readonly checkout: string };

/**
 * A finding for the generated file when the change touches it or its sources
 * and it is not what they make at `head`.
 */
export const generatedFindings = async (
  head: string,
  changed: readonly string[],
  trusted: Trusted,
  make: (head: string, trusted: Trusted) => Promise<Uint8Array> = layerAt,
): Promise<Finding[]> => {
  if (
    !changed.some((path) => path === ENGINE_LAYER || LAYER_INPUTS.match(path))
  ) {
    return [];
  }
  const listed = await runCommand([
    "git",
    "ls-tree",
    "--full-tree",
    "--name-only",
    "-z",
    head,
    "--",
    ENGINE_LAYER,
  ]);
  if (listed === "") {
    return [];
  }
  const checkedIn = await blobAt(`${head}:${ENGINE_LAYER}`);
  let made: Uint8Array;
  try {
    made = await make(head, trusted);
  } catch (error) {
    // Printable ASCII only: from space to tilde.
    const reason = (error instanceof Error ? error.message : String(error))
      .replaceAll(/[^ -~]/g, " ")
      .slice(0, 300);
    return [
      {
        path: ENGINE_LAYER,
        rule: "generated-mismatch",
        why: `The gate could not bundle the SDK's ${LAYER_ENTRY} to check it (${reason}), and it never reads this file, which is minified.`,
      },
    ];
  }
  // Bytes, not text: decoding could map different bytes to the same text.
  return Buffer.from(made).equals(checkedIn)
    ? []
    : [
        {
          path: ENGINE_LAYER,
          rule: "generated-mismatch",
          why: `It is not what the SDK's ${LAYER_ENTRY} bundles to at this head, and the gate never reads it, which is minified.`,
        },
      ];
};

/** The generator the gate runs, from its own checkout. */
const GENERATOR = "platform/sdk/core/codegen/generate-engine-layer.ts";

/** `domicile_layer.js` as `head`'s sources make it, by main's generator. */
export const layerAt = async (
  head: string,
  given: Trusted,
): Promise<Uint8Array> => {
  // The bundler runs in another directory, so the checkout must be absolute.
  const trusted = { checkout: resolve(given.checkout) };
  const root = mkdtempSync(join(tmpdir(), "gate-layer-"));
  try {
    await layOutSources(head, root);
    await layOutPackages(head, root, trusted);
    const out = join(root, "domicile_layer.js");
    // An empty environment: nothing the pull request's sources could read.
    const child = Bun.spawn(
      [
        // This bun, by its path: the environment below has no PATH.
        process.execPath,
        // The trusted checkout's generator, never the head's.
        join(trusted.checkout, GENERATOR),
        "--root",
        root,
        out,
      ],
      {
        cwd: root,
        env: { HOME: root },
        stderr: "ignore",
        stdout: "ignore",
      },
    );
    const code = await child.exited;
    if (code !== 0) {
      // Not the bundler's words: an error can quote a file it read, and
      // what the pull request's sources could import includes this
      // process's environment, which holds the job's token.
      throw new Error(`the bundler exited ${code}`);
    }
    return readFileSync(out);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
};

/** The SDK's sources at `head`, as plain files: a link or submodule stops it. */
const layOutSources = async (head: string, root: string): Promise<void> => {
  const listing = await runCommand([
    "git",
    "ls-tree",
    "-r",
    "-z",
    "--full-tree",
    head,
    "--",
    LAYER_SOURCES,
  ]);
  for (const entry of listing.split("\0").filter((line) => line !== "")) {
    const match = /^(\d{6}) blob ([0-9a-f]+)\t(.+)$/s.exec(entry);
    if (match === null || (match[1] !== "100644" && match[1] !== "100755")) {
      throw new Error(`${entry.split("\t")[1] ?? entry} is not a plain file`);
    }
    const [, , blob, path] = match as unknown as [
      string,
      string,
      string,
      string,
    ];
    if (
      !path.startsWith(`${LAYER_SOURCES}/`) ||
      path.split("/").includes("..")
    ) {
      throw new Error(`${path} is outside ${LAYER_SOURCES}`);
    }
    const child = Bun.spawn(["git", "cat-file", "blob", blob], {
      stderr: "ignore",
      stdout: "pipe",
    });
    const [bytes, code] = await Promise.all([
      new Response(child.stdout).arrayBuffer(),
      child.exited,
    ]);
    if (code !== 0) {
      throw new Error(`git cat-file ${blob} exited ${code}`);
    }
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), new Uint8Array(bytes));
  }
};

/** One `packages` entry of `bun.lock`: its `name@version` and integrity. */
const lockEntry = (
  lock: unknown,
  name: string,
): { spec: string; integrity: string } => {
  const entry = (lock as { packages?: Record<string, unknown> } | undefined)
    ?.packages?.[name];
  if (
    !Array.isArray(entry) ||
    typeof entry[0] !== "string" ||
    entry[1] !== "" ||
    typeof entry[3] !== "string"
  ) {
    throw new Error(`bun.lock has no registry entry for ${name}`);
  }
  return { integrity: entry[3], spec: entry[0] };
};

/** The version in a `name@version` spec, which must be a plain version. */
const versionOf = (name: string, spec: string): string => {
  const version = spec.startsWith(`${name}@`)
    ? spec.slice(name.length + 1)
    : "";
  if (!/^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`bun.lock names ${name} as ${spec}, not a plain version`);
  }
  return version;
};

/**
 * Each of {@link BUNDLED} at the version `head`'s lockfile names, in
 * `<root>/node_modules`: from the gate's own install when main's lockfile
 * names the same version and integrity, else downloaded from npm and checked
 * against that integrity.
 */
const layOutPackages = async (
  head: string,
  root: string,
  trusted: Trusted,
): Promise<void> => {
  const lock = Bun.JSONC.parse(
    await runCommand(["git", "cat-file", "blob", `${head}:bun.lock`]),
  );
  const mainLock = Bun.JSONC.parse(
    readFileSync(join(trusted.checkout, "bun.lock"), "utf8"),
  );
  for (const name of BUNDLED) {
    const wanted = lockEntry(lock, name);
    const version = versionOf(name, wanted.spec);
    const target = join(root, "node_modules", name);
    mkdirSync(dirname(target), { recursive: true });
    let ours: { spec: string; integrity: string } | undefined;
    try {
      ours = lockEntry(mainLock, name);
    } catch {
      ours = undefined;
    }
    const installed = join(
      trusted.checkout,
      "node_modules",
      ".bun",
      `${name.replace("/", "+")}@${version}`,
      "node_modules",
      name,
    );
    if (
      ours?.spec === wanted.spec &&
      ours.integrity === wanted.integrity &&
      isDirectory(installed)
    ) {
      cpSync(installed, target, { dereference: true, recursive: true });
    } else {
      await download(name, version, wanted.integrity, target);
    }
    refuseLinks(target);
  }
};

const isDirectory = (path: string): boolean => {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** A package's npm tarball, checked against `integrity` and unpacked to `target`. */
const download = async (
  name: string,
  version: string,
  integrity: string,
  target: string,
): Promise<void> => {
  const [algorithm, digest] = integrity.split(/-(.*)/s);
  if (algorithm !== "sha512" || digest === undefined || digest === "") {
    throw new Error(`bun.lock's integrity for ${name} is not sha512`);
  }
  const url = `https://registry.npmjs.org/${name}/-/${basename(name)}-${version}.tgz`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url} answered ${response.status}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (
    new Bun.CryptoHasher("sha512").update(bytes).digest("base64") !== digest
  ) {
    throw new Error(`${url} is not what bun.lock's integrity names`);
  }
  const work = mkdtempSync(join(dirname(target), ".unpack-"));
  try {
    writeFileSync(join(work, "package.tgz"), bytes);
    await runCommand([
      "tar",
      "-xzf",
      join(work, "package.tgz"),
      "-C",
      work,
      "--no-same-owner",
      "--no-same-permissions",
    ]);
    refuseLinks(join(work, "package"));
    cpSync(join(work, "package"), target, { recursive: true });
  } finally {
    rmSync(work, { force: true, recursive: true });
  }
};

/** Throws on any link or special file under `path`, which could reach outside it. */
const refuseLinks = (path: string): void => {
  const stat = lstatSync(path);
  if (stat.isDirectory()) {
    for (const entry of readdirSync(path)) {
      refuseLinks(join(path, entry));
    }
  } else if (!stat.isFile()) {
    throw new Error(
      `${basename(path)} in a bundled package is not a plain file`,
    );
  }
};

/** A blob's bytes, by any name git takes for one. */
const blobAt = async (name: string): Promise<Buffer> => {
  const child = Bun.spawn(["git", "cat-file", "blob", name], {
    stderr: "ignore",
    stdout: "pipe",
  });
  const [bytes, code] = await Promise.all([
    new Response(child.stdout).arrayBuffer(),
    child.exited,
  ]);
  if (code !== 0) {
    throw new Error(`git cat-file blob ${name} exited ${code}`);
  }
  return Buffer.from(bytes);
};

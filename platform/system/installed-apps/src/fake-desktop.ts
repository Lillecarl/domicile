// A desktop's files, processes and D-Bus over an in-memory tree, for a
// shell's tests.

import type { Result } from "@cprussin/option-result";
import { Err, None, Ok, Some } from "@cprussin/option-result";
import type { AppDomicile } from "@domicile-desktop/sdk/desktop/app-desktop";
import type { Apps } from "@domicile-desktop/sdk/desktop/apps";
import type {
  AppName,
  DbusBody,
  DirEntry,
  IconQuery,
  InstalledApp,
  Openers,
  Ran,
  Stat,
  Subprocess,
  SystemError,
} from "@domicile-desktop/sdk/system";
import { FileType, SystemErrorKind } from "@domicile-desktop/sdk/system";
import { appIdName } from "./app-id-name";

/**
 * A file's contents, a symlink to another path in the tree, or a path every
 * call on fails.
 */
export type Node =
  string | Uint8Array | { linksTo: string } | { fails: SystemErrorKind };

/** What a spawned argv writes and how it ends. */
export type Spawned = {
  stdout: Uint8Array | string;
  stderr: string;
  code: number;
};

export type FakeDesktop = AppDomicile & {
  readonly apps: Apps;
  /** Every path read, listed or statted, in order. */
  touched: string[];
  /** Each call to `apps.icons`, in order. */
  iconQueries: { names: readonly string[]; query: IconQuery }[];
};

/**
 * What the desk's applications are: what `apps.installed` lists, what
 * `apps.openers` answers for a path, the IDs `apps.defaults` names for a
 * content type, what `apps.names` names an app ID (by default, the installed
 * entry whose ID it is, else the ID made readable), the icons `apps.icons` finds by name, whatever
 * the query, and the desk's terminal. A path with no openers is not found.
 */
export type FakeApps = {
  installed?: readonly InstalledApp[];
  openers?: Readonly<Record<string, Openers>>;
  defaults?: Readonly<Record<string, readonly string[]>>;
  names?: Readonly<Record<string, Omit<AppName, "id">>>;
  /** A `data:` URL, or one with `symbolic` set. */
  icons?: Readonly<Record<string, string | { url: string; symbolic: boolean }>>;
  terminal?: readonly string[];
};

/**
 * Application `id` named `name`, which runs its name in lower case, with
 * nothing else set but `more`.
 */
export const installedApp = (
  id: string,
  name: string,
  more: Partial<InstalledApp> = {},
): InstalledApp => ({
  command: [name.toLowerCase()],
  comment: undefined,
  genericName: undefined,
  icon: undefined,
  id,
  keywords: [],
  mimeTypes: [],
  name,
  noDisplay: false,
  origin: undefined,
  preview: undefined,
  terminal: false,
  windowClass: undefined,
  ...more,
});

type Tree = Readonly<Record<string, Node>>;

/**
 * What `apps.names` names `id`: as `apps.names` says, else by the installed
 * entry whose desktop file ID it is, else by the ID made readable.
 */
const nameOf = (apps: FakeApps, id: string): Omit<AppName, "id"> => {
  const entry = apps.installed?.find((app) => app.id === `${id}.desktop`);
  return (
    apps.names?.[id] ??
    (entry === undefined
      ? { icon: id, name: appIdName(id) }
      : { icon: entry.icon ?? id, name: entry.name })
  );
};

/** The Settings portal interface `readIconTheme` reads. */
const SETTINGS = "org.freedesktop.impl.portal.Settings";

/**
 * A desktop whose files are `tree`, keyed by path, with the directories
 * between them implied. `spawned` answers `spawn` and `run`. Its Settings
 * portal serves `iconTheme`, or no icon theme when `undefined`. Its
 * applications are `apps`.
 */
export const fakeDesktop = (
  tree: Tree,
  spawned: (argv: readonly string[]) => Spawned = unexpected,
  iconTheme: string | undefined = undefined,
  apps: FakeApps = {},
): FakeDesktop => {
  const touched: string[] = [];
  const iconQueries: FakeDesktop["iconQueries"] = [];
  const at = (path: string): Result<Found, SystemError> => {
    touched.push(path);
    return found(tree, path);
  };
  const readFile = (path: string): Result<Uint8Array, SystemError> =>
    at(path).andThen((node) =>
      typeof node === "string" || node instanceof Uint8Array
        ? Ok(bytesOf(node))
        : Err({ kind: SystemErrorKind.IsADirectory, message: path }),
    );
  return {
    apps: {
      defaults: (contentType) =>
        Promise.resolve(Ok([...(apps.defaults?.[contentType] ?? [])])),
      icons: (names, query) => {
        iconQueries.push({ names: [...names], query });
        return Promise.resolve(
          Ok(
            [...new Set(names)].flatMap((name) => {
              const icon = apps.icons?.[name];
              return icon === undefined
                ? []
                : [
                    typeof icon === "string"
                      ? { name, symbolic: false, url: icon }
                      : { name, ...icon },
                  ];
            }),
          ),
        );
      },
      installed: () => Promise.resolve(Ok([...(apps.installed ?? [])])),
      names: (ids) =>
        Promise.resolve(Ok(ids.map((id) => ({ id, ...nameOf(apps, id) })))),
      openers: (path) => {
        const found = apps.openers?.[path];
        return Promise.resolve(
          found === undefined
            ? Err({ kind: SystemErrorKind.NotFound, message: path })
            : Ok(found),
        );
      },
      terminal: () =>
        Promise.resolve(
          Ok(apps.terminal === undefined ? None() : Some([...apps.terminal])),
        ),
    },
    dbus: {
      call: (call) =>
        call.interface === SETTINGS && call.member === "ReadAll"
          ? Promise.resolve(Ok(settings(iconTheme)))
          : unexpected(),
      match: unexpected,
    },
    files: {
      createDir: unexpected,
      read: (path) => Promise.resolve(readFile(path)),
      readDir: (path) =>
        Promise.resolve(
          at(path).andThen((node) =>
            typeof node === "string" || node instanceof Uint8Array
              ? Err({ kind: SystemErrorKind.NotADirectory, message: path })
              : Ok(listing(tree, node.directory)),
          ),
        ),
      readText: (path) =>
        Promise.resolve(
          readFile(path).map((bytes) => new TextDecoder().decode(bytes)),
        ),
      stat: (path) =>
        Promise.resolve(
          at(path).map(
            (node): Stat =>
              typeof node === "string" || node instanceof Uint8Array
                ? {
                    fileType: FileType.File,
                    modifiedMs: undefined,
                    realPath: path,
                    size: bytesOf(node).byteLength,
                  }
                : {
                    fileType: FileType.Directory,
                    modifiedMs: undefined,
                    realPath: path,
                    size: 0,
                  },
          ),
        ),
      watch: unexpected,
      watchDevices: unexpected,
      write: unexpected,
    },
    iconQueries,
    processes: {
      run: (argv) => {
        const { code, stderr, stdout } = spawned(argv);
        const ran: Ran = {
          code,
          signal: undefined,
          stderr,
          stdout: new TextDecoder().decode(bytesOf(stdout)),
        };
        return Promise.resolve(Ok(ran));
      },
      spawn: (argv) => Promise.resolve(Ok(subprocess(spawned(argv)))),
      terminal: unexpected,
    },
    touched,
  };
};

/** `ReadAll`'s answer for `org.gnome.desktop.interface`. */
const settings = (iconTheme: string | undefined): DbusBody => ({
  body: [
    iconTheme === undefined
      ? {}
      : {
          "org.gnome.desktop.interface": {
            "icon-theme": { signature: "s", value: iconTheme },
          },
        },
  ],
  signature: "a{sa{sv}}",
});

/** A file's contents, or the directory a path resolved to. */
type Found = string | Uint8Array | { directory: string };

/** What is at `path`, following symlinks. */
const found = (tree: Tree, path: string): Result<Found, SystemError> => {
  const node = tree[path];
  const linkedParent = Object.entries(tree)
    .flatMap(([link, each]) =>
      typeof each === "object" && "linksTo" in each
        ? [{ link, to: each.linksTo }]
        : [],
    )
    .find(({ link }) => path.startsWith(`${link}/`));
  if (linkedParent !== undefined) {
    const { link, to } = linkedParent;
    return found(tree, `${to}${path.slice(link.length)}`);
  } else if (node === undefined) {
    return Object.keys(tree).some((each) => each.startsWith(`${path}/`))
      ? Ok({ directory: path })
      : Err({ kind: SystemErrorKind.NotFound, message: path });
  } else if (typeof node === "string" || node instanceof Uint8Array) {
    return Ok(node);
  } else {
    return "linksTo" in node
      ? found(tree, node.linksTo)
      : Err({ kind: node.fails, message: path });
  }
};

const listing = (tree: Tree, path: string): DirEntry[] => {
  const names = new Map<string, FileType>();
  for (const [each, node] of Object.entries(tree)) {
    if (each.startsWith(`${path}/`)) {
      const [name = "", ...below] = each.slice(path.length + 1).split("/");
      names.set(name, below.length > 0 ? FileType.Directory : ownType(node));
    }
  }
  return [...names].map(([name, fileType]) => ({ fileType, name }));
};

/** A node's type without following it. */
const ownType = (node: Node): FileType =>
  typeof node === "object" && "linksTo" in node
    ? FileType.Symlink
    : FileType.File;

const subprocess = ({ code, stderr, stdout }: Spawned): Subprocess => ({
  closeStdin: unexpected,
  exited: Promise.resolve(Ok({ code, signal: undefined })),
  kill: unexpected,
  stderr: streamOf(bytesOf(stderr)),
  stdout: streamOf(bytesOf(stdout)),
  write: unexpected,
});

const bytesOf = (data: string | Uint8Array): Uint8Array =>
  typeof data === "string" ? new TextEncoder().encode(data) : data;

const streamOf = (bytes: Uint8Array): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start: (controller) => {
      controller.enqueue(bytes);
      controller.close();
    },
  });

const unexpected = (): never => {
  throw new Error("the code under test made a call this fake does not take");
};

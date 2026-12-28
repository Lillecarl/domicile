// Each theme's photographs with the config's folders listed, for the rotation.

import type { Files } from "@domicile-desktop/sdk/desktop/files";
import { logger } from "@domicile-desktop/sdk/logger";
import { eachOf } from "@domicile-desktop/sdk/streams";
import type { Listened } from "@domicile-desktop/sdk/system";
import {
  FileType,
  ListenedKind,
  WatchState,
} from "@domicile-desktop/sdk/system";
import { useEffect, useState } from "react";

import type { Wallpapers } from "./wallpapers";
import { isWebAddress } from "./wallpapers";

const log = logger("wallpaper");

type FolderCalls = Pick<Files, "readDir" | "stat" | "watch">;

/** The names a folder's images end in. */
const IMAGE = /\.(avif|gif|jpe?g|png|webp)$/i;

/** How long a folder is quiet before it is listed: a copy may still be running. */
const QUIET_MS = 1000;

/**
 * `wallpapers` with each folder replaced by its images, sorted by name, and
 * again after a change to them. `undefined` until the folders are read. A path
 * that cannot be read is logged and left out.
 *
 * `files` and `wallpapers` must be stable: a new one lists again.
 */
export const useWallpapers = (
  files: FolderCalls,
  wallpapers: Wallpapers,
): Wallpapers | undefined => {
  const [listed, setListed] = useState<Wallpapers | undefined>(undefined);

  useEffect(
    () => followWallpapers(files, wallpapers, setListed),
    [files, wallpapers],
  );

  return listed;
};

/**
 * Calls `onListed` with `wallpapers` listed now and after each change to a
 * folder's images, until the returned function is called.
 */
const followWallpapers = (
  files: FolderCalls,
  { dark, light }: Wallpapers,
  onListed: (listed: Wallpapers) => void,
): (() => void) => {
  const following: Following = {
    listing: 0,
    quiet: undefined,
    stopped: false,
  };
  const list = async () => {
    following.listing += 1;
    const { listing } = following;
    const [darkPhotos, lightPhotos] = await Promise.all([
      listPhotos(files, dark),
      listPhotos(files, light),
    ]);
    if (listing === following.listing && !following.stopped) {
      onListed({ dark: darkPhotos, light: lightPhotos });
    }
  };
  const paths = new Set(
    [...dark, ...light]
      .filter((photo) => !isWebAddress(photo))
      .map((photo) => homeRelative(photo)),
  );
  const watches = [...paths].map((path) => ({
    path,
    watch: new WatchState<Listened<string>>(),
  }));
  // Watched before they are listed, so no change between the two is missed.
  Promise.all(
    watches.map(({ path, watch }) =>
      watchFolder(files, path, watch, () => {
        clearTimeout(following.quiet);
        following.quiet = setTimeout(() => {
          list().catch(reportListing);
        }, QUIET_MS);
      }),
    ),
  )
    .then(list)
    .catch(reportListing);
  return () => {
    following.stopped = true;
    clearTimeout(following.quiet);
    for (const { watch } of watches) {
      watch.stop();
    }
  };
};

type Following = {
  /** Counts the listings. Only the newest is shown, since they can cross. */
  listing: number;
  /** Runs out once the folders are quiet. */
  quiet: ReturnType<typeof setTimeout> | undefined;
  stopped: boolean;
};

/** Log that the wallpapers could not be listed. */
const reportListing = (error: unknown): void => {
  log.error("cannot list the wallpapers", error);
};

/**
 * Calls `changed` after each change to the images in the folder at `path`,
 * until `watch` stops. Settles once the watch has started. A folder that
 * cannot be watched is logged. {@link listPath} logs a path that cannot be
 * read.
 */
const watchFolder = async (
  files: FolderCalls,
  path: string,
  watch: WatchState<Listened<string>>,
  changed: () => void,
): Promise<void> => {
  const isFolder = (await files.stat(path)).match({
    Err: () => false,
    Ok: ({ fileType }) => fileType === FileType.Directory,
  });
  if (isFolder && !watch.stopped) {
    const report = (error: unknown) => {
      log.error(`cannot watch the wallpaper folder ${path}`, error);
    };
    (await files.watch(path)).match({
      Err: report,
      Ok: (listening) => {
        watch.listen(listening);
        eachOf(listening.items, (heard) => {
          if (!watch.stopped && isAboutImages(heard, path)) {
            changed();
          }
        }).catch(report);
        listening.ended
          .then((ended) => {
            ended.match({
              Err: report,
              Ok: () => {
                /* stopped with the wallpaper */
              },
            });
          })
          .catch(report);
      },
    });
  }
};

/**
 * Whether `heard` may change which images the folder at `path` has. It names the
 * folder itself, by its absolute path, when the kernel dropped changes in it.
 */
const isAboutImages = (heard: Listened<string>, path: string): boolean =>
  heard.kind === ListenedKind.Missed ||
  heard.item === path ||
  heard.item.endsWith(`/${path}`) ||
  IMAGE.test(heard.item);

/** One theme's `photos`, with each folder replaced by its images. */
const listPhotos = async (
  files: FolderCalls,
  photos: readonly string[],
): Promise<readonly string[]> =>
  (
    await Promise.all(
      photos.map((photo) =>
        isWebAddress(photo)
          ? Promise.resolve([photo])
          : listPath(files, homeRelative(photo)),
      ),
    )
  ).flat();

/** `path` without a leading `~/`, which the file calls read from the home. */
const homeRelative = (path: string): string =>
  path.startsWith("~/") ? path.slice(2) : path;

/** The image at `path`, or the images in the folder at `path`. */
const listPath = async (
  files: FolderCalls,
  path: string,
): Promise<readonly string[]> =>
  (await files.stat(path)).match({
    Err: (error) => {
      log.error(`cannot read the wallpaper ${path}`, error);
      return Promise.resolve([]);
    },
    Ok: ({ fileType }) =>
      fileType === FileType.Directory
        ? listFolder(files, path)
        : Promise.resolve([path]),
  });

/**
 * The images in the folder at `path`, by name. Links count, since a folder a
 * package manager writes holds links.
 */
const listFolder = async (
  files: FolderCalls,
  path: string,
): Promise<readonly string[]> =>
  (await files.readDir(path)).match({
    Err: (error) => {
      log.error(`cannot list the wallpaper folder ${path}`, error);
      return [];
    },
    Ok: (entries) =>
      entries
        .filter(
          ({ fileType, name }) =>
            fileType !== FileType.Directory &&
            fileType !== FileType.Other &&
            IMAGE.test(name),
        )
        .map(({ name }) => name)
        .toSorted()
        .map((name) => `${path}/${name}`),
  });

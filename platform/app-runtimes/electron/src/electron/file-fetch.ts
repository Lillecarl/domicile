// `fetch` as Electron's `net.fetch` and `session.fetch` answer it: a `file:`
// URL is the file, which Node's `fetch` refuses.

import { openAsBlob } from "node:fs";
import { stat } from "node:fs/promises";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";

import type { Network } from "./network.ts";

/** The files this module answered with, so protocol.ts hands the engine the path. */
const files = new WeakMap<Response, string>();

/** Content types by extension, for the files apps serve their pages. */
const TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css;charset=utf-8",
  ".gif": "image/gif",
  ".htm": "text/html;charset=utf-8",
  ".html": "text/html;charset=utf-8",
  ".ico": "image/vnd.microsoft.icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript;charset=utf-8",
  ".json": "application/json;charset=utf-8",
  ".map": "application/json;charset=utf-8",
  ".mjs": "text/javascript;charset=utf-8",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".ogg": "audio/ogg",
  ".otf": "font/otf",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".txt": "text/plain;charset=utf-8",
  ".wasm": "application/wasm",
  ".wav": "audio/wav",
  ".webm": "video/webm",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".xml": "application/xml;charset=utf-8",
};

/** The content type of `path`, by its extension, or none. */
export const typeOf = (path: string): string | undefined =>
  TYPES[extname(path).toLowerCase()];

/**
 * `path`'s file as a response, or none when it isn't a file. `headers` are
 * the answer's own; a content type by extension goes in when they have none.
 */
export const fileResponse = async (
  path: string,
  headers: Headers = new Headers(),
  status = 200,
): Promise<Response | undefined> => {
  const found = await stat(path).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  });
  if (found?.isFile() !== true) {
    return undefined;
  }
  const type = typeOf(path);
  if (type !== undefined && !headers.has("content-type")) {
    headers.set("content-type", type);
  }
  // A blob reads the file only when its body is read: the engine reads the
  // file itself, and a stream would hold it open until then, for good.
  const response = new Response(await openAsBlob(path), { headers, status });
  if (!headers.has("content-type")) {
    // None the blob gives either: Bun's names every file's type.
    response.headers.delete("content-type");
  }
  files.set(response, path);
  return response;
};

/** Electron's `net.fetch`: the app's `fetch`, with `file:` URLs read from disk. */
export const fetchWithFiles = async (
  network: Network,
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> => {
  const url = input instanceof Request ? input.url : String(input);
  if (url.startsWith("file:")) {
    const answer = await fileResponse(fileURLToPath(url));
    if (answer === undefined) {
      // As Electron's fails: a network error.
      throw new TypeError(`fetch failed: no file at ${url}`);
    }
    return answer;
  }
  return await network.fetch(input, init);
};

/** The file a response of `fileResponse` reads, while unchanged. */
export const fileOf = (response: Response): string | undefined =>
  files.get(response);

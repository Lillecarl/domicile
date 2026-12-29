import { useCallback, useEffect, useRef, useState } from "react";

import { ConfigKind, configState } from "./config-state";
import type { SettingsFiles, SettingsHost, Target } from "./host";
import { useReadOnFocus } from "./useReadOnFocus";

/**
 * The desktop's files, read again whenever one changes on disk, and as the
 * window is shown or gains focus: another shell can run by then, with options
 * of its own, and the host doesn't say when one is loaded.
 */
export const useSettingsFiles = (host: SettingsHost) => {
  const [files, setFiles] = useState<SettingsFiles | undefined>(undefined);
  const [failure, setFailure] = useState<unknown>(undefined);

  // How many writes were asked for. A read asked for before the latest of
  // them holds older files than those shown, and each write reads again.
  const writes = useRef(0);

  const reload = useCallback(() => {
    const asked = writes.current;
    host.read().then(
      (read) => {
        if (writes.current === asked) {
          setFiles(read);
        }
        setFailure(undefined);
      },
      (error: unknown) => {
        setFailure(error);
      },
    );
  }, [host]);

  useReadOnFocus(reload);
  // A new shell shows the window anew, though not always with the keyboard.
  useEffect(() => {
    const shown = () => {
      if (document.visibilityState === "visible") {
        reload();
      }
    };
    document.addEventListener("visibilitychange", shown);
    return () => {
      document.removeEventListener("visibilitychange", shown);
    };
  }, [reload]);
  useEffect(() => host.onChange(reload), [host, reload]);

  /**
   * Replaces a file, showing its new text at once so the next change builds
   * on it, then shows the file as the host has it, written or refused.
   */
  const write = useCallback(
    async (file: Target, text: string) => {
      writes.current += 1;
      setFiles((current) =>
        current === undefined ? undefined : withText(current, file, text),
      );
      try {
        await host.write(file, text);
      } finally {
        reload();
      }
    },
    [host, reload],
  );

  return { failure, files, write };
};

/**
 * `files` with `text` in `file`, or as they are for a config the form cannot
 * read, which the host refuses.
 */
const withText = (
  files: SettingsFiles,
  file: Target,
  text: string,
): SettingsFiles => {
  const current = files[file];
  if (current === undefined) {
    throw new Error(`The desktop has no ${file} file to write`);
  } else {
    const next = { ...files, [file]: { ...current, text } };
    return file === "config" && configState(next).kind === ConfigKind.Unreadable
      ? files
      : next;
  }
};

// A page's file chooser request, parsed from the engine's event into the
// `FilePicker`'s `FileRequest`.
//
// The engine ships separately, so its mode string is external data (see
// `WEBVIEW_FILE_CHOOSER_MODES`). It is parsed only here, and unknown modes
// throw rather than show the wrong picker.

import { WEBVIEW_FILE_CHOOSER_MODES } from "@domicile-desktop/sdk/webview-element";
import type { FileRequest } from "@domicile-desktop/sdk-component-library/file-request";
import { ChooserMode } from "@domicile-desktop/sdk-component-library/file-request";
import { z } from "zod";

/**
 * Maps the engine's mode string to a {@link ChooserMode}. Throws on an unknown
 * mode, which a newer engine could send.
 */
const modeSchema = z.enum(WEBVIEW_FILE_CHOOSER_MODES).transform((mode) => {
  switch (mode) {
    case "open": {
      return ChooserMode.Open;
    }
    case "open-multiple": {
      return ChooserMode.OpenMultiple;
    }
    case "open-folder": {
      return ChooserMode.OpenFolder;
    }
    case "save": {
      return ChooserMode.Save;
    }
  }
});

/**
 * Reads the engine's start folder: `""` and an engine without the attribute
 * both mean the home.
 */
const folderSchema = z
  .string()
  .optional()
  .transform((folder) => (folder === "" ? undefined : folder));

/** The `FileRequest` for a page's file chooser event, browsing `folders`. */
export const fileRequestOf = (
  event: DomicileFileChooserEvent,
  folders: FileRequest["folders"],
): FileRequest => ({
  accept: event.accept,
  cancel: () => {
    event.cancel();
  },
  choose: (paths) => {
    event.choose(paths);
  },
  currentFolder: folderSchema.parse(event.currentFolder),
  folders,
  home: event.home,
  mode: modeSchema.parse(event.mode),
  suggestedName: event.suggestedName,
});

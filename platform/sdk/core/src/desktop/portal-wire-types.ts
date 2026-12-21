// Generated from `platform/core/protocol/wire/protocol.schema.json` by
// `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change
// `platform/core/protocol`, write its schema afresh (see `tests/schema.rs`
// there) and run `bun run generate` in `platform/sdk/core`.
//
// A portal answer as the compositor reads it, which `portal-wire.ts`
// writes. Types only, so the engine layer bundles nothing of it.

/** What an agent may reach. */
export type AgentReach =
  | {
      type: "desk";
    }
  | {
      type: "windows";
      windows: AgentWindow[];
    };

/** A window an agent may be let reach. */
export type AgentWindow = {
  /** A native window's desktop entry id, or a browser window's app id. */
  app?: string | null | undefined;
  /** Its `list-windows` id: its `ext-foreign-toplevel-list-v1` identifier. */
  id: string;
  kind: WindowKind;
  /** Empty when it has none. */
  title: string;
};

/** A source the user picked in a [`ScreenCastDialog`]. */
export type CastPick =
  | {
      /**
       * Part of it alone, in pixels of its frame as
       * [`PreviewedWindow`] draws it. All of it when `None`.
       */
      area?: ShotRect | null | undefined;
      id: string;
      type: "window";
    }
  | {
      /**
       * Part of it alone, in pixels of its frame as
       * [`PreviewedWindow`] draws it. All of it when `None`.
       */
      area?: ShotRect | null | undefined;
      id: string;
      title: string;
      type: "browser_window";
    }
  | {
      name: string;
      type: "monitor";
    }
  | {
      position: [number, number];
      size: [number, number];
      type: "region";
    };

/** The chord the user chose for one shortcut of a [`ShortcutsDialog`]. */
export type ChosenTrigger = {
  id: string;
  /** Absent when the user cleared it. */
  trigger?: string | null | undefined;
};

/** IPP's `print-color-mode`, as far as a dialog offers it. */
export type ColorMode = "color" | "monochrome";

/** Input devices a session asks for or was granted. */
export type Devices = {
  keyboard: boolean;
  pointer: boolean;
  touchscreen: boolean;
};

/** What the user chose in a [`PortalKind::FileChooser`]. */
export type FileChooserAnswer = {
  /** Each [`FileChoice::id`]'s answer. */
  choices: Record<string, string>;
  /** The index in [`FileChooserDialog::filters`] in use. */
  current_filter?: number | null | undefined;
  /**
   * Absolute paths: the files, or the folder for
   * [`FileChooserMode::SaveFiles`].
   */
  paths: string[];
};

/** IPP's `orientation-requested`. */
export type Orientation =
  | "portrait"
  | "landscape"
  | "reverse_landscape"
  | "reverse_portrait";

/** Pages `first` to `last`, counted from 1, both included. */
export type PageRange = {
  first: number;
  last: number;
};

/**
 * The shell's answer to a [`PortalRequest`].
 *
 * Each backend reads only its own kind; any other answer refuses the
 * request.
 */
export type PortalAnswer =
  | {
      kind: "access";
    }
  | {
      choice: string;
      kind: "app_chooser";
    }
  | (FileChooserAnswer & {
      kind: "file_chooser";
    })
  | {
      clipboard: boolean;
      devices: Devices;
      kind: "remote_desktop";
    }
  | {
      kind: "input_capture";
    }
  | {
      kind: "dynamic_launcher";
      name: string;
    }
  | {
      kind: "screen_cast";
      microphone?: RecordMicrophone | null | undefined;
      seconds?: number | null | undefined;
      silent?: boolean | undefined;
      sources: CastPick[];
    }
  | {
      kind: "print";
      options: PrintOptions;
      printer: string;
    }
  | {
      kind: "save_to_pdf";
      options: PrintOptions;
      path: string;
    }
  | {
      kind: "stop";
    }
  | {
      kind: "global_shortcuts";
      triggers: ChosenTrigger[];
    }
  | {
      area: ShotRect;
      copy?: boolean | undefined;
      kind: "screenshot";
    }
  | {
      /**
       * Part of it alone, in pixels of its frame as
       * [`PreviewedWindow`] draws it. All of it when `None`.
       */
      area?: ShotRect | null | undefined;
      copy?: boolean | undefined;
      id: string;
      kind: "screenshot_window";
    }
  | {
      /**
       * Part of it alone, in pixels of its frame as
       * [`PreviewedWindow`] draws it. All of it when `None`.
       */
      area?: ShotRect | null | undefined;
      copy?: boolean | undefined;
      id: string;
      kind: "screenshot_browser_window";
    }
  | {
      copy?: boolean | undefined;
      kind: "screenshot_marked_up";
      png: string;
    }
  | {
      kind: "pick_color";
      x: number;
      y: number;
    }
  | {
      kind: "agent";
      reach: AgentReach;
      remember?: boolean | undefined;
    }
  | {
      kind: "change";
    }
  | {
      kind: "pause";
    }
  | {
      kind: "resume";
    }
  | {
      kind: "discard";
    }
  | {
      kind: "pressed";
    }
  | {
      kind: "released";
    }
  | {
      kind: "canceled";
    }
  | {
      kind: "refused";
    };

/** A print job's options. An absent option is the printer's default. */
export type PrintOptions = {
  color_mode?: ColorMode | null | undefined;
  copies: number;
  /** A [`Media::name`]. */
  media?: string | null | undefined;
  orientation?: Orientation | null | undefined;
  /** Empty prints every page. */
  pages: PageRange[];
  quality?: PrintQuality | null | undefined;
  sides?: Sides | null | undefined;
};

/** IPP's `print-quality`. */
export type PrintQuality = "draft" | "normal" | "high";

/** The microphone the shell's own screen recording records. */
export type RecordMicrophone = {
  /** Its PipeWire node name, or `None` for the default microphone. */
  node?: string | null | undefined;
  /**
   * Whether it is recorded as a track of its own, rather than mixed into
   * the recording's sound.
   */
  own_track: boolean;
};

/** A rectangle of a [`FrozenDesk`]'s frame, in its pixels. */
export type ShotRect = {
  height: number;
  width: number;
  x: number;
  y: number;
};

/** IPP's `sides`. */
export type Sides =
  | "one_sided"
  | "two_sided_long_edge"
  | "two_sided_short_edge";

/** Who draws a window. */
export type WindowKind = "native" | "browser";

// The wire side of portal dialogs: the compositor's `portal_requests` pushes,
// parsed, and the answers, serialized. Not exported from the SDK; a shell
// reaches these through `domicile.portals`. See docs/PORTALS.md.

import { z } from "zod";
import type { DomicileHost } from "../domicile-host";
import type {
  AccessBody,
  AgentBody,
  AgentReach,
  AgentWindow,
  AppChooserBody,
  BoundShortcut,
  CapturingBase,
  FileChooserBody,
  LauncherBody,
  PortalRequestBase,
  PortalWallpaper,
  PrintBody,
  Printer,
  PrintOptions,
  ScreenCastBody,
  ShortcutsBody,
  ShotRect,
} from "../portal";
import {
  Captured,
  Capturing,
  CastSource,
  CastSourceKind,
  ColorMode,
  FileChooserMode,
  Inhibited,
  LauncherType,
  Orientation,
  PortalAnswer,
  PortalAnswerKind,
  PortalRequest,
  PrintQuality,
  Sides,
  WallpaperTarget,
} from "../portal";
import type {
  accessDialogSchema,
  agentDialogSchema,
  agentWindowSchema,
  appChooserDialogSchema,
  capturedSchema,
  castSourceSchema,
  colorModeSchema,
  fileChooserDialogSchema,
  frozenDeskSchema,
  launcherDialogSchema,
  orientationSchema,
  printDialogSchema,
  printerSchema,
  printOptionsSchema,
  printQualitySchema,
  screenCastDialogSchema,
  shortcutsDialogSchema,
  sidesSchema,
  wallpaperTargetSchema,
} from "./portal-wire-schemas";
import {
  agentReachSchema,
  capturingSchema,
  portalRequestSchema,
  portalRequestsLineSchema,
} from "./portal-wire-schemas";
import type {
  CastPick,
  PortalAnswer as WireAnswer,
  PrintOptions as WirePrintOptions,
  AgentReach as WireReach,
} from "./portal-wire-types";

/** What the portal functions need of the desktop `Shell` is handed. */
export type PortalHost = Pick<DomicileHost, "answerPortalRequest"> & {
  addEventListener: (
    type: "portalrequests",
    listener: (event: MessageEvent<string>) => void,
  ) => void;
  removeEventListener: (
    type: "portalrequests",
    listener: (event: MessageEvent<string>) => void,
  ) => void;
};

/**
 * Call `listener` with every unanswered request, oldest first, on each change.
 * Returns a function that stops listening. Throws on a request of a known kind
 * whose body does not parse: the compositor and this SDK disagree.
 */
export const watchPortalRequests = (
  host: PortalHost,
  listener: (requests: readonly PortalRequest[]) => void,
): (() => void) =>
  watch(host, (message) => {
    listener(message.items.map((item) => parseRequest(item)));
  });

/**
 * Call `listener` with every chord applications hold through the
 * GlobalShortcuts portal, on each push. Returns a function that stops
 * listening.
 */
export const watchBoundShortcuts = (
  host: PortalHost,
  listener: (shortcuts: readonly BoundShortcut[]) => void,
): (() => void) =>
  watch(host, (message) => {
    listener(
      (message.shortcuts ?? []).map((bound) => ({
        appId: bound.app_id,
        chord: bound.chord,
        id: bound.id,
      })),
    );
  });

/**
 * Call `listener` with every session that controls or captures input, on each
 * change. Returns a function that stops listening.
 */
export const watchCapturing = (
  host: PortalHost,
  listener: (sessions: readonly Capturing[]) => void,
): (() => void) => {
  const heard = (event: MessageEvent<string>) => {
    listener(
      requestsSchema
        .parse(JSON.parse(event.data))
        .capturing.map((item) => parseCapturing(item)),
    );
  };
  host.addEventListener("portalrequests", heard);
  return () => {
    host.removeEventListener("portalrequests", heard);
  };
};

/**
 * Call `listener` with the pictures applications set through the Wallpaper
 * portal, on each push. Returns a function that stops listening.
 */
export const watchPortalWallpaper = (
  host: PortalHost,
  listener: (wallpaper: PortalWallpaper) => void,
): (() => void) => {
  const heard = (event: MessageEvent<string>) => {
    const { wallpaper } = requestsSchema.parse(JSON.parse(event.data));
    listener({
      background: wallpaper?.background,
      lockscreen: wallpaper?.lockscreen,
    });
  };
  host.addEventListener("portalrequests", heard);
  return () => {
    host.removeEventListener("portalrequests", heard);
  };
};

/**
 * Call `listener` with whether the desk was started with
 * `domicile --agents-full-control`, which lets every agent reach the whole
 * desk without asking, on each push. Returns a function that stops
 * listening.
 */
export const watchAgentsFullControl = (
  host: PortalHost,
  listener: (fullControl: boolean) => void,
): (() => void) => {
  const heard = (event: MessageEvent<string>) => {
    const { agents_full_control } = requestsSchema.parse(
      JSON.parse(event.data),
    );
    listener(agents_full_control === true);
  };
  host.addEventListener("portalrequests", heard);
  return () => {
    host.removeEventListener("portalrequests", heard);
  };
};

/** Answer request `id`. The first answer to reach the compositor wins. */
export const answerPortalRequest = (
  host: PortalHost,
  id: number,
  answer: PortalAnswer,
): void => {
  host.answerPortalRequest(id, JSON.stringify(wireAnswer(answer)));
};

/** End capturing session `id`. */
export const stopCapturing = (host: PortalHost, id: number): void => {
  answerPortalRequest(host, id, PortalAnswer.Stop());
};

/** Ask the user again what agent session `id` reaches. */
export const changeAgent = (host: PortalHost, id: number): void => {
  answerPortalRequest(host, id, PortalAnswer.Change());
};

/** Pause recording `id`. Its file leaves the pause out. */
export const pauseRecording = (host: PortalHost, id: number): void => {
  answerPortalRequest(host, id, PortalAnswer.Pause());
};

/** Resume paused recording `id`. */
export const resumeRecording = (host: PortalHost, id: number): void => {
  answerPortalRequest(host, id, PortalAnswer.Resume());
};

/** Stop recording `id` and delete its file. */
export const discardRecording = (host: PortalHost, id: number): void => {
  answerPortalRequest(host, id, PortalAnswer.Discard());
};

/** What a generated schema reads a line's part into. */
type Wire<T extends z.ZodType> = z.infer<T>;

/**
 * A `portal_requests` push, as far as this file reads it: each request and
 * capturing session is parsed on its own, so one of a kind this shell does
 * not know is dropped rather than failing the push.
 */
const requestsSchema = portalRequestsLineSchema.extend({
  capturing: z.array(z.unknown()).default([]),
  items: z.array(z.unknown()),
});

/** Each `portal_requests` push, parsed. */
const watch = (
  host: PortalHost,
  listener: (message: Wire<typeof requestsSchema>) => void,
): (() => void) => {
  const heard = (event: MessageEvent<string>) => {
    listener(requestsSchema.parse(JSON.parse(event.data)));
  };
  host.addEventListener("portalrequests", heard);
  return () => {
    host.removeEventListener("portalrequests", heard);
  };
};

/**
 * What every request and session says before its kind, which a kind this SDK
 * does not know still says.
 */
const envelopeSchema = z.object({
  app_id: z.string(),
  id: z.number(),
  kind: z.string(),
  parent_app_id: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
});

/** The `kind` each member of a generated union of kinds carries. */
const kindsOf = (schema: z.ZodUnion): ReadonlySet<string> =>
  new Set(
    schema.options.flatMap((option) =>
      option instanceof z.ZodObject && option.shape.kind instanceof z.ZodLiteral
        ? [...option.shape.kind.values].filter(
            (value) => typeof value === "string",
          )
        : [],
    ),
  );

const REQUEST_KINDS = kindsOf(portalRequestSchema);
const CAPTURING_KINDS = kindsOf(capturingSchema);

const parseRequest = (item: unknown): PortalRequest => {
  const envelope = envelopeSchema.parse(item);
  const base = {
    appId: envelope.app_id,
    id: envelope.id,
    parentAppId: envelope.parent_app_id,
  };
  return REQUEST_KINDS.has(envelope.kind)
    ? requestOf(base, portalRequestSchema.parse(item))
    : PortalRequest.Unknown(base, envelope.kind);
};

const requestOf = (
  base: PortalRequestBase,
  request: Wire<typeof portalRequestSchema>,
): PortalRequest => {
  switch (request.kind) {
    case "access":
      return PortalRequest.Access(base, accessBody(request.body));
    case "app_chooser":
      return PortalRequest.AppChooser(base, appChooserBody(request.body));
    case "file_chooser":
      return PortalRequest.FileChooser(base, fileChooserBody(request.body));
    case "inhibit":
      return PortalRequest.Inhibit(base, {
        reason: request.body.reason,
        what: request.body.what.map((inhibited) => INHIBITED[inhibited]),
      });
    case "remote_desktop":
      return PortalRequest.RemoteDesktop(base, request.body);
    case "input_capture":
      return PortalRequest.InputCapture(base, request.body);
    case "account":
      return PortalRequest.Account(base, request.body);
    case "global_shortcuts":
      return PortalRequest.GlobalShortcuts(base, shortcutsBody(request.body));
    case "wallpaper":
      return PortalRequest.Wallpaper(base, {
        path: request.body.path,
        setOn: wallpaperTarget(request.body.set_on),
      });
    case "dynamic_launcher":
      return PortalRequest.DynamicLauncher(base, launcherBody(request.body));
    case "usb":
      return PortalRequest.Usb(base, { devices: request.body.devices });
    case "screen_cast":
      return PortalRequest.ScreenCast(base, screenCastBody(request.body));
    case "print":
      return PortalRequest.Print(base, printBody(request.body));
    case "screenshot":
      return PortalRequest.Screenshot(base, frozenDesk(request.body));
    case "pick_color":
      return PortalRequest.PickColor(base, frozenDesk(request.body));
    case "agent":
      return PortalRequest.Agent(base, agentBody(request.body));
  }
};

const parseCapturing = (item: unknown): Capturing => {
  const envelope = envelopeSchema.parse(item);
  const base = { appId: envelope.app_id, id: envelope.id };
  return CAPTURING_KINDS.has(envelope.kind)
    ? capturingOf(base, capturingSchema.parse(item))
    : Capturing.Unknown(base, envelope.kind);
};

const capturingOf = (
  base: CapturingBase,
  session: Wire<typeof capturingSchema>,
): Capturing => {
  switch (session.kind) {
    case "remote_desktop":
      return Capturing.RemoteDesktop(base, session.body);
    case "input_capture":
      return Capturing.InputCapture(base, session.body);
    case "screen_cast":
      return Capturing.ScreenCast(base, {
        sources: session.body.sources.map((source) => captured(source)),
      });
    case "recording":
      return Capturing.Recording(base, {
        file: session.body.file,
        recordedMs: session.body.recorded_ms,
        runningSinceMs: session.body.running_since_ms,
        sources: session.body.sources.map((source) => captured(source)),
      });
    case "agent":
      return Capturing.Agent(base, {
        actions: session.body.actions.map(({ at_ms, said }) => ({
          atMs: at_ms,
          said,
        })),
        agent: session.body.agent,
        reach: agentReachOf(session.body.reach),
      });
  }
};

const accessBody = (body: Wire<typeof accessDialogSchema>): AccessBody => ({
  body: body.body,
  denyLabel: body.deny_label,
  destructive: body.destructive,
  grantLabel: body.grant_label,
  subtitle: body.subtitle,
  title: body.title,
});

const appChooserBody = (
  body: Wire<typeof appChooserDialogSchema>,
): AppChooserBody => ({
  choices: body.choices,
  contentType: body.content_type,
  filename: body.filename,
  lastChoice: body.last_choice,
  uri: body.uri,
});

const fileChooserBody = (
  body: Wire<typeof fileChooserDialogSchema>,
): FileChooserBody => ({
  acceptLabel:
    body.accept_label === undefined
      ? undefined
      : withoutAccessKeys(body.accept_label),
  choices: body.choices.map((choice) => ({
    ...choice,
    label: withoutAccessKeys(choice.label),
    options: choice.options.map((option) => ({
      ...option,
      label: withoutAccessKeys(option.label),
    })),
  })),
  currentFilter: body.current_filter,
  currentFolder: body.current_folder,
  currentName: body.current_name,
  directory: body.directory,
  files: body.files,
  filters: body.filters,
  home: body.home,
  mode: chooserMode(body.mode),
  multiple: body.multiple,
  title: body.title,
});

const chooserMode = (
  mode: Wire<typeof fileChooserDialogSchema>["mode"],
): FileChooserMode => {
  switch (mode) {
    case "open":
      return FileChooserMode.Open;
    case "save":
      return FileChooserMode.Save;
    case "save_files":
      return FileChooserMode.SaveFiles;
  }
};

const INHIBITED = {
  logout: Inhibited.Logout,
  suspend: Inhibited.Suspend,
  user_switch: Inhibited.UserSwitch,
} as const;

const castSource = (source: Wire<typeof castSourceSchema>): CastSource => {
  switch (source.type) {
    case "window":
      return CastSource.Window({
        appId: source.app_id,
        id: source.id,
        title: source.title,
      });
    case "monitor":
      return CastSource.Monitor({
        description: source.description,
        name: source.name,
        size: source.size,
      });
  }
};

const captured = (source: Wire<typeof capturedSchema>): Captured => {
  switch (source.type) {
    case "window":
      return Captured.Window({
        appId: source.app_id,
        id: source.id,
        title: source.title,
      });
    case "browser_window":
      return Captured.BrowserWindow({ id: source.id, title: source.title });
    case "monitor":
      return Captured.Monitor({
        description: source.description,
        name: source.name,
      });
    case "desk":
      return Captured.Desk();
    case "region":
      return Captured.Region({
        monitor: source.monitor,
        position: source.position,
        size: source.size,
      });
  }
};

const agentWindow = (window: Wire<typeof agentWindowSchema>): AgentWindow => ({
  app: window.app,
  browser: window.kind === "browser",
  id: window.id,
  title: window.title,
});

const agentReachOf = (reach: Wire<typeof agentReachSchema>): AgentReach =>
  reach.type === "desk"
    ? { kind: "desk" }
    : {
        kind: "windows",
        windows: reach.windows.map((window) => agentWindow(window)),
      };

/** An agent's reach, as the compositor sends it. */
export const readAgentReach = (reach: unknown): AgentReach =>
  agentReachOf(agentReachSchema.parse(reach));

const agentBody = (body: Wire<typeof agentDialogSchema>): AgentBody => ({
  agent: body.agent,
  current: body.current === undefined ? undefined : agentReachOf(body.current),
  // Left out of the line when false.
  remembered: body.remembered ?? false,
  windows: body.windows.map((window) => agentWindow(window)),
});

const shortcutsBody = (
  body: Wire<typeof shortcutsDialogSchema>,
): ShortcutsBody => ({
  shortcuts: body.shortcuts.map((shortcut) => ({
    description: shortcut.description,
    id: shortcut.id,
    trigger: shortcut.trigger,
  })),
  taken: body.taken.map((taken) => ({
    appId: taken.app_id,
    chord: taken.chord,
  })),
});

const wallpaperTarget = (
  target: Wire<typeof wallpaperTargetSchema>,
): WallpaperTarget => {
  switch (target) {
    case "background":
      return WallpaperTarget.Background;
    case "lockscreen":
      return WallpaperTarget.Lockscreen;
    case "both":
      return WallpaperTarget.Both;
  }
};

const launcherBody = (
  body: Wire<typeof launcherDialogSchema>,
): LauncherBody => ({
  editableName: body.editable_name,
  icon: body.icon,
  launcherType:
    body.launcher_type === "webapp"
      ? LauncherType.Webapp
      : LauncherType.Application,
  name: body.name,
  target: body.target,
});

const frozenDesk = (desk: Wire<typeof frozenDeskSchema>) => ({
  ...desk,
  windows: desk.windows.map(({ app_id, id, title }) => ({
    appId: app_id,
    id,
    title,
  })),
});

const screenCastBody = (
  body: Wire<typeof screenCastDialogSchema>,
): ScreenCastBody => ({
  browserWindows: body.browser_windows,
  desk: body.desk === undefined ? undefined : frozenDesk(body.desk),
  multiple: body.multiple,
  region: body.region,
  sources: body.sources.map((source) => castSource(source)),
});

/** Each wire name and the value it stands for. */
type Pairs<W extends string, V> = readonly (readonly [W, V])[];

const SIDES: Pairs<Wire<typeof sidesSchema>, Sides> = [
  ["one_sided", Sides.OneSided],
  ["two_sided_long_edge", Sides.TwoSidedLongEdge],
  ["two_sided_short_edge", Sides.TwoSidedShortEdge],
];

const COLOR_MODES: Pairs<Wire<typeof colorModeSchema>, ColorMode> = [
  ["color", ColorMode.Color],
  ["monochrome", ColorMode.Monochrome],
];

const ORIENTATIONS: Pairs<Wire<typeof orientationSchema>, Orientation> = [
  ["portrait", Orientation.Portrait],
  ["landscape", Orientation.Landscape],
  ["reverse_landscape", Orientation.ReverseLandscape],
  ["reverse_portrait", Orientation.ReversePortrait],
];

const QUALITIES: Pairs<Wire<typeof printQualitySchema>, PrintQuality> = [
  ["draft", PrintQuality.Draft],
  ["normal", PrintQuality.Normal],
  ["high", PrintQuality.High],
];

const printOptions = (
  options: Wire<typeof printOptionsSchema>,
): PrintOptions => ({
  colorMode: optionalOf(COLOR_MODES, options.color_mode),
  copies: options.copies,
  media: options.media,
  orientation: optionalOf(ORIENTATIONS, options.orientation),
  pages: options.pages,
  quality: optionalOf(QUALITIES, options.quality),
  sides: optionalOf(SIDES, options.sides),
});

const printer = (printer: Wire<typeof printerSchema>): Printer => ({
  colorModes: printer.color_modes.map((mode) => valueFor(COLOR_MODES, mode)),
  copiesMax: printer.copies_max,
  description: printer.description,
  initial: printOptions(printer.initial),
  media: printer.media,
  name: printer.name,
  orientations: printer.orientations.map((name) =>
    valueFor(ORIENTATIONS, name),
  ),
  pageRanges: printer.page_ranges,
  qualities: printer.qualities.map((name) => valueFor(QUALITIES, name)),
  sides: printer.sides.map((name) => valueFor(SIDES, name)),
});

/**
 * A GTK label as shown: `_` marks the next letter as the access key, and
 * `__` is a literal `_`.
 */
const withoutAccessKeys = (label: string): string =>
  label.replaceAll(/_(.)/gsu, "$1");

const printBody = (body: Wire<typeof printDialogSchema>): PrintBody => ({
  acceptLabel: body.accept_label,
  home: body.home,
  pdf: printer(body.pdf),
  printer: body.printer,
  printers: body.printers.map((listed) => printer(listed)),
  title: body.title,
});

/** `answer` as the compositor reads it. A cleared trigger is absent. */
const wireAnswer = (answer: PortalAnswer): WireAnswer => {
  switch (answer.kind) {
    case PortalAnswerKind.Access:
      return { kind: "access" };
    case PortalAnswerKind.AppChooser:
      return { choice: answer.choice, kind: "app_chooser" };
    case PortalAnswerKind.RemoteDesktop:
      return {
        clipboard: answer.clipboard,
        devices: answer.devices,
        kind: "remote_desktop",
      };
    case PortalAnswerKind.InputCapture:
      return { kind: "input_capture" };
    case PortalAnswerKind.ScreenCast:
      return {
        kind: "screen_cast",
        ...(answer.microphone === undefined
          ? {}
          : {
              microphone: {
                ...(answer.microphone.node === undefined
                  ? {}
                  : { node: answer.microphone.node }),
                own_track: answer.microphone.ownTrack,
              },
            }),
        ...(answer.seconds === undefined ? {} : { seconds: answer.seconds }),
        ...(answer.silent ? { silent: true } : {}),
        sources: answer.sources.map((source) => wireSource(source)),
      };
    case PortalAnswerKind.Stop:
      return { kind: "stop" };
    case PortalAnswerKind.Pause:
      return { kind: "pause" };
    case PortalAnswerKind.Resume:
      return { kind: "resume" };
    case PortalAnswerKind.Discard:
      return { kind: "discard" };
    case PortalAnswerKind.Canceled:
      return { kind: "canceled" };
    case PortalAnswerKind.DynamicLauncher:
      return { kind: "dynamic_launcher", name: answer.name };
    case PortalAnswerKind.FileChooser:
      return {
        choices: Object.fromEntries(answer.chosen.choices),
        current_filter: answer.chosen.currentFilter,
        kind: "file_chooser",
        paths: [...answer.chosen.paths],
      };
    case PortalAnswerKind.GlobalShortcuts:
      return {
        kind: "global_shortcuts",
        triggers: answer.triggers.map(({ id, trigger }) =>
          trigger === undefined ? { id } : { id, trigger },
        ),
      };
    case PortalAnswerKind.Print:
      return {
        kind: "print",
        options: wireOptions(answer.options),
        printer: answer.printer,
      };
    case PortalAnswerKind.SaveToPdf:
      return {
        kind: "save_to_pdf",
        options: wireOptions(answer.options),
        path: answer.path,
      };
    case PortalAnswerKind.Screenshot:
      return { area: answer.area, copy: answer.copy, kind: "screenshot" };
    case PortalAnswerKind.ScreenshotWindow:
      return {
        ...wireArea(answer.area),
        copy: answer.copy,
        id: answer.id,
        kind: "screenshot_window",
      };
    case PortalAnswerKind.ScreenshotBrowserWindow:
      return {
        ...wireArea(answer.area),
        copy: answer.copy,
        id: answer.id,
        kind: "screenshot_browser_window",
      };
    case PortalAnswerKind.ScreenshotMarkedUp:
      return {
        copy: answer.copy,
        kind: "screenshot_marked_up",
        png: answer.png,
      };
    case PortalAnswerKind.PickColor:
      return { kind: "pick_color", x: answer.at.x, y: answer.at.y };
    case PortalAnswerKind.Agent:
      return {
        kind: "agent",
        reach: wireReach(answer.reach),
        ...(answer.remember ? { remember: true } : {}),
      };
    case PortalAnswerKind.Change:
      return { kind: "change" };
    case PortalAnswerKind.Refused:
      return { kind: "refused" };
  }
};

const wireReach = (reach: AgentReach): WireReach =>
  reach.kind === "desk"
    ? { type: "desk" }
    : {
        type: "windows",
        windows: reach.windows.map((window) => ({
          ...(window.app === undefined ? {} : { app: window.app }),
          id: window.id,
          kind: window.browser ? "browser" : "native",
          title: window.title,
        })),
      };

const wireOptions = (options: PrintOptions): WirePrintOptions => ({
  color_mode: wireOf(COLOR_MODES, options.colorMode),
  copies: options.copies,
  media: options.media,
  orientation: wireOf(ORIENTATIONS, options.orientation),
  pages: [...options.pages],
  quality: wireOf(QUALITIES, options.quality),
  sides: wireOf(SIDES, options.sides),
});

const wireSource = (source: CastSource): CastPick => {
  switch (source.kind) {
    case CastSourceKind.Window:
      return { ...wireArea(source.area), id: source.id, type: "window" };
    case CastSourceKind.BrowserWindow:
      return {
        ...wireArea(source.area),
        id: source.id,
        title: source.title,
        type: "browser_window",
      };
    case CastSourceKind.Monitor:
      return { name: source.name, type: "monitor" };
    case CastSourceKind.Region:
      return {
        position: [...source.position],
        size: [...source.size],
        type: "region",
      };
  }
};

/** Part of a window, when only part is picked. */
const wireArea = (area: ShotRect | undefined): { area?: ShotRect } =>
  area === undefined ? {} : { area };

/** The value `pairs` gives `wire`. Every wire name the schema takes is listed. */
const valueFor = <W extends string, V>(pairs: Pairs<W, V>, wire: W): V => {
  const found = pairs.find(([listed]) => listed === wire);
  if (found === undefined) {
    throw new Error(`no value for ${wire}`);
  } else {
    return found[1];
  }
};

/** The value `pairs` gives `wire`, if `wire` is present. */
const optionalOf = <W extends string, V>(
  pairs: Pairs<W, V>,
  wire: W | undefined,
): V | undefined => (wire === undefined ? undefined : valueFor(pairs, wire));

/** The wire name `pairs` gives `value`, if `value` is present. */
const wireOf = <W extends string, V>(
  pairs: Pairs<W, V>,
  value: V | undefined,
): W | undefined => pairs.find(([, listed]) => listed === value)?.[0];

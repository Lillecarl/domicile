// Window states a shell sets and the requests clients make for them, as
// `domicile.windows.setStates` and `domicile.windows.requests` carry them. See
// docs/WRITING-A-SHELL.md.

/**
 * An `xdg_toplevel` state the shell sets on a window. Tiled states tell a
 * client its edges touch something, so it draws no shadow, rounded corners or
 * resize border there. A client too old for tiled states is sent `Maximized`
 * instead.
 */
export enum WindowState {
  TiledLeft,
  TiledRight,
  TiledTop,
  TiledBottom,
  Maximized,
  Fullscreen,
  /** The shell is resizing the window, so the client may skip reflowing. */
  Resizing,
}

export enum WindowRequestKind {
  Maximize,
  Unmaximize,
  Fullscreen,
  Unfullscreen,
  Minimize,
  /** The client's title bar was pressed; the drag is the shell's to run. */
  Move,
  /** The client's resize border was pressed; the drag is the shell's to run. */
  Resize,
}

/** The edges a client's resize drag pulls. */
export enum ResizeEdge {
  Top,
  Bottom,
  Left,
  Right,
  TopLeft,
  TopRight,
  BottomLeft,
  BottomRight,
}

/**
 * What a client asked of window `appId`. The compositor grants nothing; the
 * shell does with `domicile.windows.setStates`.
 */
export const WindowRequest = {
  /** `display` names the display the client wants, if it named one. */
  Fullscreen: (appId: string, display: string | undefined) => ({
    appId,
    display,
    kind: WindowRequestKind.Fullscreen as const,
  }),
  Maximize: (appId: string) => ({
    appId,
    kind: WindowRequestKind.Maximize as const,
  }),
  /** xdg-shell has no minimized state; what minimized means is the shell's. */
  Minimize: (appId: string) => ({
    appId,
    kind: WindowRequestKind.Minimize as const,
  }),
  /**
   * The button is still down and the client no longer sees the pointer, so
   * the shell drags the window until it comes up, or the press is lost.
   */
  Move: (appId: string) => ({
    appId,
    kind: WindowRequestKind.Move as const,
  }),
  /** As `Move`, resizing from `edges`. */
  Resize: (appId: string, edges: ResizeEdge) => ({
    appId,
    edges,
    kind: WindowRequestKind.Resize as const,
  }),
  Unfullscreen: (appId: string) => ({
    appId,
    kind: WindowRequestKind.Unfullscreen as const,
  }),
  Unmaximize: (appId: string) => ({
    appId,
    kind: WindowRequestKind.Unmaximize as const,
  }),
};

export type WindowRequest = ReturnType<
  (typeof WindowRequest)[keyof typeof WindowRequest]
>;

/** A state as the compositor names it. */
export const wireWindowState = (state: WindowState): string => {
  switch (state) {
    case WindowState.TiledLeft:
      return "tiled_left";
    case WindowState.TiledRight:
      return "tiled_right";
    case WindowState.TiledTop:
      return "tiled_top";
    case WindowState.TiledBottom:
      return "tiled_bottom";
    case WindowState.Maximized:
      return "maximized";
    case WindowState.Fullscreen:
      return "fullscreen";
    case WindowState.Resizing:
      return "resizing";
  }
};

/** A client rang the bell, from window `appId`, or from none. */
export type Bell = { readonly appId: string | undefined };

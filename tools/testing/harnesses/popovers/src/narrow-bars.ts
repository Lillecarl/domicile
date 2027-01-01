// The widths the harness draws a browser window's address bar at.

/** A browser window too small for its address bar's every control. */
export type NarrowBar = {
  /** Whether its page asks for the camera, beside the permissions button. */
  asking: boolean;
  /** Names it in the harness's command line. */
  id: string;
  /** The window's width, in pixels. */
  width: number;
};

export const NARROW_BARS: readonly NarrowBar[] = [
  { asking: false, id: "address-bar-230", width: 230 },
  { asking: false, id: "address-bar-180", width: 180 },
  { asking: true, id: "address-bar-230-asking", width: 230 },
];

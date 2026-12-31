// What Electron's `app` says and takes of accessibility support, which its
// typings mark as macOS's and Windows' and its Linux build has too. The
// engine gives a page's accessibility tree to whatever asks the desktop for
// it, so what an app turns on is kept for it to read back, and no more.

/** Every feature, in the order Electron lists them. */
const FEATURES = [
  "nativeAPIs",
  "webContents",
  "inlineTextBoxes",
  "extendedProperties",
  "html",
  "labelImages",
  "pdfPrinting",
  "screenReader",
] as const;

type Feature = (typeof FEATURES)[number];

/** What turning support on turns on, and what counts as on. */
const COMPLETE: readonly Feature[] = [
  "nativeAPIs",
  "webContents",
  "inlineTextBoxes",
  "extendedProperties",
];

const isFeature = (name: string): name is Feature =>
  (FEATURES as readonly string[]).includes(name);

/**
 * An app's accessibility support, off to begin with. `isReady` says whether
 * the app may set it yet, and `changed` hears of each time it does.
 */
export const createAccessibilitySupport = (
  isReady: () => boolean,
  changed: (enabled: boolean) => void,
) => {
  let on: ReadonlySet<Feature> = new Set();
  const isEnabled = () => COMPLETE.every((feature) => on.has(feature));
  const set = (method: string, features: () => ReadonlySet<Feature>) => {
    if (isReady()) {
      on = features();
      changed(isEnabled());
    } else {
      throw new Error(`app.${method}() can only be called after app is ready`);
    }
  };
  return {
    features: (): string[] => FEATURES.filter((feature) => on.has(feature)),
    isEnabled,
    /** Leaves features the app chose itself as they are, as Electron does. */
    setEnabled: (enabled: boolean) => {
      set("setAccessibilitySupportEnabled", () => {
        if (enabled) {
          return on.size === 0 ? new Set(COMPLETE) : on;
        } else {
          return new Set();
        }
      });
    },
    setFeatures: (names: readonly string[]) => {
      set(
        "setAccessibilitySupportFeatures",
        () =>
          new Set(
            names.map((name) => {
              if (isFeature(name)) {
                return name;
              } else {
                throw new Error(`Unknown accessibility feature: ${name}`);
              }
            }),
          ),
      );
    },
  };
};

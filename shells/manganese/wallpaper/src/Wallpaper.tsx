import type { Files } from "@domicile-desktop/sdk/desktop/files";
import {
  useDisplays,
  useScreenRegion,
} from "@domicile-desktop/sdk-component-library/DisplayProvider";
import type { Theme } from "@domicile-desktop/sdk-component-library/theme-core";
import { THEMES } from "@domicile-desktop/sdk-component-library/theme-core";
import { usePictureUrl } from "@domicile-desktop/sdk-component-library/usePictureUrl";
import { useEffect, useEffectEvent, useState } from "react";

import { css } from "../styled-system/css";
import { token } from "../styled-system/tokens";
import { DWELL_MS } from "./dwell";
import { Layer, layerStyles } from "./layer";
import type { Order } from "./order";
import { shuffledOrder } from "./order";
import { Photo } from "./Photo";
import { DEFAULT_WALLPAPERS, photoSizes, WALLPAPER_FALLBACKS } from "./photos";
import type { Rotation as ThemeRotation } from "./rotation";
import { photoAt, startRotation, withPhotos } from "./rotation";
import type { Wallpapers } from "./wallpapers";
import { isWebAddress } from "./wallpapers";

type FileCalls = Pick<Files, "read">;

/**
 * How long the first photographs have to load before the photograph from the
 * repository shows. Shown at once, it would flash on every start.
 */
const FALLBACK_DELAY_MS = 3000;

/**
 * Crossfade duration in ms. Read from the same token as the CSS transition so
 * the two stay in sync.
 */
const CROSSFADE_MS = Number.parseFloat(token("durations.crossfade")) * 1000;

type Props = {
  /** Reads the photographs given by path. */
  files: FileCalls;
  /**
   * Holds the rotation, as while the theme wipe plays: a crossfade under it
   * would show through the new theme's frame. A photograph due meanwhile
   * fades in once released.
   */
  held?: boolean;
  /**
   * Keeps the photograph on screen: the rotation never advances, so
   * nothing redraws the wallpaper while the desktop is idle.
   */
  still?: boolean;
  /**
   * Nobody is at the desk: the minute timer stops, so an unwatched desktop
   * draws no crossfade. The next photograph stays loaded, and the minute
   * starts afresh on return.
   */
  away?: boolean;
  /**
   * The order each pass through a rotation shows its photographs in.
   * Defaults to a fresh shuffle each pass.
   */
  order?: Order;
  /**
   * A picture an application set through the Wallpaper portal, as a URL. Shown
   * on every screen in place of the rotation.
   */
  picture?: string | undefined;
  /** Each theme's photographs. Defaults to the built-in ones. */
  photos?: Wallpapers;
  /** The theme shown, whose rotation advances. */
  theme: Theme;
};

/** No theme, before any photograph has loaded or is late. */
const NEITHER: Readonly<Record<Theme, boolean>> = { dark: false, light: false };

/** Each theme's rotation. */
type Rotations = Readonly<Record<Theme, ThemeRotation>>;

/** Each rotation's first step. */
const STARTS: Readonly<Record<Theme, number>> = { dark: 0, light: 0 };

/**
 * The desktop wallpaper: a photograph rotation that changes every minute, or
 * the picture an application set. See
 * `shells/manganese/wallpaper/docs/WALLPAPER.md`.
 *
 * - Each screen gets its own copy, cropped to that monitor, so nothing is
 *   drawn in the gaps between monitors. The copies are not `<Screen>`s, which
 *   would add a second region per display and break lookups by
 *   `data-screen`.
 * - Every copy shows the same step, so the screens change together.
 * - Both themes' rotations stay mounted and CSS shows one, so a theme switch
 *   shows a loaded photograph and needs only the `data-theme` attribute. The
 *   shown rotation mounts only the photographs on screen and the next one.
 *   The other holds its photograph and loads no next one until it is shown.
 * - It takes no pointer events.
 */
export const Wallpaper = ({
  away = false,
  files,
  held = false,
  still = false,
  order: givenOrder,
  photos = DEFAULT_WALLPAPERS,
  picture,
  theme,
}: Props) => {
  const displays = useDisplays();
  const [shuffled] = useState(() =>
    shuffledOrder(Math.floor(Math.random() * 2 ** 32)),
  );
  const order = givenOrder ?? shuffled;
  const [steps, setSteps] = useState(STARTS);
  const [rotations, setRotations] = useState<Rotations>(() => ({
    dark: startRotation(photos.dark),
    light: startRotation(photos.light),
  }));
  // Taken up while rendering, so no frame shows the old list.
  const upToDate = {
    dark: withPhotos(rotations.dark, photos.dark, order, steps.dark),
    light: withPhotos(rotations.light, photos.light, order, steps.light),
  };
  if (upToDate.dark !== rotations.dark || upToDate.light !== rotations.light) {
    setRotations(upToDate);
  }
  // Whether the shown rotation's fade has finished.
  const [settled, setSettled] = useState(true);
  // Whether a minute has passed since the last step.
  const [due, setDue] = useState(false);
  // Whether each theme's photograph from the repository shows: once its first
  // photographs are late, or any photograph fails.
  const [fallbacks, setFallbacks] = useState(NEITHER);
  const showFallbacks = () => {
    setFallbacks({ dark: true, light: true });
  };
  // Whether each theme has loaded a photograph, so none of its is late.
  const [loaded, setLoaded] = useState(NEITHER);
  const photoLoaded = (of: Theme) => {
    setLoaded((previous) => ({ ...previous, [of]: true }));
  };
  // An effect event, so a photograph loading does not restart the delay.
  const showLateFallbacks = useEffectEvent(() => {
    setFallbacks((previous) => ({
      dark: previous.dark || !loaded.dark,
      light: previous.light || !loaded.light,
    }));
  });
  // An effect event, so a theme switch does not advance the hidden rotation.
  const advance = useEffectEvent(() => {
    setSteps((previous) => ({ ...previous, [theme]: previous[theme] + 1 }));
    setSettled(false);
    setDue(false);
  });

  const resting = still || away;
  useEffect(() => {
    if (resting) {
      return;
    }
    const timer = setInterval(() => {
      setDue(true);
    }, DWELL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [resting]);

  useEffect(() => {
    const timer = setTimeout(() => {
      showLateFallbacks();
    }, FALLBACK_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (due && !held) {
      advance();
    }
  }, [due, held]);

  useEffect(() => {
    if (settled) {
      return;
    }
    const timer = setTimeout(() => {
      setSettled(true);
    }, CROSSFADE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [settled]);

  return (
    <div className={sheetStyles}>
      {displays === undefined ? (
        // The whole page until the host describes the screens, so the
        // desktop is not blank while it starts.
        <ScreenWallpaper
          fallbacks={fallbacks}
          files={files}
          onPhotoError={showFallbacks}
          onPhotoShown={photoLoaded}
          order={order}
          picture={picture}
          rotations={upToDate}
          screen={undefined}
          settled={settled}
          shown={theme}
          sizes={photoSizes(undefined)}
          steps={steps}
          still={still}
        />
      ) : (
        displays.map(({ name, size }) => (
          <ScreenWallpaper
            fallbacks={fallbacks}
            files={files}
            key={name}
            onPhotoError={showFallbacks}
            onPhotoShown={photoLoaded}
            order={order}
            picture={picture}
            rotations={upToDate}
            screen={name}
            settled={settled}
            shown={theme}
            sizes={photoSizes(size)}
            steps={steps}
            still={still}
          />
        ))
      )}
    </div>
  );
};

type RotationProps = {
  /** Whether each theme's photograph from the repository shows. */
  fallbacks: Readonly<Record<Theme, boolean>>;
  /** Reads the photographs given by path. */
  files: FileCalls;
  /** Called when a photograph fails to load. */
  onPhotoError: () => void;
  /** Called when a photograph of a theme has loaded. */
  onPhotoShown: (theme: Theme) => void;
  /** The order each pass shows the photographs in. */
  order: Order;
  /** Each theme's rotation. */
  rotations: Rotations;
  /** Whether the shown rotation's fade has finished. */
  settled: boolean;
  /** How wide the photographs show, as an `<img sizes>`. */
  sizes: string;
  /** The theme shown. */
  shown: Theme;
  /** Each theme's step. */
  steps: Readonly<Record<Theme, number>>;
  /** Whether the rotation stays on its photograph. */
  still: boolean;
};

/**
 * The rotation on display `screen`, or the whole page; or `picture` in its
 * place.
 */
const ScreenWallpaper = ({
  picture,
  screen,
  ...rotation
}: RotationProps & {
  picture: string | undefined;
  screen: string | undefined;
}) => (
  <div className={screenStyles} style={useScreenRegion(screen)}>
    {picture === undefined ? (
      <Rotation {...rotation} />
    ) : (
      // Empty `alt` because the wallpaper is decorative.
      <img
        alt=""
        className={layerStyles}
        data-wallpaper={Layer.Current}
        src={picture}
      />
    )}
  </div>
);

/**
 * Both themes' photographs at their steps, over each theme's photograph from
 * the repository once its `fallbacks`.
 */
const Rotation = ({
  fallbacks,
  files,
  onPhotoError,
  onPhotoShown,
  order,
  rotations,
  settled,
  shown,
  sizes,
  steps,
  still,
}: RotationProps) => (
  <>
    {THEMES.map((theme) => (
      <div
        className={rotationStyles[theme]}
        data-wallpaper-theme={theme}
        key={theme}
      >
        {/* Empty `alt` because the wallpaper is decorative. The role is an
            attribute so one stylesheet covers all states and tests can read
            it. */}
        <img
          alt=""
          className={layerStyles}
          data-wallpaper={fallbacks[theme] ? Layer.Fallback : Layer.Waiting}
          src={WALLPAPER_FALLBACKS[theme]}
        />
        {mountedSteps(
          steps[theme],
          rotations[theme].photos.length,
          settled,
          theme === shown,
          still,
        ).map((step) => (
          <ConfiguredPhoto
            files={files}
            key={step}
            layer={layerOf(step, steps[theme], settled || theme !== shown)}
            onError={onPhotoError}
            onShown={() => {
              onPhotoShown(theme);
            }}
            photo={shownOn(rotations[theme], order, step)}
            sizes={sizes}
          />
        ))}
      </div>
    ))}
  </>
);

/**
 * The photograph `photo`, a web address or a path. A path is read through
 * `files` once mounted, so only the photographs on screen and next are held.
 */
const ConfiguredPhoto = ({
  files,
  layer,
  onError,
  onShown,
  photo,
  sizes,
}: {
  files: FileCalls;
  layer: Layer;
  onError: () => void;
  onShown: () => void;
  photo: string;
  sizes: string;
}) =>
  isWebAddress(photo) ? (
    <Photo
      layer={layer}
      onError={onError}
      onShown={onShown}
      sizes={sizes}
      src={photo}
    />
  ) : (
    <PathPhoto
      files={files}
      layer={layer}
      onError={onError}
      onShown={onShown}
      path={photo}
      sizes={sizes}
    />
  );

/** The photograph at `path`, shown once read. */
const PathPhoto = ({
  files,
  layer,
  onError,
  onShown,
  path,
  sizes,
}: {
  files: FileCalls;
  layer: Layer;
  onError: () => void;
  onShown: () => void;
  path: string;
  sizes: string;
}) => {
  const url = usePictureUrl(files, path);
  return url === undefined ? undefined : (
    <Photo
      layer={layer}
      onError={onError}
      onShown={onShown}
      sizes={sizes}
      src={url}
    />
  );
};

/**
 * The steps whose photographs are mounted at `step`: on screen, fading out,
 * or next in the `shown` rotation. Keyed by step, so the next photograph
 * stays mounted as it becomes current. It mounts a whole step early so it has
 * loaded before it fades in. The rest stay unmounted, so the page does not
 * hold every 4K photograph at once. A hidden or `still` rotation mounts only
 * its photograph on screen, which does not change.
 */
const mountedSteps = (
  step: number,
  length: number,
  settled: boolean,
  shown: boolean,
  still: boolean,
): number[] => {
  if (length === 0) {
    return [];
  } else if (!shown || still) {
    return [step];
  } else if (settled || step === 0) {
    return [step, step + 1];
  } else {
    return [step - 1, step, step + 1];
  }
};

/** The role of the photograph of `photoStep` on this `step`. */
const layerOf = (photoStep: number, step: number, settled: boolean): Layer => {
  if (photoStep === step) {
    return Layer.Current;
  } else if (!settled && photoStep === step - 1) {
    return Layer.Previous;
  } else {
    return Layer.Waiting;
  }
};

/** The photograph `rotation` shows on a mounted `step`. */
const shownOn = (
  rotation: ThemeRotation,
  order: Order,
  step: number,
): string => {
  const photo = photoAt(rotation, order, step);
  if (photo === undefined) {
    throw new Error(
      `the wallpaper order has no photograph for step ${step.toString()}`,
    );
  } else {
    return photo;
  }
};

const sheetStyles = css({
  inset: 0,
  pointerEvents: "none",
  // The viewport is sized to the whole desktop, so the screens' page-space
  // regions land on their monitors.
  position: "fixed",
  // The depth of a tab a tab switch is hiding (`COVERED` in `placement.ts`).
  // It comes later in the document, so it draws over the wallpaper. Higher,
  // the wallpaper would show through a window opening or closing in front.
  zIndex: -2,
});

// The whole sheet, narrowed to a monitor by the region from
// `useScreenRegion`.
const screenStyles = css({
  inset: 0,
  position: "absolute",
});

// `contents` keeps the layers positioned and stacked against the screen.
const rotationStyles: Record<Theme, string> = {
  dark: css({ _light: { display: "none" } }),
  light: css({ _light: { display: "contents" }, display: "none" }),
};

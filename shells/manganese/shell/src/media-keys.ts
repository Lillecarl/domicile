// The volume, microphone, brightness and player keys, as the `volume`, `mic`,
// `brightness` and `player` commands name them. The levels change through the
// same watches as the bar's volume and brightness items.

import type { BrightnessKeys } from "@domicile-desktop/manganese-bar-module-brightness/useBrightnessKeys";
import type {
  AskedLevel,
  VolumeKeys,
} from "@domicile-desktop/manganese-bar-module-volume/useVolumeKeys";
import { MediaKey } from "@domicile-desktop/manganese-window-management/keyboard/media-key";
import type { PlayerKeys } from "./usePlayerKeys";

/** What each media key does. */
export type MediaKeys = {
  brightness: BrightnessKeys;
  player: PlayerKeys;
  volume: VolumeKeys;
};

/** Which level a media key changed. */
export enum LevelKind {
  Volume,
  Microphone,
  Brightness,
}

/** The level a media key asked for, to show the user. */
export type KeyLevel = AskedLevel & { kind: LevelKind };

/**
 * Run what `key` does. Returns the level it asked for, or `undefined` when
 * the key did nothing or has none.
 */
export const pressMediaKey = (
  { brightness, player, volume }: MediaKeys,
  key: MediaKey,
): KeyLevel | undefined => {
  switch (key) {
    case MediaKey.VolumeUp: {
      return ofKind(LevelKind.Volume, volume.up());
    }
    case MediaKey.VolumeDown: {
      return ofKind(LevelKind.Volume, volume.down());
    }
    case MediaKey.VolumeMute: {
      return ofKind(LevelKind.Volume, volume.mute());
    }
    case MediaKey.MicMute: {
      return ofKind(LevelKind.Microphone, volume.micMute());
    }
    case MediaKey.BrightnessUp: {
      return brightnessLevel(brightness.up());
    }
    case MediaKey.BrightnessDown: {
      return brightnessLevel(brightness.down());
    }
    case MediaKey.PlayPause: {
      player.playPause();
      return undefined;
    }
    case MediaKey.Stop: {
      player.stop();
      return undefined;
    }
    case MediaKey.NextTrack: {
      player.next();
      return undefined;
    }
    case MediaKey.PreviousTrack: {
      player.previous();
      return undefined;
    }
  }
};

const ofKind = (
  kind: LevelKind,
  asked: AskedLevel | undefined,
): KeyLevel | undefined =>
  asked === undefined ? undefined : { ...asked, kind };

const brightnessLevel = (level: number | undefined): KeyLevel | undefined =>
  level === undefined
    ? undefined
    : { kind: LevelKind.Brightness, level, muted: false };

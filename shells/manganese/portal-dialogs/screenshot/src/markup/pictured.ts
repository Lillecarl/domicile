import type { ShotRect } from "@domicile-desktop/sdk/portal";

/** A picture marked up, and the part of it kept. */
export type Pictured = {
  /** The part kept, in the picture's pixels. */
  crop: ShotRect;
  /** The picture's pixels to the desk's logical pixel. */
  density: number;
  /** A `data:` URL. */
  picture: string;
  size: { height: number; width: number };
};

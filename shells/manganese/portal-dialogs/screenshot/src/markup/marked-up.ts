import type { ShotRect } from "@domicile-desktop/sdk/portal";

import type { Mark } from "./marks";
import { paint } from "./paint";

/** Draws a marked-up shot as a base64 PNG, as {@link markedUp} does. */
export type DrawMarkedUp = (
  picture: string,
  crop: ShotRect,
  marks: readonly Mark[],
) => Promise<string>;

/**
 * `crop` of `picture`, a base64 PNG `data:` URL, with `marks` drawn on it, as
 * a base64 PNG at the picture's own pixels. The picture is decoded from its
 * bytes, never loaded by address.
 */
export const markedUp: DrawMarkedUp = async (picture, crop, marks) => {
  const image = await createImageBitmap(
    new Blob([Uint8Array.fromBase64(picture.slice(picture.indexOf(",") + 1))], {
      type: "image/png",
    }),
  );
  const canvas = new OffscreenCanvas(crop.width, crop.height);
  const context = canvas.getContext("2d");
  if (context === null) {
    throw new Error("a canvas has no 2D context to mark a screenshot up on");
  } else {
    paint(context, image, crop, marks, (data) => new Path2D(data));
    const png = await canvas.convertToBlob({ type: "image/png" });
    return new Uint8Array(await png.arrayBuffer()).toBase64();
  }
};

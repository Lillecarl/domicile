import { describe, expect, it } from "bun:test";

import { pngSize } from "./png-size";

// A 3x2 PNG's signature and header.
const HEADER = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44,
  0x52, 0, 0, 0, 3, 0, 0, 0, 2, 8, 6, 0, 0, 0,
]);

describe(pngSize, () => {
  it("reads a PNG data URL's size from its header", () => {
    expect(
      pngSize(
        `data:image/png;base64,${Buffer.from(HEADER).toString("base64")}`,
      ),
    ).toStrictEqual({ height: 2, width: 3 });
  });

  it("refuses a data URL that holds no PNG", () => {
    expect(() =>
      pngSize(`data:image/png;base64,${btoa("GIF89a and some more bytes!!")}`),
    ).toThrow("not a PNG");
  });
});

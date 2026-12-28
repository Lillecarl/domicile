import { describe, expect, it } from "bun:test";
import { FakeDesktop } from "@domicile-desktop/sdk/fake-desktop";
import { copiedText } from "./copied-text";

const holding = (
  preview: string,
  { current = true, image = false } = {},
): string | undefined => {
  const desk = new FakeDesktop();
  desk.set({
    clipboard: {
      entries: [{ current, id: 1, image, preview, thumbnail: undefined }],
    },
  });
  return copiedText(desk.domicile);
};

describe("copiedText", () => {
  it("reads the copy on the clipboard", () => {
    expect(holding("docs.example.com")).toBe("docs.example.com");
  });

  it("reads nothing from a clipboard since emptied, or holding an image", () => {
    expect(holding("docs.example.com", { current: false })).toBeUndefined();
    expect(holding("Image, 1920 × 1080", { image: true })).toBeUndefined();
  });

  // The compositor hands over the start of a long copy.
  it("reads nothing of a copy cut short", () => {
    expect(holding("y".repeat(479))).toBe("y".repeat(479));
    expect(holding("ÿ".repeat(480))).toBeUndefined();
    expect(
      holding(`https://example.com/${"y".repeat(16_364)}`),
    ).toBeUndefined();
  });
});

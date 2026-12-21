// A PNG starts with its signature, then the IHDR chunk's length and type,
// then its width and height as big-endian 32-bit numbers.
const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const WIDTH_AT = 16;
const HEIGHT_AT = 20;
// Base64 characters that hold the first 24 bytes.
const HEADER_CHARACTERS = 32;

/** The size of the PNG in a base64 `data:` URL, read from its header. */
export const pngSize = (url: string): { height: number; width: number } => {
  const payload = url.slice(
    url.indexOf(",") + 1,
    url.indexOf(",") + 1 + HEADER_CHARACTERS,
  );
  const bytes = Uint8Array.fromBase64(payload);
  if (SIGNATURE.some((byte, index) => bytes[index] !== byte)) {
    throw new Error(`not a PNG: ${url.slice(0, 40)}`);
  } else {
    const view = new DataView(bytes.buffer);
    return {
      height: view.getUint32(HEIGHT_AT),
      width: view.getUint32(WIDTH_AT),
    };
  }
};

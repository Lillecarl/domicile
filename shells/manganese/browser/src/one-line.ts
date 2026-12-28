/** `text` as a one-line field takes it: its lines and spacing run together. */
export const oneLine = (text: string): string =>
  text.replaceAll(/\s+/g, " ").trim();

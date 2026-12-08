// The data files Bun imports: never code, as the security gate, which
// doesn't read these files, counts on.

/** The extensions of the files Bun imports as data. */
export const DATA_EXTENSIONS = new Set([
  ".json",
  ".jsonc",
  ".toml",
  ".txt",
  ".yaml",
  ".yml",
]);

/** What Bun makes of a data file's `text`, by its extension. */
export const parseData = (extension: string, text: string): unknown => {
  switch (extension) {
    case ".json":
      return JSON.parse(text);
    case ".jsonc":
      return Bun.JSONC.parse(text);
    case ".toml":
      return Bun.TOML.parse(text);
    case ".txt":
      return text;
    case ".yaml":
    case ".yml":
      return Bun.YAML.parse(text);
    default:
      throw new Error(`sandbox: ${extension} is no data file's extension`);
  }
};

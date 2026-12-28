import { describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { evaluate, extractOptions } from "./evaluate";

/** This checkout, which is laid out as Domicile's install is. */
const DOMICILE = path.resolve(import.meta.dir, "..", "..", "..");

describe("evaluate", () => {
  it("is every export of a config but its `Shell` and `options`, as JSON", async () => {
    const desk = mkdtempSync(path.join(tmpdir(), "domicile-evaluate-"));
    const config = path.join(desk, "domicile.tsx");
    writeFileSync(
      config,
      `import { DEFAULT_BAR, runManganese } from "@domicile-desktop/manganese";
         import { Clock } from "@domicile-desktop/manganese-bar-module-clock";
         import { DEFAULT_KEYBINDINGS } from "@domicile-desktop/manganese-window-management/keyboard/commands";
         export const input = { keyboard: { xkb_variant: "dvp" } };
         export const extensions = { web_store: ["abc"] };
         export const options = {};
         export const Shell = runManganese({
           bar: { ...DEFAULT_BAR, center: [<Clock key="clock" />] },
           keybindings: { keybindings: DEFAULT_KEYBINDINGS },
         });`,
    );
    const out = path.join(desk, "config.json");

    await evaluate(config, out, DOMICILE);

    expect(JSON.parse(readFileSync(out, "utf8"))).toEqual({
      extensions: { web_store: ["abc"] },
      input: { keyboard: { xkb_variant: "dvp" } },
    });
  }, 60_000);

  it("refuses a `shell`, which would be ignored", async () => {
    const desk = mkdtempSync(path.join(tmpdir(), "domicile-evaluate-"));
    const config = path.join(desk, "domicile.ts");
    writeFileSync(config, `export const shell = "./shell.js";`);

    await expect(
      evaluate(config, path.join(desk, "config.json"), DOMICILE),
    ).rejects.toThrow("Export the shell itself, as `Shell`.");
  }, 60_000);
});

describe("extractOptions", () => {
  it("writes the options a shell declares as JSON", async () => {
    const desk = mkdtempSync(path.join(tmpdir(), "domicile-options-"));
    const entry = path.join(desk, "shell.ts");
    writeFileSync(
      entry,
      `import { defineOptions, option } from "@domicile-desktop/sdk/options";
         export const options = defineOptions({
           clock: { seconds: option.toggle("Show seconds", true) },
         });
         export const Shell = () => undefined;`,
    );
    const built = path.join(desk, "shell.js");
    writeFileSync(built, "const a = {}; export { a as options };");
    const out = path.join(desk, "options.json");

    await extractOptions(entry, built, out, DOMICILE);

    expect(JSON.parse(readFileSync(out, "utf8"))).toEqual({
      clock: {
        kind: "group",
        options: {
          seconds: { default: true, kind: "toggle", label: "Show seconds" },
        },
      },
    });
  }, 60_000);

  it("writes nothing for a shell that declares none", async () => {
    const desk = mkdtempSync(path.join(tmpdir(), "domicile-options-"));
    const entry = path.join(desk, "shell.ts");
    writeFileSync(entry, "export const Shell = () => undefined;");
    const built = path.join(desk, "shell.js");
    writeFileSync(built, "const a = () => {}; export { a as Shell };");
    const out = path.join(desk, "options.json");

    await extractOptions(entry, built, out, DOMICILE);

    expect(existsSync(out)).toBe(false);
  }, 60_000);

  // The others need a compiler, without which the shell doesn't build.
  it.each(["css", "pcss"])(
    "reads the options of a shell that uses a .%s file's classes",
    async (language) => {
      const desk = mkdtempSync(path.join(tmpdir(), "domicile-options-"));
      const entry = path.join(desk, "shell.ts");
      writeFileSync(path.join(desk, `desk.module.${language}`), ".oak {}");
      writeFileSync(
        entry,
        `import styles, { oak } from "./desk.module.${language}";
         export const options = {};
         export const Shell = () => [styles.oak, oak];`,
      );
      const built = path.join(desk, "shell.js");
      writeFileSync(built, "const a = {}; export { a as options };");
      const out = path.join(desk, "options.json");

      await extractOptions(entry, built, out, DOMICILE);

      expect(JSON.parse(readFileSync(out, "utf8"))).toEqual({});
    },
    60_000,
  );

  it("reads the options of a shell that imports a file's address and text", async () => {
    const desk = mkdtempSync(path.join(tmpdir(), "domicile-options-"));
    const entry = path.join(desk, "shell.ts");
    writeFileSync(path.join(desk, "later.css"), ".oak {}");
    writeFileSync(
      entry,
      `import address from "./later.css?url";
       import text from "./later.css?raw";
       export const options = { a: text };
       export const Shell = () => address;`,
    );
    const built = path.join(desk, "shell.js");
    writeFileSync(built, "const a = {}; export { a as options };");
    const out = path.join(desk, "options.json");

    await extractOptions(entry, built, out, DOMICILE);

    expect(JSON.parse(readFileSync(out, "utf8"))).toEqual({ a: ".oak {}" });
  }, 60_000);

  it("reads the options of a shell whose vite config uses `shellBuild`", async () => {
    const desk = mkdtempSync(path.join(tmpdir(), "domicile-options-"));
    const entry = path.join(desk, "shell.tsx");
    const config = path.join(desk, "vite.config.ts");
    symlinkSync(
      path.join(import.meta.dir, "..", "node_modules"),
      path.join(desk, "node_modules"),
    );
    writeFileSync(path.join(desk, "package.json"), "{}");
    writeFileSync(path.join(desk, "desk.module.css"), ".oak {}");
    writeFileSync(
      entry,
      `import { mount } from "@domicile-desktop/sdk-react/mount";
       import styles from "@/desk.module.css";
       export const options = { a: 1 };
       export const Shell = mount(() => <p className={styles.oak} />);`,
    );
    writeFileSync(
      config,
      `import { shellBuild } from "@domicile-desktop/sdk-vite";
       const { build, plugins } = shellBuild({ entry: "shell.tsx" });
       const resolve = { alias: { "@": import.meta.dirname } };
       export default { build, plugins, resolve };`,
    );
    const built = path.join(desk, "shell.js");
    writeFileSync(built, "const a = {}; export { a as options };");
    const out = path.join(desk, "options.json");

    await extractOptions(entry, built, out, DOMICILE, config);

    expect(JSON.parse(readFileSync(out, "utf8"))).toEqual({ a: 1 });
  }, 60_000);

  // It may need a page, or import what only its vite config can resolve.
  it("reads nothing of the source of a shell that declares none", async () => {
    const desk = mkdtempSync(path.join(tmpdir(), "domicile-options-"));
    const entry = path.join(desk, "shell.ts");
    writeFileSync(
      entry,
      `import "~/styles";
       document.head.append("styles");
       export const Shell = () => undefined;`,
    );
    const built = path.join(desk, "shell.js");
    writeFileSync(built, "const a = () => {}; export { a as Shell };");
    const out = path.join(desk, "options.json");

    await extractOptions(entry, built, out, DOMICILE);

    expect(existsSync(out)).toBe(false);
  }, 60_000);
});

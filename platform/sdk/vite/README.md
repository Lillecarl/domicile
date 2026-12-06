# @domicile-desktop/sdk-vite

The Vite config a Domicile shell or app module needs. Domicile loads a module,
not an HTML page, so the build must:

- emit a fixed file name: `shell.js`, or the name an app gives
- keep the entry's exports, such as `Shell`
- inline its CSS and fonts into the module, since the document has no `<link>`

Each of these fails silently when wrong. See
[SHELL-PACKAGING.md](/docs/SHELL-PACKAGING.md#bundling).

## Use

Spread `shellBuild` into the shell's own `vite.config.ts`:

```ts
import { shellBuild } from "@domicile-desktop/sdk-vite";
import { defineConfig } from "vite";
import { options } from "./src/options.ts";

const shell = shellBuild({ entry: "src/index.tsx", options });

export default defineConfig({
  base: "./",
  build: { ...shell.build, outDir: "dist" },
  plugins: [...shell.plugins],
});
```

- `fileName` names the module; `shell.js` by default.
- `options` is the shell's `options` export, written to `options.json` beside
  the module for the Settings app.
- `policies.json` beside the module lists each bundled module's package and
  what that package may use. See
  [PACKAGE-POLICY.md](/docs/PACKAGE-POLICY.md#at-run-time).

## Test

```sh
bun run turbo test --filter @domicile-desktop/sdk-vite
```

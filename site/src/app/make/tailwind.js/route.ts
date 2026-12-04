// Tailwind's browser build, which styles the "Make your own desktop"
// preview's frame, as the shell's own `@tailwindcss/browser` import does. Read at build time,
// from the site's own node_modules: the bundler rewrites `import.meta.url`,
// and the file is read as text, never resolved as a module.

import { readFileSync } from "node:fs";
import { join } from "node:path";

export const dynamic = "force-static";

const SCRIPT = readFileSync(
  join(process.cwd(), "node_modules/@tailwindcss/browser/dist/index.global.js"),
  "utf8",
);

export const GET = (): Response =>
  new Response(SCRIPT, { headers: { "content-type": "text/javascript" } });

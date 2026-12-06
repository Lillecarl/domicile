// Fails when a package has a source file nothing reaches, or publishes one
// only its tests reach. See the README's "Reach".

import path from "node:path";

import { bunPackages } from "./bun-packages";
import { unreached } from "./reach";

const found: string[] = [];
let checked = 0;
for (const { files, name, shipping } of bunPackages(
  path.resolve(import.meta.dir, "../../../.."),
)) {
  const result = unreached(shipping, files);
  checked += files.length;
  found.push(
    ...result.unreached.map(
      (file) =>
        `${shipping.directory}/${file} is reached by nothing: remove it`,
    ),
    ...result.testOnly.map(
      (file) =>
        `${shipping.directory}/${file} is published in ${name}, but only its tests reach it: name it *.fixture.ts and leave it out of \`files\``,
    ),
  );
}
if (found.length > 0) {
  process.stdout.write(`${found.join("\n")}\n`);
  process.exit(1);
}
process.stdout.write(
  `PASS: something reaches each of ${checked} files in packages, and none publishes a file only its tests use\n`,
);

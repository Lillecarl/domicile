// Fails when a package's exports fall into groups that share no file, unless
// `clusters.json` says why it is one package anyway. See the README's
// "Clusters".

import { readFileSync } from "node:fs";
import path from "node:path";

import { bunPackages } from "./bun-packages";
import { exportGroups } from "./reach";

const allowed = JSON.parse(
  readFileSync(path.join(import.meta.dir, "../clusters.json"), "utf8"),
) as { readonly packages: Readonly<Record<string, string>> };

const found: string[] = [];
const split = new Set<string>();
const packages = bunPackages(path.resolve(import.meta.dir, "../../.."));
for (const { files, name, shipping } of packages) {
  const groups = exportGroups(shipping, files);
  if (groups.length < 2) {
    continue;
  }
  split.add(name);
  if (!(name in allowed.packages)) {
    found.push(
      `${name}'s exports share nothing between these groups: split it, or say why it is one package in clusters.json\n` +
        groups.map((group) => `  - ${group.join(" ")}`).join("\n"),
    );
  }
}
for (const name of Object.keys(allowed.packages)) {
  if (!split.has(name)) {
    found.push(`${name} is one group now: remove it from clusters.json`);
  }
}
if (found.length > 0) {
  process.stdout.write(`${found.join("\n")}\n`);
  process.exit(1);
}
process.stdout.write(
  `PASS: ${packages.length - split.size} of ${packages.length} packages are each one cluster, and clusters.json says why each of the other ${split.size} is one package\n`,
);

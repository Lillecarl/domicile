// Fails when a package's exports fall into groups that share no file, unless
// its package.json policy's `clusterReason` says why it is one package anyway. See the README's
// "Clusters".

import { execFileSync } from "node:child_process";
import path from "node:path";

import { bunPackages } from "./bun-packages";
import { readPackagePolicy } from "./package-policy";
import { exportGroups } from "./reach";
import { readWorkspace } from "./workspace";

const root = path.resolve(import.meta.dir, "../../../..");
const tracked = execFileSync("git", ["ls-files"], {
  cwd: root,
  encoding: "utf8",
})
  .split("\n")
  .filter((file) => file !== "");
const allowed = {
  packages: Object.fromEntries(
    readWorkspace(root, tracked).packages.flatMap((pkg) => {
      const reason = readPackagePolicy(root, pkg.directory).clusterReason;
      return reason === undefined ? [] : [[pkg.name, reason]];
    }),
  ),
};

const found: string[] = [];
const split = new Set<string>();
const packages = bunPackages(root);
for (const { files, name, shipping } of packages) {
  const groups = exportGroups(shipping, files);
  if (groups.length < 2) {
    continue;
  }
  split.add(name);
  if (!(name in allowed.packages)) {
    found.push(
      `${name}'s exports share nothing between these groups: split it, or say why it is one package in its package.json policy's clusterReason\n` +
        groups.map((group) => `  - ${group.join(" ")}`).join("\n"),
    );
  }
}
for (const name of Object.keys(allowed.packages)) {
  if (!split.has(name)) {
    found.push(
      `${name} is one group now: remove the clusterReason from its package.json policy`,
    );
  }
}
if (found.length > 0) {
  process.stdout.write(`${found.join("\n")}\n`);
  process.exit(1);
}
process.stdout.write(
  `PASS: ${packages.length - split.size} of ${packages.length} packages are each one cluster, and their package.json policies say why each of the other ${split.size} is one package\n`,
);

// Fails when a package is in no layer, or uses one its layer may not. See
// the README's "Layers".

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Declared, Layer } from "./layers";
import { problems } from "./layers";
import { readPackagePolicy } from "./package-policy";
import { readWorkspace } from "./workspace";

const root = path.resolve(import.meta.dir, "../../../..");
const { layers } = JSON.parse(
  readFileSync(path.join(import.meta.dir, "../layers.json"), "utf8"),
) as { readonly layers: Readonly<Record<string, Layer>> };
const tracked = execFileSync("git", ["ls-files"], {
  cwd: root,
  encoding: "utf8",
})
  .split("\n")
  .filter((file) => file !== "");
const workspace = readWorkspace(root, tracked);
const policies = workspace.packages.map((pkg) => ({
  name: pkg.name,
  policy: readPackagePolicy(root, pkg.directory),
}));
const declared: Declared = {
  exceptions: policies.flatMap(({ name, policy }) =>
    Object.entries(policy.layerExceptions ?? {}).map(([to, why]) => ({
      from: name,
      to,
      why,
    })),
  ),
  layers,
  packages: Object.fromEntries(
    policies.flatMap(({ name, policy }) =>
      policy.layer === undefined ? [] : [[name, policy.layer]],
    ),
  ),
};
const found = [
  ...workspace.undeclared,
  ...problems(
    declared,
    workspace.packages.map((pkg) => pkg.name),
    workspace.edges,
  ),
];
if (found.length > 0) {
  process.stdout.write(`${found.join("\n")}\n`);
  process.exit(1);
}
process.stdout.write(
  `PASS: ${workspace.packages.length} packages each in a layer, and ${workspace.edges.length} uses each one its layer allows\n`,
);

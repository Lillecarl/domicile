/**
 * How to fix each refused finding: a signature never passes one. `approve` and
 * the gate's summary show these; README.md lists the same rules.
 */
export const FIX: Readonly<Record<string, string>> = {
  "binary-file":
    "Rebuild it from source in the build instead, or pin it in its package's policy `files`, by its path in the package, with its sha256 and why it has to be a binary. That policy change is what gets signed.",
  "encoded-blob":
    "Write the data as plain text, or keep it in a file pinned in its package's policy `files` with its sha256 and why.",
  "encoded-text":
    "Write the text plainly. If it has to be escaped, pin the file in its package's policy `files` with its sha256 and why.",
  "generated-mismatch":
    "Run `bun run generate` in platform/sdk/core and commit the result. If the gate could not bundle it, the message says why: the layer may bundle only the packages BUNDLED in platform/sdk/core/codegen/generate-engine-layer.ts names, at a registry version bun.lock pins, and may import nothing outside the SDK's src/.",
  "hidden-text":
    "Remove the bidi control, invisible character, carriage return or other line end (end lines with a plain newline). Nothing may allow one.",
  "lookalike-url":
    "Write the host in ASCII (its punycode form if it really is an international domain). Nothing may allow one.",
  minified:
    "Break the line up, or pin the file in its package's policy `files` with its sha256 and why. A generated file is made from its source by the gate itself (src/generated.ts).",
  "new-code-load":
    "Remove it, or list it in its package's policy `loadsCode`, by its exact text and file, with why and where the code comes from. That policy change is what gets signed.",
  "new-endpoint":
    "Remove the address, or add it to its package's policy `endpoints` with its kind and why. That policy change is what gets signed.",
  "new-env":
    "Remove the read, or list the variable in its package's policy `env` with why (bun tools/security-gate/src/tree-capabilities.ts --write lists it, by file). A name built at run time is `{}`. That policy change is what gets signed.",
  "new-eval":
    "Remove the call, or list it in its package's policy `eval`, by its exact text and file, with where its string comes from and why. That policy change is what gets signed.",
  "new-global":
    "Name the global plainly, or list the access in its package's policy `globals`, by its exact text and file, with why. That policy change is what gets signed.",
  "new-host-exposure":
    "Change the code so it hands nothing on: call what it needs where it needs it, or take a built-in's members by name. Only the Electron host's host-hand-offs.ts and the sandbox's host-globals.ts may hand host power on, listed in the package's policy `exposesHost` by its exact text and file, with why and what code gets it; no policy allows it anywhere else.",
  "new-native":
    "Remove it, or list it in its package's policy `native`, by its exact text and file, with why and why nothing else does. That policy change is what gets signed.",
  "new-network":
    "Remove the call, or list the file in its package's policy `network`, with why it uses the network (the generator lists it); each address goes in `endpoints`. That policy change is what gets signed.",
  "new-program":
    "Remove the call, or list the program in its package's policy `programs` with why (the generator lists it, by file). A program named at run time is `{}`. That policy change is what gets signed.",
  "new-reflection":
    "Remove it, or list it in its package's policy `reflection`, by its exact text and file, with why and where what it reads goes. That policy change is what gets signed.",
  "new-shared-patch":
    "Remove it, or list it in its package's policy `patchesShared`, by its exact text and file, with why and what it changes. That policy change is what gets signed.",
  submodule:
    "Vendor the code, or depend on it through a lockfile or a flake input, which the supply-chain rules read. Nothing may allow a submodule.",
  symlink:
    "Copy the file, or pin the link in its package's policy `files` with the sha256 of its target path and why.",
  "unusual-name":
    "Rename the file without control characters. Nothing may allow one.",
};

/** What `approve` and the summary show for a refused rule `FIX` does not know. */
export const fixFor = (rule: string): string =>
  FIX[rule] ??
  "Change the code so it does only what its package's policy allows.";

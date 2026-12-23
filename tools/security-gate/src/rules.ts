/**
 * What an approver checks before signing, for each rule a held finding can
 * name. `approve` shows these above the diff; README.md lists the same rules.
 */
export const VERIFY: Readonly<Record<string, string>> = {
  "build-script":
    "Read the whole build script: it runs on every build, with the builder's access to the network and files. For a `[[bin]]` built from a test, example or website file, check it is a test binary no desktop installs: its uses count for nothing.",
  "crate-rename":
    "Check the dependency's real crate (`package`) is the one meant, and that the pull request needs it under another name: the code readers read its paths by the new name, not as that crate's. For `[patch]` or `[replace]`, check the code it builds instead of the crate: no reader reads it as that crate, and one under a test or example directory counts for nothing.",
  "dynamic-code":
    "Find what string is evaluated and where it comes from. It must never come from the network, a page, a file or user input. This file has no syntax reader, so no policy can list it.",
  "engine-footprint":
    "Check the patch needs that Chromium directory, and that the new entry in engine-footprint.json is no wider than that.",
  "engine-network":
    "Read the patch closely: it edits code that sends data off the machine. It must add no new destination and send nothing new.",
  "engine-patch-code":
    "Read what the patch adds to that Chromium file: no program it starts, environment it reads, code it loads or runs from text, or request it makes beyond what the change needs. A Python, DEPS or root .gn line runs at build time on crux. A removed line: read the code its comment, string or splice wrapped, now compiled. A file outside a top-level .patch, a mode, rename or binary change, a quoted file name, a control character, an odd section or several messages in one file, or a patch that isn't a plain mbox needs a reason.",
  "engine-pin":
    "Check why the engine goes back to an older Chromium (or why CHROMIUM_VERSION can't be read): a fix to a broken roll, say. Going back takes out every security fix Chromium made since.",
  "flake-input":
    "Check the input's owner and repository are the ones meant, spelled exactly, that the pull request needs it, and that a new revision is on the branch it follows upstream, not only in a fork.",
  "install-script":
    "Check which package may now run scripts on install, and read what its install script does.",
  "new-dependency":
    "Check it is the package meant (exact name, publisher, repository), that it is maintained, and that the pull request needs it.",
  "new-library":
    "Check why the package needs it and what the library can do (requests, programs, files), then read every call the package makes to it: the policy doesn't count them.",
  "nix-fetch":
    "Check the URL's owner is the one meant, and that the hash pins what the description says.",
  "sensitive-path":
    "Read every changed line. CI, its scripts, the gate and the checks' config can reach secrets, push, or weaken other checks: look for new secrets or tokens, new triggers, actions not pinned by SHA, new network calls, and anything that loosens a check.",
  "uncounted-install":
    "Check why bun.lock installs a test, example or website package (or the repository's own) under that name: shipped code or a dependency loading it would run code no policy reads. Depend on a test package by its own name, only from tests.",
};

/** What `approve` shows for a rule `VERIFY` does not know. */
export const verifyFor = (rule: string): string =>
  VERIFY[rule] ?? "Read the change and decide whether it is safe to merge.";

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

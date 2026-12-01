/**
 * What an approver checks before signing, for each rule a finding can name.
 * `approve` shows these above the diff; README.md lists the same rules.
 */
export const VERIFY: Readonly<Record<string, string>> = {
  "binary-file":
    "Nobody can read a binary in the diff. Check where it comes from, that it is what the description says, and that it can be rebuilt from source or a trusted upstream.",
  "build-script":
    "Read the whole build script: it runs on every build, with the builder's access to the network and files.",
  "dynamic-code":
    "Find what string is evaluated and where it comes from. It must never come from the network, a page, a file or user input.",
  "encoded-blob":
    "Decode it, or confirm it is data from a known source (a hash, a key, a test fixture). Encoded code is a reason to refuse.",
  "encoded-text":
    "Decode each escape or atob string and read what it says. Text that only hides what plain text would show is a reason to refuse.",
  "engine-footprint":
    "Check the patch needs that Chromium directory, and that the new entry in engine-footprint.json is no wider than that.",
  "engine-network":
    "Read the patch closely: it edits code that sends data off the machine. It must add no new destination and send nothing new.",
  "flake-input":
    "Check the input's owner and repository are the ones meant, spelled exactly, and that the pull request needs it.",
  "hidden-text":
    "Find the invisible or bidi character. The code must mean the same with it removed, and nothing may hide behind it.",
  "install-script":
    "Check which package may now run scripts on install, and read what its install script does.",
  "link-or-submodule":
    "Check where the link points, or which repository and commit the submodule pins. A link must not reach outside the repository or into /proc, ~ or a secret.",
  "lookalike-url":
    "Check the host is the real one, and not a lookalike of a domain you know.",
  minified:
    "Check the long line is data, not code you can't read. A generated file belongs in GENERATED, with the command that makes it.",
  "new-capability":
    "Check the package should have this access, and that each new call reaches only what the description says. The package.json policy change is what you approve.",
  "new-dependency":
    "Check it is the package meant (exact name, publisher, repository), that it is maintained, and that the pull request needs it.",
  "new-endpoint":
    "Check the address is exactly the one the description needs, owned by who you expect, and that it accepts no content a user or page controls (a search, an upload, a paste, a relay). Its `kind` and `why` in the package's package.json policy must say truthfully what the desktop does with it and what it carries. A `fetched` address is one the desktop sends requests to on its own; an `opened` one is only ever handed to Domicile's open path. That change is the policy you approve.",
  "nix-fetch":
    "Check the URL's owner is the one meant, and that the hash pins what the description says.",
  "sensitive-path":
    "Read every changed line. CI, its scripts, the gate and the checks' config can reach secrets, push, or weaken other checks: look for new secrets or tokens, new triggers, actions not pinned by SHA, new network calls, and anything that loosens a check.",
  "unusual-name":
    "Check the file name: a control character can hide a path or make tools read it as something else.",
};

/** What `approve` shows for a rule `VERIFY` does not know. */
export const verifyFor = (rule: string): string =>
  VERIFY[rule] ?? "Read the change and decide whether it is safe to merge.";

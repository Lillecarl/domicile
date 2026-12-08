# Nix

Nix is a convenience, not a requirement. A contributor without Nix must be
able to build, test and run everything from a checkout, so the logic lives in
scripts, TypeScript, Rust or Python that Nix only wraps.

## Where Nix belongs

- **The flake**: dev shells, packages, and `nix run` apps that wrap a script
  which also runs without Nix. No `checks`.
- **`distro/`**: the NixOS and home-manager modules, and the files that
  support them.
- **A package's derivation**, where it has one: store glue (store paths,
  wrappers, fixed-output hashes) around the package's own build script.

## Anywhere else

Use Nix sparingly, and only when it is clearly the best tool for that problem.
It is not the default to reach for.

- A test's logic is never Nix. A NixOS VM test's `.nix` only describes the VM
  (`ttyDesktopTest`, see
  [Nix and VM tests](/tools/testing/harnesses/e2e/README.md#nix-and-vm-tests));
  its script, input devices, configs and fixtures are plain files beside it.
- Don't embed code in Nix strings: a Python, shell, TypeScript or HTML body
  goes in its own file, which the `.nix` reads or copies.
- Data is JSON (or the format its reader takes), not a Nix attrset turned into
  JSON.

---
---

The security gate holds `flake.nix`, `distro/nix/bun.nix` and
`tools/npm-claim/`: they build or are the tools run with a GPG key or npm login,
and the flake names the binary caches `nix run` trusts. It holds a `flake.lock`
input locked to another source or revision, and `approve` reads only each gate
module's one bun.lock entry.

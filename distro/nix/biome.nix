# The biome `bun.lock` pins, for the dev shell, so `nix develop` and CI's
# `bun install` format alike.
# `distro/tests/nix-the-flake-ships-the-bun-lock-biome.sh` checks the version.
final: prev: {
  biome = import ./npm-binary.nix final {
    name = "@biomejs/cli-linux-x64-musl";
    pname = "biome";
    binary = "biome";
    meta = { inherit (prev.biome.meta) description homepage license; };
  };
}

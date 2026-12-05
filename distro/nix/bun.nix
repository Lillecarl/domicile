# The bun `package.json` asks for, ahead of nixpkgs'. The x86_64 build is
# nixpkgs' choice of upstream zip. Drop this once nixpkgs ships it.
# `distro/tests/nix-the-flake-ships-the-bun-package-json-asks-for.sh` checks
# the version.
final: prev: {
  bun = prev.bun.overrideAttrs (finalAttrs: old: {
    version = "1.4.4";
    # As nixpkgs' own `src`. Restated, or nixpkgs warns that only the
    # version changed.
    src = finalAttrs.passthru.sources.${final.stdenv.hostPlatform.system};
    passthru = old.passthru // {
      sources = old.passthru.sources // {
        x86_64-linux = final.fetchurl {
          url = "https://github.com/oven-sh/bun/releases/download/bun-v${finalAttrs.version}/bun-linux-x64-baseline.zip";
          hash = "sha256-4ERutVmVdy65iUvrrppr42jZhai5Jx7hJEhvmUbu3XY=";
        };
      };
    };
  });
}

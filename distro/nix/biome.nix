# The biome `bun.lock` pins, for the dev shell, so `nix develop` and CI's
# `bun install` format alike. The musl build is static, so NixOS runs it
# unpatched.
# `distro/tests/nix-the-flake-ships-the-bun-lock-biome.sh` checks the version.
final: prev:
let
  inherit (final) lib;
  name = "@biomejs/cli-linux-x64-musl";
  key = ''"${name}": '';
  # bun.lock allows trailing commas, which `fromJSON` refuses, but each
  # package is one line of plain JSON after its key.
  line = lib.findFirst (lib.hasPrefix key)
    (throw "bun.lock has no ${name}")
    (map lib.trim (lib.splitString "\n" (builtins.readFile ../../bun.lock)));
  entry = builtins.fromJSON (lib.removeSuffix "," (lib.removePrefix key line));
  version = lib.removePrefix "${name}@" (lib.head entry);
in
{
  biome = final.stdenvNoCC.mkDerivation {
    pname = "biome";
    inherit version;
    src = final.fetchurl {
      url = "https://registry.npmjs.org/${name}/-/cli-linux-x64-musl-${version}.tgz";
      hash = lib.last entry;
    };
    installPhase = ''
      install -D biome "$out/bin/biome"
    '';
    dontFixup = true;
    meta = {
      inherit (prev.biome.meta) description homepage license;
      mainProgram = "biome";
      platforms = [ "x86_64-linux" ];
    };
  };
}

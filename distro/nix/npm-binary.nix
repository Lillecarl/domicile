# The static binary of the npm package `name`, at the version `bun.lock` pins.
# NixOS runs a static build unpatched.
final:
{ name, pname, binary, meta }:
let
  inherit (final) lib;
  key = ''"${name}": '';
  # bun.lock allows trailing commas, which `fromJSON` refuses, but each
  # package is one line of plain JSON after its key.
  line = lib.findFirst (lib.hasPrefix key)
    (throw "bun.lock has no ${name}")
    (map lib.trim (lib.splitString "\n" (builtins.readFile ../../bun.lock)));
  entry = builtins.fromJSON (lib.removeSuffix "," (lib.removePrefix key line));
  version = lib.removePrefix "${name}@" (lib.head entry);
in
final.stdenvNoCC.mkDerivation {
  inherit pname version;
  src = final.fetchurl {
    url = "https://registry.npmjs.org/${name}/-/${baseNameOf name}-${version}.tgz";
    hash = lib.last entry;
  };
  installPhase = ''
    install -D ${binary} "$out/bin/${pname}"
  '';
  dontFixup = true;
  meta = meta // {
    mainProgram = pname;
    platforms = [ "x86_64-linux" ];
  };
}

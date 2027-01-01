# The jscpd `bun.lock` pins, for the dev shell. `bun install` picks the glibc
# build, which NixOS cannot start.
final: _prev: {
  jscpd = import ./npm-binary.nix final {
    name = "jscpd-linux-x64-musl";
    pname = "jscpd";
    binary = "bin/jscpd";
    meta = {
      description = "Finds code copied from one place to another";
      homepage = "https://jscpd.dev";
      license = final.lib.licenses.mit;
    };
  };
}

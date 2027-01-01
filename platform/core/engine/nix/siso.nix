/**
  Siso, the build tool that Chromium supports: it runs the ninja files that gn
  writes. At the revision that Chromium's DEPS names (chromium-info.json, from
  lock.py).

  `pkgs` must have at least the Go that siso's dependencies ask for. siso's own
  go.mod names the newest patch release, which nixpkgs has some days later.
*/
{ pkgs }:
let
  inherit (pkgs) lib;
  info = (lib.importJSON ./chromium-info.json).deps.siso;
in
pkgs.buildGoModule {
  pname = "siso";
  inherit (info) version vendorHash;
  src = pkgs.fetchgit {
    url = "https://chromium.googlesource.com/build";
    inherit (info) rev hash;
  };
  modRoot = "siso";
  postPatch = ''
    sed -i 's/^go 1\..*/go ${pkgs.go.version}/' siso/go.mod
  '';
  subPackages = [ "." ];
  env.CGO_ENABLED = 0;
  # Its tests need the network.
  doCheck = false;
  meta = {
    description = "Build tool for Chromium, in place of ninja";
    homepage = "https://chromium.googlesource.com/build/+/refs/heads/main/siso/README.md";
    license = lib.licenses.bsd3;
    mainProgram = "siso";
  };
}

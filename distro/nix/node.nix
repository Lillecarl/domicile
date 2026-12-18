# The Node the Electron host runs on (platform/app-runtimes/electron):
# upstream's x86_64 build, which the distribution packages ship too, linked
# to this flake's libraries. A Node major with long-term support; patch
# releases a week old or more, as `bunfig.toml` holds npm packages back.
final: prev: {
  domicile-node = final.stdenv.mkDerivation (finalAttrs: {
    pname = "node";
    version = "26.15.0";
    src = final.fetchurl {
      url = "https://nodejs.org/dist/v${finalAttrs.version}/node-v${finalAttrs.version}-linux-x64.tar.xz";
      hash = "sha256-jMouemfo59Ibp5KWOLGMWtHHejIpwRBbaH3RUit8P8Y=";
    };
    nativeBuildInputs = [ final.autoPatchelfHook ];
    buildInputs = [ final.stdenv.cc.cc.lib ];
    # Only the runtime: no npm, which nothing here runs.
    installPhase = ''
      runHook preInstall
      install -D -m 755 bin/node "$out/bin/node"
      runHook postInstall
    '';
    meta = {
      description = "Node.js, upstream's build";
      license = final.lib.licenses.mit;
      mainProgram = "node";
      platforms = [ "x86_64-linux" ];
    };
  });
}

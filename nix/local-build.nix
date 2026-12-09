# Incremental builds that are still Nix derivations.
#
# The build runs outside the sandbox (`__noChroot`, which needs
# `sandbox = relaxed`) in a directory that outlives it, and installs to `$out`
# as any derivation does. The store path depends on the derivation's inputs
# alone, never on what the directory holds.
#
# Nix picks a build user per build, and only a file's owner may set its mtime,
# which git, siso and cargo all do. So the work itself runs as one fixed user,
# through the service in ./build-runner (`nixosModules.local-build`): each
# derivation sends it a job script, streams the job's output, and copies the
# job's stage directory to `$out`.
{ pkgs, root ? "/srv/domicile-engine" }:
let
  lib = pkgs.lib;

  # Only a machine with the runner (`nixosModules.local-build`) has this, so
  # Nix never sends these builds to a remote builder, which has neither the
  # runner nor the trees.
  feature = "domicile-build-runner";

  runner = pkgs.writers.writePython3Bin "domicile-build-runner" {
    libraries = [ pkgs.python3Packages.anyio ];
    # Checked with ruff and pyrefly (agent-python-check), not flake8.
    doCheck = false;
  } (builtins.readFile ./build-runner/domicile_build_runner.py);

  # A derivation whose `job` runs as the runner's user in `${root}`. The job
  # writes its result to `$DOMICILE_BUILD_STAGE`, which becomes `$out`.
  viaRunner = name: job: pkgs.runCommand name {
    __noChroot = true;
    requiredSystemFeatures = [ "big-parallel" feature ];
  } ''
    ${runner}/bin/domicile-build-runner run --cwd ${root} --out "$TMPDIR/stage" -- ${job}
    cp -r --no-preserve=ownership "$TMPDIR/stage" $out
    # The runner's files are group-writable, which Nix rejects in an output.
    chmod -R go-w $out
  '';

  # Tools every job script finds first on PATH.
  jobPath = lib.makeBinPath (with pkgs; [ coreutils findutils gnugrep gnused util-linux git rsync ]);

  # Chromium's Debian sysroots for the CPUs gclient was not asked for, as
  # `build/linux/sysroot_scripts/sysroots.json` names them. engine-build.sh
  # refuses one whose hash the pin no longer names.
  sysroots = {
    arm64 = rec {
      sha256 = "278c36fe3a785d7f89fbe3f46956899a3bd49fe665f68dc667d6f626a951fcd6";
      tree = pkgs.runCommand "debian_bullseye_arm64-sysroot" {
        src = pkgs.fetchurl {
          url = "https://commondatastorage.googleapis.com/chrome-linux-sysroot/${sha256}";
          inherit sha256;
        };
      } ''
        mkdir $out
        tar xf $src -C $out
      '';
    };
  };

  # The out directory of each CPU. x64's keeps its old name, which a rename
  # would rebuild from scratch.
  outOf = cpu: if cpu == "x64" then "out/Local" else "out/linux-${cpu}";

  # Builds `targets` for `cpu` from the pin and the series in the checkout at
  # `${root}/chromium/src`, then runs `script` with the tree still held. It
  # enters the FHS environment as `$fhs`, names the out directory `$engineOut`
  # and writes its result to `$DOMICILE_BUILD_STAGE`. The CPUs share the
  # checkout and its series, each with its own out directory.
  engineBuild = { name, targets, script, cpu ? "x64" }:
    let
      # What Chromium's tools/nix/shell.nix gives a build.
      fhs = pkgs.buildFHSEnv {
        name = "domicile-engine-env";
        targetPkgs = p: with p; [
          alsa-lib at-spi2-atk bash cairo ccache coreutils cups curl dbus diffutils gnutar
          expat file findutils gawk git glib gnugrep gnused gperf gzip libdrm libgbm
          # `ozone_unittests` links it (`use_libinput = true`).
          libinput
          libx11 libxcb libxcomposite libxdamage libxext libxfixes libxkbcommon
          libxrandr libxtst mesa nspr nss pango patch perl pkg-config procps python3
          systemd unzip util-linux which xz zlib
        ];
        runScript = "bash";
      };
      tree = lib.fileset.toSource {
        root = ../.;
        fileset = lib.fileset.unions [
          ../.github/scripts
          ../platform/core/engine/CHROMIUM_PIN
          ../platform/core/engine/crates
          ../platform/core/engine/node
          ../platform/core/engine/patches
          ../platform/core/engine/scripts/apply.sh
          ../platform/core/engine/src
        ];
      };
    in
    viaRunner name (pkgs.writeShellScript "${name}-job" ''
      set -euo pipefail
      export PATH=${jobPath}:$PATH
      # One build of the checkout at a time; the runner runs jobs side by side.
      exec 9>>${root}/chromium.lock
      flock 9
      cp -r --no-preserve=mode,ownership ${tree} "$TMPDIR/fork"
      chmod +x "$TMPDIR"/fork/.github/scripts/*.sh "$TMPDIR"/fork/platform/core/engine/scripts/apply.sh
      # ccache only runs the compiler. Chromium compiles with clang modules,
      # which ccache cannot cache: 5 hits against 325062 such compiles. The
      # saved out directories are the incremental build. cc_wrapper stays in
      # engine-build.sh until the next pin bump, because removing it changes
      # every compile command, and that rebuilds everything.
      export CCACHE_DISABLE=1
      export SSL_CERT_FILE=${pkgs.cacert}/etc/ssl/certs/ca-bundle.crt
      export GIT_SSL_CAINFO=$SSL_CERT_FILE CURL_CA_BUNDLE=$SSL_CERT_FILE
      export GIT_CONFIG_COUNT=3 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0='*'
      # Chromium's index is 76 MB, and `git am` writes it once per patch. A
      # split index writes only what the patch changed.
      export GIT_CONFIG_KEY_1=core.splitIndex GIT_CONFIG_VALUE_1=true
      export GIT_CONFIG_KEY_2=index.version GIT_CONFIG_VALUE_2=4
      fhs=${fhs}/bin/domicile-engine-env
      export DOMICILE_ENGINE_SERIES=${tree} DOMICILE_ENGINE_CPU=${cpu}
      export DOMICILE_ENGINE_OUT=${outOf cpu} engineOut=${outOf cpu}
      ${lib.optionalString (cpu != "x64") ''
        export DOMICILE_ENGINE_SYSROOT=${sysroots.${cpu}.tree}
        export DOMICILE_ENGINE_SYSROOT_SHA256=${sysroots.${cpu}.sha256}
      ''}
      $fhs ${./engine-build.sh} \
        "$TMPDIR/fork" ${root}/chromium/src ${root}/depot_tools ${toString targets}
      ${script}
    '');
in
rec {
  inherit root sysroots outOf runner;

  /**
    The engine's files, laid out as a release tarball holds them.

    `${root}/chromium` and `${root}/depot_tools` come from a first
    `gclient sync` by hand. A pin that moves later syncs itself.
  */
  engineFiles = engineFilesFor "x64";

  /**
    `engineFiles` for a CPU gn names (`x64`, `arm64`), cross-compiled with
    Chromium's own clang and its Debian sysroot for that CPU.
  */
  engineFilesFor = cpu: engineBuild {
    inherit cpu;
    name = "domicile-engine-files" + lib.optionalString (cpu != "x64") "-${cpu}";
    targets = [ "chrome" "domicile_engine" "third_party/electron_node:node" ];
    script = ''
      $fhs ${./engine-stage.sh} ${root}/chromium/src $engineOut "$DOMICILE_BUILD_STAGE"
    '';
  };

  /**
    The log of the fork's C++ unit tests, built and passing, in `$out/log`.
    Apart from `engineFiles`, so an engine build neither builds nor runs them.
  */
  engineUnitTests =
    let
      scripts = lib.fileset.toSource {
        root = ../.;
        fileset = lib.fileset.unions [
          ../platform/core/engine/scripts/lib-annotate.sh
          ../platform/core/engine/scripts/lib-engine-guard.sh
          ../platform/core/engine/scripts/unit-tests.sh
        ];
      };
    in
    engineBuild {
      name = "domicile-engine-unit-tests";
      targets = [ "domicile_unittests" ];
      script = ''
        DOMICILE_CHROMIUM=${root}/chromium/src DOMICILE_ENGINE_OUT=out/Local \
          $fhs ${scripts}/platform/core/engine/scripts/unit-tests.sh 2>&1 |
          tee "$DOMICILE_BUILD_STAGE/log"
      '';
    };

  /**
    The log of the DRM platform's unit tests in `ozone_unittests`, built and
    passing, in `$out/log`: `scripts/drm-unit-tests.sh`, which upstream CI runs
    only on dispatch (`engine-drm-probe.yml`).
  */
  engineDrmUnitTests =
    let
      scripts = lib.fileset.toSource {
        root = ../.;
        fileset = lib.fileset.unions [
          ../platform/core/engine/scripts/lib-annotate.sh
          ../platform/core/engine/scripts/lib-engine-guard.sh
          ../platform/core/engine/scripts/drm-unit-tests.sh
        ];
      };
    in
    engineBuild {
      name = "domicile-engine-drm-unit-tests";
      targets = [ "ozone_unittests" ];
      script = ''
        DOMICILE_CHROMIUM=${root}/chromium/src DOMICILE_ENGINE_OUT=out/Local \
          $fhs ${scripts}/platform/core/engine/scripts/drm-unit-tests.sh 2>&1 |
          tee "$DOMICILE_BUILD_STAGE/log"
      '';
    };

  /**
    The bun workspace, built as `distro/build-workspace.sh` builds it, without
    its `node_modules`. Its source leaves out the engine's inputs and `nix/`,
    so an engine change reuses it.

    `package`'s build copies this over its own source instead of building the
    workspace again (2 minutes).
  */
  prebuiltWorkspace = { workspace, package }:
    let
      root = ../.;
      built = pkgs.stdenv.mkDerivation {
        name = "domicile-workspace-built";
        src = lib.fileset.toSource {
          inherit root;
          fileset = lib.fileset.difference root (lib.fileset.unions (map
            (path: lib.fileset.maybeMissing path)
            [
              ../nix
              ../platform/core/engine/patches
              ../platform/core/engine/src
              ../platform/core/engine/crates
              ../platform/core/engine/node
              ../platform/core/engine/deps
              ../platform/core/engine/upstream
              ../platform/core/engine/tests
            ]));
        };
        nativeBuildInputs = [ pkgs.bun workspace.bunAsNode pkgs.jq pkgs.rsync ];
        configurePhase = workspace.configure;
        buildPhase = ''
          runHook preBuild
          patchShebangs distro
          distro/build-workspace.sh
          runHook postBuild
        '';
        installPhase = ''
          runHook preInstall
          rsync -a --exclude=node_modules ./ $out/
          runHook postInstall
        '';
        dontFixup = true;
      };
    in
    package.overrideAttrs {
      # Its inputs are the runner's outputs: on a remote builder, gigabytes
      # there and back.
      preferLocalBuild = true;
      buildPhase = ''
        runHook preBuild
        cp -a ${built}/. .
        chmod -R u+w .
        runHook postBuild
      '';
      passthru = package.passthru // { workspaceBuilt = built; };
    };

  /**
    A `buildRustPackage` derivation whose `buildPhase` runs `distro/binaries.sh`,
    built in `${root}/<name>` by the runner. The derivation's environment (the
    compilers, `cargoDeps`, a cross target) travels with the job.
  */
  incrementalRust = { name }: package: package.overrideAttrs (old: {
    __noChroot = true;
    requiredSystemFeatures = [ feature ];
    # No LTO, unlike the workspace's release profile: rustc refuses it
    # together with incremental state, which is what makes a rebuild fast.
    env = (old.env or { }) // {
      CARGO_PROFILE_RELEASE_LTO = "off";
      CARGO_PROFILE_RELEASE_CODEGEN_UNITS = "16";
      CARGO_INCREMENTAL = "1";
      # The linker wrapper refuses to link in a directory that is neither the
      # store nor this build's own.
      NIX_ENFORCE_PURITY = "0";
    };
    buildPhase = ''
      runHook preBuild
      ${runner}/bin/domicile-build-runner run --cwd ${root} --out "$TMPDIR/stage" -- \
        ${pkgs.writeShellScript "${name}-job" ''
          set -euo pipefail
          export PATH=${jobPath}:$PATH
          exec 9>>${root}/${name}.lock
          flock 9
          dir=${root}/${name}
          mkdir -p "$dir/.cargo"
          # Only files whose bytes changed: everything in the store has one
          # mtime, so a copy with mtimes would hide every edit.
          rsync --recursive --links --perms --chmod=u+w --checksum --delete \
            --exclude=/target --exclude=/.cargo ${old.src}/ "$dir/"
          # The vendored crates from the store, not a copy in a directory of
          # this build's own: cargo rebuilds a crate whose path changed.
          sed 's|"cargo-vendor-dir"|"'"$cargoDeps"'"|' "$cargoDeps/.cargo/config.toml" >"$dir/.cargo/config.toml"
          cd "$dir"
          # The seed is the output's hash, so it differs in every derivation,
          # and bindgen's crates rebuild whenever this variable changes.
          export BINDGEN_EXTRA_CLANG_ARGS="$(sed -E 's/-frandom-seed=[^ ]+//g' <<<"''${BINDGEN_EXTRA_CLANG_ARGS-}")"
          bash distro/binaries.sh "$DOMICILE_BUILD_STAGE/bin"
        ''}
      mkdir -p $out
      cp -r --no-preserve=ownership "$TMPDIR/stage/." $out/
      runHook postBuild
    '';
    # The runner's files are group-writable, which Nix rejects in an output.
    installPhase = ''
      runHook preInstall
      chmod -R go-w "$out"
      runHook postInstall
    '';
  });
}

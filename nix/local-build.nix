# Incremental builds that are still Nix derivations.
#
# The build runs outside the sandbox (`__noChroot`, which needs
# `sandbox = relaxed`) in a directory that outlives it, and installs to `$out`
# as any derivation does. The store path depends on the derivation's inputs
# alone, never on what the directory holds.
#
# The directory is made once, by root, writable by every nix build user:
#
# Without the setgid bit, which `claim`'s copy could not keep.
#
#   install -d -m 775 -g nixbld /srv/domicile-engine
#   setfacl -m g:nixbld:rwX /srv/domicile-engine
#   setfacl -d -m g:nixbld:rwX,m:rwx /srv/domicile-engine
{ pkgs, root ? "/srv/domicile-engine" }:
let
  # One build at a time in $1, owned by this build's user.
  #
  # Nix picks a free build user per build, and only a file's owner may set its
  # mtime, which cargo and siso both do. A reflink copy hands the tree over
  # without copying its data.
  claim = ''
    claim() {
      local dir="$1"
      exec 9>>"$dir.lock"
      flock 9
      mkdir -p "$dir"
      if [ "$(stat -c %u "$dir")" != "$(id -u)" ]; then
        # A name of this user's own: a copy a killed build left is writable by
        # its user alone.
        local copy="$dir.claimed.$(id -u)" old="$dir.old.$$"
        rm -rf "$copy"
        # Not the modes: nix's seccomp filter refuses the setgid bit and ACLs,
        # which the new directories inherit anyway.
        cp -RP --preserve=timestamps,links --reflink=always "$dir" "$copy"
        mv "$dir" "$old"
        mv "$copy" "$dir"
        rm -rf "$old"
      fi
    }
  '';

  # $1 into $2, rewriting only files whose bytes changed. Everything in the
  # store has one mtime, so a tree copied with its mtimes hides every edit.
  syncByContent = ''
    sync_by_content() {
      local from="$1" to="$2"
      shift 2
      mkdir -p "$to"
      # Group-writable, or the next build's user cannot remove it in `claim`.
      rsync --recursive --links --perms --chmod=ug+w --checksum --delete "$@" "$from/" "$to/"
    }
  '';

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
  # enters the FHS environment as `$fhs`, and names the out directory `$engineOut`.
  # The CPUs share the checkout and its series, each with its own out directory.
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
      tree = pkgs.lib.fileset.toSource {
        root = ../.;
        fileset = pkgs.lib.fileset.unions [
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
    pkgs.runCommand name {
      __noChroot = true;
      nativeBuildInputs = [ pkgs.util-linux pkgs.git ];
      requiredSystemFeatures = [ "big-parallel" ];
    } ''
      ${claim}
      umask 002
      claim ${root}/chromium
      cp -r --no-preserve=mode,ownership ${tree} fork
      chmod -R u+rwX fork
      chmod +x fork/.github/scripts/*.sh fork/platform/core/engine/scripts/apply.sh
      export HOME=$TMPDIR/home
      mkdir -p $HOME ${root}/ccache
      # Group-writable, for the next build's user.
      export CCACHE_DIR=${root}/ccache CCACHE_UMASK=002 CCACHE_MAXSIZE=60G
      export CCACHE_BASEDIR=${root}/chromium/src CCACHE_NOHASHDIR=1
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
      ${pkgs.lib.optionalString (cpu != "x64") ''
        export DOMICILE_ENGINE_SYSROOT=${sysroots.${cpu}.tree}
        export DOMICILE_ENGINE_SYSROOT_SHA256=${sysroots.${cpu}.sha256}
      ''}
      $fhs ${./engine-build.sh} \
        $PWD/fork ${root}/chromium/src ${root}/depot_tools ${toString targets}
      ${script}
    '';
in
rec {
  inherit claim syncByContent root sysroots outOf;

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
    name = "domicile-engine-files" + pkgs.lib.optionalString (cpu != "x64") "-${cpu}";
    targets = [ "chrome" "domicile_engine" "third_party/electron_node:node" ];
    script = ''
      $fhs ${./engine-stage.sh} ${root}/chromium/src $engineOut $PWD/stage
      umask 022
      mkdir $out
      cp -r --no-preserve=ownership stage/. $out/
    '';
  };

  /**
    The log of the fork's C++ unit tests, built and passing. Apart from
    `engineFiles`, so an engine build neither builds nor runs them.
  */
  engineUnitTests =
    let
      scripts = pkgs.lib.fileset.toSource {
        root = ../.;
        fileset = pkgs.lib.fileset.unions [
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
          $fhs ${scripts}/platform/core/engine/scripts/unit-tests.sh 2>&1 | tee log
        umask 022
        cp --no-preserve=mode,ownership log $out
      '';
    };

  /**
    The log of the DRM platform's unit tests in `ozone_unittests`, built and
    passing: `scripts/drm-unit-tests.sh`, which upstream CI runs only on
    dispatch (`engine-drm-probe.yml`).
  */
  engineDrmUnitTests =
    let
      scripts = pkgs.lib.fileset.toSource {
        root = ../.;
        fileset = pkgs.lib.fileset.unions [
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
          $fhs ${scripts}/platform/core/engine/scripts/drm-unit-tests.sh 2>&1 | tee log
        umask 022
        cp --no-preserve=mode,ownership log $out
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
        src = pkgs.lib.fileset.toSource {
          inherit root;
          fileset = pkgs.lib.fileset.difference root (pkgs.lib.fileset.unions (map
            (path: pkgs.lib.fileset.maybeMissing path)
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
      buildPhase = ''
        runHook preBuild
        cp -a ${built}/. .
        chmod -R u+w .
        runHook postBuild
      '';
      passthru = package.passthru // { workspaceBuilt = built; };
    };

  /**
    A `buildRustPackage` derivation, built in `${root}/<name>`. Its own
    `buildPhase` installs the binaries.
  */
  incrementalRust = { name }: package: package.overrideAttrs (old: {
    __noChroot = true;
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
    nativeBuildInputs = old.nativeBuildInputs ++ [ pkgs.rsync pkgs.util-linux ];
    preBuild = (old.preBuild or "") + ''
      ${claim}
      ${syncByContent}
      umask 002
      claim ${root}/${name}
      # rustc's incremental locks are private to this build's user, and the
      # next one could not copy them. On a failed build too.
      shareTree() { chmod -R g+rwX ${root}/${name}; }
      exitHooks+=(shareTree)
      failureHooks+=(shareTree)
      sync_by_content "$PWD" ${root}/${name} --exclude=/target --exclude=/.cargo
      # The vendored crates from the store, not the copy in this build's own
      # directory: cargo rebuilds a crate whose path changed.
      mkdir -p ${root}/${name}/.cargo
      substitute "$cargoDeps/.cargo/config.toml" ${root}/${name}/.cargo/config.toml \
        --replace-fail '"cargo-vendor-dir"' "\"$cargoDeps\""
      cd ${root}/${name}
      # The seed is the output's hash, so it differs in every derivation, and
      # bindgen's crates rebuild whenever this variable changes.
      export BINDGEN_EXTRA_CLANG_ARGS="$(sed -E 's/-frandom-seed=[^ ]+//g' <<< "''${BINDGEN_EXTRA_CLANG_ARGS-}")"
    '';
    # Nix rejects a group-writable output, and the build ran under umask 002.
    installPhase = ''
      runHook preInstall
      chmod -R go-w "$out"
      runHook postInstall
    '';
  });
}

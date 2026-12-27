{
  description = "Domicile — a Wayland compositor whose renderer is a web engine";

  # Domicile's binary cache, filled for each commit `stable` moves to
  # (.github/workflows/nix-cache.yml), so `nix run` and configs pinned to
  # `stable` substitute Domicile instead of building it.
  nixConfig = {
    extra-substituters = [ "https://packages.domicile-desktop.com/nix" ];
    extra-trusted-public-keys = [ "packages.domicile-desktop.com-2:+TorPPTN/N/cgo1D2/+67rXvOw9VcJXx0Uw3kWaIAqo=" ];
  };

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    # Fetches the packages of a home-manager TS config from its `bun.nix`.
    bun2nix = {
      url = "github:nix-community/bun2nix?ref=2.1.2";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  # A thin wrapper: each package builds the way its own scripts do without Nix
  # (docs/contributing/DEVELOPING.md), from the `.nix` file beside them. This
  # file names the outputs and the dev shells.
  outputs = { self, nixpkgs, bun2nix }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs { inherit system; overlays = [ (import ./distro/nix/bun.nix) (import ./distro/nix/biome.nix) (import ./distro/nix/jscpd.nix) ]; };

      workspace = import ./distro/nix/workspace.nix { inherit pkgs; };
      localBuild = import ./nix/local-build.nix { inherit pkgs; };
      # The published engine, which runs none of this fork's engine changes.
      publishedEngine = import ./distro/nix/engine.nix { inherit pkgs; };
      # This tree's engine, built incrementally outside the sandbox.
      engine = publishedEngine.overrideAttrs {
        version = "local";
        # A copy of the runner's output: on a remote builder, gigabytes there
        # and back.
        preferLocalBuild = true;
        src = localBuild.engineFiles;
        unpackPhase = ''
          runHook preUnpack
          cp -r --no-preserve=ownership "$src" unpacked
          chmod -R u+w unpacked
          cd unpacked
          runHook postUnpack
        '';
      };
      # The libraries the engine loads, which `.#full` puts on the loader path
      # so the compositor can `dlopen` it.
      engineRuntimeLibs = engine.runtimeLibs;
      # Built incrementally outside the sandbox, on this fork alone.
      binaries = localBuild.incrementalRust {
        name = "cargo";
      } sandboxedBinaries;
      sandboxedBinaries = import ./distro/nix/binaries.nix { inherit pkgs; };
      # For a cross build's man pages, which its own binaries cannot write here.
      nativeBinaries = binaries;
      domicile = localBuild.prebuiltWorkspace {
        inherit workspace;
        package = import ./distro/nix/package.nix {
          inherit pkgs self engine binaries workspace;
        };
      };

      # Domicile for aarch64-linux (the Fairphone 4), cross-compiled on this
      # machine: every derivation builds on x86_64, none under emulation.
      # The engine comes from Chromium's own toolchain and arm64 sysroot; the
      # rest from nixpkgs' cross package set. The workspace is JavaScript and
      # the same on both.
      pkgsAarch64 = import nixpkgs {
        localSystem = system;
        crossSystem = "aarch64-linux";
        overlays = [
          (import ./distro/nix/bun.nix)
          # nixpkgs' bun names postPatchelf in postPhases, and for a host this
          # machine cannot run, that phase is "": stdenv then runs
          # `postPatchelf` as a command, which does not exist.
          (final: prev: {
            bun = prev.bun.overrideAttrs (old: { postPatchelf = old.postPatchelf + "\n:"; });
          })
        ];
      };
      domicileAarch64 =
        let
          engine = (import ./distro/nix/engine.nix { pkgs = pkgsAarch64; }).overrideAttrs {
            version = "local";
            preferLocalBuild = true;
            src = localBuild.engineFilesFor "arm64";
            unpackPhase = ''
              runHook preUnpack
              cp -r --no-preserve=ownership "$src" unpacked
              chmod -R u+w unpacked
              cd unpacked
              runHook postUnpack
            '';
            # It runs `chrome --version`, which an x86_64 builder cannot.
            doInstallCheck = false;
          };
          binaries = localBuild.incrementalRust { name = "cargo"; }
            (import ./distro/nix/binaries.nix { pkgs = pkgsAarch64; });
        in
        localBuild.prebuiltWorkspace {
          inherit workspace;
          package = (import ./distro/nix/package.nix {
            inherit self engine binaries workspace;
            pkgs = pkgsAarch64;
            buildPackages = { binaries = nativeBinaries; inherit (pkgs) bun; };
          }).overrideAttrs (old: {
            meta = old.meta // { platforms = [ "aarch64-linux" ]; };
          });
        };

      # `domicile` wrapped with a shell module, for `nix run`. The wrapper
      # `exec`s, so `current_exe` is still `domicile`'s own. `--add-flags` puts
      # the module first, which is fine because these binaries have no
      # subcommands.
      #
      # Adds kitty to `PATH` because `simple` and the Dioxus example bind
      # Alt+Return to `domicile.spawn(["kitty"])`. `--suffix`, so a user's own
      # kitty wins.
      #
      # Links the shell's files too, so a config can name the package's
      # `shell.js`.
      desktop = { name, description, module }:
        pkgs.runCommand name
          {
            nativeBuildInputs = [ pkgs.makeWrapper ];
            meta = {
              inherit description;
              license = pkgs.lib.licenses.mit;
              mainProgram = name;
              platforms = [ system ];
            };
          } ''
          makeWrapper ${pkgs.lib.getExe domicile} "$out/bin/${name}" \
            --add-flags ${module} \
            --suffix PATH : ${pkgs.lib.makeBinPath [ pkgs.kitty ]}
          ln -s "$(dirname ${module})"/* "$out/"
        '';
      shipped = name: "${domicile}/libexec/domicile/shells/${name}/shell.js";

      desktops = {
        manganese = desktop {
          name = "manganese";
          description = "The Domicile desktop: tabbed windows, a launcher, and a settings surface";
          module = shipped "manganese";
        };
        # `lowPrio`, so one profile holds it and manganese: both have a
        # `shell.js`.
        simple = pkgs.lib.lowPrio (desktop {
          name = "simple";
          description = "The smallest Domicile desktop: floating windows on the Alt key, Alt+Enter for a terminal";
          module = shipped "simple";
        });
      };

      dioxusShellExample = import ./examples/shells/dioxus/package.nix { inherit pkgs; };

      app = description: package: {
        type = "app";
        program = pkgs.lib.getExe package;
        meta = { inherit description; };
      };

      # Tools to build and test the pure-logic Rust crates and the TypeScript
      # workspace. No graphics libraries, so `nix develop` stays fast.
      coreTools = with pkgs; [
        cargo
        rustc
        rustfmt
        clippy
        rust-analyzer
        pkg-config
        # bun runs packages, tests and the tools they call (`bunfig.toml`'s
        # `[run] bun`), biome lints and formats. turbo comes from the lockfile
        # via `bun install`.
        bun
        # The Electron host's tests: it runs on the engine's Node in an
        # install, Node 26 here.
        nodejs_26
        biome
        # For the engine release scripts (`platform/core/engine/build/update-engine-release.sh`,
        # `.github/scripts/engine-release-*.sh`) and `spike-iframe.sh`. In the
        # core shell because the release workflow runs there.
        curl
        jq
        zstd
        # This curl shadows the system's and reads CAs from OpenSSL's default
        # path, which is empty on Fedora- and SUSE-style hosts. cacert's setup
        # hook exports `NIX_SSL_CERT_FILE` to fix that. Setting `SSL_CERT_FILE`
        # on the shell does not work: nix drops it.
        cacert
        # gpg, which the security gate's tests sign and verify with.
        gnupg
      ];

      # Native libraries the compositor needs: Smithay's Wayland stack, plus GL
      # and DRM for dmabuf import. Only in `nix develop .#full`, so the core
      # shell stays small.
      hostLibs = with pkgs; [
        wayland
        wayland-protocols
        libxkbcommon
        libinput
        udev
        libgbm          # gbm for DRM/KMS + dmabuf
        mesa
        libGL
        seatd
        # Minimal Wayland clients for exercising the compositor in tests.
        weston
        wayland-utils
        # `wl-copy` and `wl-paste`, the data-control clients the clipboard
        # checks run.
        wl-clipboard
        # `grim`, the screenshot tool the screencopy checks run.
        grim
        # `dbus-daemon`, a private session bus for the portal checks
        # (`platform/core/compositor/tests/`).
        dbus
        # The terminal the demo shell's Alt+Enter binding launches.
        kitty
        # A display for the compositor's `--present` window in headless e2e
        # tests (`e2e-a-dense-display.sh`, `e2e-chrome-fills-a-window.sh`).
        xvfb
        # Resizes Domicile's window under Xvfb, which has no window manager.
        # `e2e-chrome-fills-a-window.sh` skips without it.
        xdotool
        # libpipewire for screen casting, and the daemon
        # `e2e-a-window-casts-to-pipewire.sh` starts.
        pipewire
        # libgstreamer, which `domicile-recorder` links, and the plugins its
        # tests' pipelines name.
        gst_all_1.gstreamer
        gst_all_1.gst-plugins-base
        gst_all_1.gst-plugins-good
        # libclang, which the `pipewire` crate's bindings and the engine's are
        # generated with.
        rustPlatform.bindgenHook
      ];

    in
    {
      # Home-manager module for configuring Domicile alongside the rest of a
      # user's environment. Not per-system: the module reads `pkgs` from the
      # importing configuration. The login session and the lock screen's PAM
      # service are machine settings, so they live in `nixosModules`.
      homeManagerModules = rec {
        domicile = import ./distro/nix/home-manager.nix {
          domicilePackages = self.packages.${system};
          bun2nix = bun2nix.packages.${system}.default;
        };
        default = domicile;
      };

      # Helpers for configs that install Domicile. `withoutElectron pkgs`
      # makes an Electron app's package without the Electron it bundles, for
      # an app in `electron.apps` (distro/nix/without-electron.nix).
      lib.withoutElectron = pkgs: import ./distro/nix/without-electron.nix { inherit pkgs; };

      # NixOS module for the machine-level settings.
      nixosModules = rec {
        domicile = import ./distro/nix/nixos.nix {
          domicilePackages = self.packages.${system};
        };
        default = domicile;
        # The service this fork's incremental builds run through
        # (nix/local-build.nix). On the machine that builds them.
        local-build = {
          imports = [ ./nix/build-runner/module.nix ];
          services.domicile-build-runner.package = nixpkgs.lib.mkDefault localBuild.runner;
        };
      };

      # No `default`: the flake cannot choose a desktop for you.
      packages.${system} = desktops // {
        # Domicile alone, for users with their own shell.
        inherit domicile engine;
        domicile-aarch64 = domicileAarch64;
        engine-unit-tests = localBuild.engineUnitTests;
        engine-drm-unit-tests = localBuild.engineDrmUnitTests;
        published-engine = publishedEngine;
        # The shell builder on its own, for `DOMICILE_BUILDER`.
        builder = pkgs.writeShellScript "domicile-builder" ''
          exec ${domicile}/libexec/domicile/builder "$@"
        '';
        dioxus-shell-example = desktop {
          name = "dioxus-shell-example";
          inherit (dioxusShellExample.meta) description;
          module = "${dioxusShellExample}/shell.js";
        };
        relay = import ./platform/agents/relay/package.nix { inherit pkgs; };
        test-client = import ./platform/core/compositor/test-client.nix { binaries = sandboxedBinaries; };
      };

      # The nixpkgs this flake builds with, so scripts take tools such as
      # `.#bun` from the same set. `benchmarks`: see tools/benchmarks/README.md.
      legacyPackages.${system} = pkgs // {
        benchmarks = import ./tools/benchmarks/desktops.nix { inherit pkgs nixpkgs system self; };
      };

      # `nix run` runs a desktop or one of the repository's scripts. No
      # `engine` app: running it would only start bare Chromium.
      apps.${system} = {
        # `nix run github:cprussin/domicile -- <shell>`.
        default = app domicile.meta.description domicile;
        manganese = app desktops.manganese.meta.description desktops.manganese;
        simple = app desktops.simple.meta.description desktops.simple;
        site-preview = app "Build domicile-desktop.com from this commit and serve it on localhost"
          (import ./site/preview.nix { inherit pkgs self; inherit (workspace) bunAsNode; });
        approve = app "Sign a security gate approval of a pull request's head with your GPG key"
          (import ./tools/security-gate/approve.nix { inherit pkgs; });
      } // (
        let claim = import ./tools/npm-claim/apps.nix { inherit pkgs; };
        in {
          npm-claim = app "Claim new @domicile-desktop npm packages for publish-packages.yml, asking for npm one-time codes" claim.npm-claim;
          npm-claim-cleanup = app "Remove claimed npm packages' placeholders once CI has published them" claim.npm-claim-cleanup;
          npm-trust-env = app "Make publish-packages.yml in the publish environment every published package's npm trusted publisher" claim.npm-trust-env;
        }
      );

      devShells.${system} = {
        # Default shell: tools for the pure-logic crates and TypeScript.
        default = pkgs.mkShell {
          packages = coreTools;
          RUST_BACKTRACE = "1";
          FORCE_COLOR = 1;
          # biome resolves its platform binary from here instead of downloading
          # one. It is the version `bun.lock` pins (distro/nix/biome.nix).
          BIOME_BINARY = pkgs.lib.getExe pkgs.biome;
          JSCPD_BINARY = pkgs.lib.getExe pkgs.jscpd;
          shellHook = ''
            echo "domicile dev shell (core) — cargo $(cargo --version 2>/dev/null | cut -d' ' -f2), bun $(bun --version 2>/dev/null)"
          '';
        };

        # Full shell: adds the libraries domicile-compositor needs.
        full = pkgs.mkShell {
          packages = coreTools ++ hostLibs;
          RUST_BACKTRACE = "1";
          FORCE_COLOR = 1;
          BIOME_BINARY = pkgs.lib.getExe pkgs.biome;
          JSCPD_BINARY = pkgs.lib.getExe pkgs.jscpd;
          # The EDID vendor table the installed wrapper sets, so `cargo run`
          # names monitor makers the same way.
          DOMICILE_PNP_IDS = "${pkgs.hwdata}/share/hwdata/pnp.ids";
          # The loader nix-ld hands an unpatched binary to, such as the engine
          # the checks build in Chromium's FHS shell. Without it nix-ld uses the
          # host's glibc, which need not match the libraries below: on #2555
          # crux's (2.42) could not load the locked glib (GLIBC_2.43).
          NIX_LD = pkgs.stdenv.cc.bintools.dynamicLinker;
          # `dlopen`ed libraries are not on the loader path from `packages`
          # alone. `/run/opengl-driver/lib` comes first so NixOS uses the EGL
          # matching its kernel driver.
          LD_LIBRARY_PATH =
            "/run/opengl-driver/lib:${pkgs.lib.makeLibraryPath [
              pkgs.libGL
              pkgs.mesa
              pkgs.libgbm
              # winit probes both Wayland and X11 client libraries. Without
              # them it reports `NoWaylandLib` and opens no window.
              pkgs.wayland
              pkgs.libxkbcommon
              pkgs.libx11
              pkgs.libxcursor
              pkgs.libxrandr
              pkgs.libxi
              # libpam for the lock screen, so tests use the same one as the
              # package instead of the host's.
              pkgs.pam
              # libsane, which `domicile-scanner` loads.
              pkgs.sane-backends
            ]}:${pkgs.lib.makeLibraryPath engineRuntimeLibs}";
          shellHook = ''
            echo "domicile dev shell (full: +wayland +drm +gl)"
          '';
        };
      };
    };
}

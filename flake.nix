{
  description = "Domicile — a Wayland compositor whose renderer is a web engine";

  # Domicile's binary cache, filled for each commit `stable` moves to
  # (.github/workflows/nix-cache.yml), so `nix run` and configs pinned to
  # `stable` substitute Domicile instead of building it.
  nixConfig = {
    extra-substituters = [ "https://packages.domicile-desktop.com/nix" ];
    extra-trusted-public-keys = [ "packages.domicile-desktop.com-2:+TorPPTN/N/cgo1D2/+67rXvOw9VcJXx0Uw3kWaIAqo=" "packages.domicile-desktop.com-1:iAulr298MtC52WMi2GPI8bqPEvOXHoQtSRAGOo0ny90=" ];
  };

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    # Fetches the packages of a home-manager TS config from its `bun.nix`.
    bun2nix = {
      url = "github:nix-community/bun2nix?ref=2.1.2";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs = { self, nixpkgs, bun2nix }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs { inherit system; overlays = [ bunOverlay ]; };

      # The bun `package.json` asks for, ahead of nixpkgs'. The x86_64 build is
      # nixpkgs' choice of upstream zip. Drop this once nixpkgs ships it.
      # `distro/tests/nix-the-flake-ships-the-bun-package-json-asks-for.sh` checks
      # the version.
      bunOverlay = final: prev: {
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
      };

      # bun named `node`, so the tools whose scripts start `#!/usr/bin/env node`
      # (vite, tsc, next) run on bun. `patchShebangs` points them here.
      bunAsNode = pkgs.runCommand "bun-as-node" { } ''
        mkdir -p "$out/bin"
        ln -s ${pkgs.bun}/bin/bun "$out/bin/node"
      '';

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
        biome
        # For the engine release scripts (`platform/core/engine/scripts/update-engine-release.sh`,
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

      # Runtime libraries for the prebuilt Chromium engine
      # (`libdomicile_engine.so`).
      #
      # The compositor `dlopen`s the engine, so these must be on the loader
      # path of the shell the compositor runs in. Kept apart from `hostLibs`
      # because they track Chromium (`platform/core/engine/CHROMIUM_PIN`),
      # not Domicile.
      engineRuntimeLibs = with pkgs; [
        glib
        nss
        nspr
        dbus
        # Also provides `atk` and `at-spi2-atk`, which are aliases of it.
        at-spi2-core
        cups
        expat
        alsa-lib
        pango
        cairo
        gdk-pixbuf
        gtk3
        libdrm
        # libgbm.so.1, for GPU buffer allocation.
        libgbm
        # libinput.so.10, for trackpad input (`use_libinput = true`). Linked,
        # not `dlopen`ed, so `autoPatchelfHook` fails the build without it.
        libinput
        libxshmfence
        # libudev.so.1, to enumerate input and GPU devices. `udev` is an alias
        # of this package.
        systemd
        # X client libraries. Chromium picks its ozone platform at runtime, so
        # these must resolve even when it does not run on X.
        libxcomposite
        libxdamage
        libxext
        libxfixes
        libxrender
        libxtst
        libxcb
      ];

      # ── The engine CI built, as a package ───────────────────────────────
      #
      # `autoPatchelfHook` makes the generic-linux build start on NixOS.
      # `dontStrip` because stripping a large release binary gains nothing.
      # `autoPatchelfIgnoreMissingDeps` is unset so a missing library fails
      # the build, not the desktop.
      #
      # Uses the production build of this series when one exists, else the
      # checked build. See engine-pin.nix.
      engineRelease = import ./platform/core/engine/engine-pin.nix {
        checked = import ./platform/core/engine/engine-release.nix;
        official =
          let file = ./platform/core/engine/engine-official.nix;
          in if builtins.pathExists file then import file else null;
      };
      domicileEngine = pkgs.stdenv.mkDerivation {
        pname = "domicile-engine";
        version = builtins.substring 0 7 engineRelease.commit;

        src = pkgs.fetchurl { inherit (engineRelease) url hash; };

        nativeBuildInputs = [ pkgs.autoPatchelfHook pkgs.zstd pkgs.makeWrapper ];
        buildInputs = engineRuntimeLibs;
        dontStrip = true;

        # The tarball holds one directory: the engine, with `chrome` directly
        # inside. `DOMICILE_ENGINE` and `libexec/domicile/engine` point at it.
        unpackPhase = ''
          runHook preUnpack
          mkdir -p unpacked
          tar --use-compress-program=unzstd -xf "$src" -C unpacked
          cd unpacked/*
          runHook postUnpack
        '';

        installPhase = ''
          runHook preInstall
          mkdir -p "$out"
          cp -R . "$out/"
          runHook postInstall
        '';

        # Chromium `dlopen`s `libEGL.so.1` at run time, which
        # `autoPatchelfHook` cannot see. Without it on the path the GPU process
        # exits and the window stays white. It also `dlopen`s
        # `libpipewire-0.3.so.0` for a page's screen capture, and
        # `libpulse.so.0` for sound. Without libpulse the audio service falls
        # back to ALSA, which cannot open a cast's sound node by name, so a
        # page's `getDisplayMedia()` of a window or monitor with audio fails.
        # And it `dlopen`s `libvulkan.so.1` by name for
        # `--enable-features=Vulkan` and WebGPU. nixpkgs' loader finds NixOS
        # drivers in `/run/opengl-driver/share`; the engine's own does not.
        # Dawn also opens the `libvulkan.so.1` beside `chrome` directly, before
        # the library path, so that file is replaced with nixpkgs' loader too.
        #
        # A wrapper, not an rpath: chrome re-execs itself for its zygote and
        # renderers, and only environment variables reach those children.
        # `/run/opengl-driver/lib` comes first so NixOS uses the driver
        # matching its kernel; the nixpkgs libraries cover other hosts.
        #
        # GIO finds GSettings schemas through `XDG_DATA_DIRS`, and nixpkgs
        # installs them where host data dirs never look. Without them every
        # start logs a GLib-GIO-CRITICAL. Prefixed, so host dirs still follow.
        postFixup = ''
          ln -sf "${pkgs.vulkan-loader}/lib/libvulkan.so.1" "$out/libvulkan.so.1"
          mv "$out/chrome" "$out/.chrome-unwrapped"
          makeWrapper "$out/.chrome-unwrapped" "$out/chrome" \
            --prefix LD_LIBRARY_PATH : "/run/opengl-driver/lib:${
              pkgs.lib.makeLibraryPath [
                pkgs.libglvnd
                pkgs.mesa
                pkgs.libgbm
                pkgs.libGL
                pkgs.pipewire
                pkgs.libpulseaudio
                pkgs.vulkan-loader
              ]
            }" \
            --prefix XDG_DATA_DIRS : "${
              pkgs.lib.concatMapStringsSep ":" pkgs.glib.getSchemaDataDirPath [
                pkgs.gsettings-desktop-schemas
                pkgs.gtk3
              ]
            }"
        '';

        # Fail the build, not the desktop, if a release lacks a file consumers
        # look up by name.
        doInstallCheck = true;
        installCheckPhase = ''
          for needed in chrome libdomicile_engine.so; do
            [ -e "$out/$needed" ] || {
              echo "the published engine has no $needed" >&2
              exit 1
            }
          done
          # The spelling dictionaries, which the engine never downloads.
          ls "$out"/dictionaries/*.bdic >/dev/null 2>&1 || {
            echo "the published engine has no spelling dictionaries" >&2
            exit 1
          }
          # Run through the wrapper, as every caller does.
          "$out/chrome" --version
          # Check `chrome` is the wrapper. If the `mv` failed, the unwrapped
          # binary still passes `--version` but loses its GPU process at run
          # time.
          grep -q LD_LIBRARY_PATH "$out/chrome" || {
            echo "the engine's chrome is not wrapped, so it carries no GL path" >&2
            exit 1
          }
          # Check the wrapper carries libpulse, which the audio service needs
          # to open a cast's sound node.
          grep -q libpulseaudio "$out/chrome" || {
            echo "the engine's chrome carries no libpulse, so it plays and captures sound through ALSA" >&2
            exit 1
          }
          # Check the wrapper carries a Vulkan loader, which Chromium
          # `dlopen`s by name for `--enable-features=Vulkan` and WebGPU.
          grep -q vulkan-loader "$out/chrome" || {
            echo "the engine's chrome carries no Vulkan loader, so Vulkan and WebGPU get no adapter" >&2
            exit 1
          }
          # Check the loader beside chrome, which Dawn opens directly, is
          # nixpkgs' too.
          cmp -s "$out/libvulkan.so.1" "${pkgs.vulkan-loader}/lib/libvulkan.so.1" || {
            echo "Dawn's engine-local Vulkan loader is not nixpkgs' NixOS-aware one" >&2
            exit 1
          }
          # Check the wrapper adds compiled GSettings schemas.
          schemas=$(grep -o "[^:\"']*/share/gsettings-schemas/[^:\"']*" "$out/chrome" || true)
          [ -n "$schemas" ] || {
            echo "the engine's chrome carries no GSettings schemas" >&2
            exit 1
          }
          for dir in $schemas; do
            [ -e "$dir/glib-2.0/schemas/gschemas.compiled" ] || {
              echo "$dir has no compiled GSettings schemas" >&2
              exit 1
            }
          done
        '';

        meta = {
          description =
            "The patched Chromium domicile-compositor uses as its engine";
          # Chromium's license; see platform/core/engine/LICENSE.
          license = pkgs.lib.licenses.bsd3;
        };
      };

      # ── The three things a desktop is made of ───────────────────────────
      #
      # `domicile` starts a bridge, an engine and a compositor, and finds each
      # beside itself. These build them in the store so `nix run` starts a
      # desktop without building.

      # A shell's web page: only the renderer bundle. `build:vite`'s launcher,
      # main and preload bundles are for running a shell outside a browser.
      # Where shell `name` lives: manganese's is one of its packages.
      shellDir = name:
        if name == "manganese" then "shells/manganese/shell" else "shells/${name}";

      shellPage = name: pkgs.stdenv.mkDerivation {
        pname = "domicile-page-${name}";
        version = "0.0.0";
        src = self;
        nativeBuildInputs = [ pkgs.bun bunAsNode ];
        configurePhase = sharedShellConfigure;
        buildPhase = ''
          runHook preBuild
          node_modules/.bin/turbo build:vite \
            --filter "./${shellDir name}" --no-daemon
          runHook postBuild
        '';
        # `main_window` is the window name in the shell's `vite.config.ts`.
        installPhase = ''
          runHook preInstall
          cp -R "${shellDir name}/.vite/renderer/main_window" "$out"
          runHook postInstall
        '';
        # Fail the build if there is no entry module; at run time that shows
        # only as a blank screen.
        #
        # A shell is a module and Domicile writes the document.
        # `@domicile-desktop/sdk-vite` fixes the entry name
        # as `shell.js`. `domicile` accepts any module name, so this check and
        # `desktop` below are the only places that rely on it.
        doInstallCheck = true;
        installCheckPhase = ''
          [ -f "$out/shell.js" ] || {
            echo "${name} built no shell.js; it has:" >&2
            ls "$out" >&2
            exit 1
          }
        '';
      };

      # One of Domicile's own apps as an app module: its directory, which
      # `domicile-<name>` runs with `domicile open --app`. See
      # docs/architecture/APP-MODULES.md.
      appModule = name: pkgs.stdenv.mkDerivation {
        pname = "domicile-app-${name}";
        version = "0.0.0";
        src = self;
        nativeBuildInputs = [ pkgs.bun bunAsNode ];
        configurePhase = sharedShellConfigure;
        buildPhase = ''
          runHook preBuild
          node_modules/.bin/turbo build:vite \
            --filter "./apps/${name}" --no-daemon
          runHook postBuild
        '';
        installPhase = ''
          runHook preInstall
          cp -R "apps/${name}/.vite/app" "$out"
          runHook postInstall
        '';
        # `domicile open --app` would fail on a missing module.
        doInstallCheck = true;
        installCheckPhase = ''
          [ -f "$out/${name}.js" ] || {
            echo "${name} built no ${name}.js; it has:" >&2
            ls "$out" >&2
            exit 1
          }
        '';
      };

      # A launcher entry, `domicile-<id>.desktop`, for something Domicile
      # does: `distro/share/launcher/domicile-<id>.desktop` filled in, as
      # `distro/stage.sh` does. The icon is `<icon>` and the launcher's
      # preview `<preview>`, both SVGs.
      launcherFile = { id, icon, preview }: ''
        substitute ${./distro/share/launcher + "/domicile-${id}.desktop"} \
          "$out/share/applications/domicile-${id}.desktop" \
          --subst-var-by bin "$out/bin" \
          --subst-var-by icon ${icon} \
          --subst-var-by preview ${preview}
      '';

      # The built workspace a shell is built against: the builder's
      # `--domicile`, from which it resolves manganese and React. Laid out like
      # this repository, because that is the layout the builder reads. Holds
      # only what the builder, manganese and `electron-host` ship, as
      # `distro/stage.sh` does. `electron-host` runs from it too.
      shellWorkspace = pkgs.stdenv.mkDerivation {
        pname = "domicile-shell-workspace";
        version = "0.0.0";
        src = self;
        nativeBuildInputs = [ pkgs.bun bunAsNode pkgs.jq ];
        configurePhase = sharedShellConfigure;
        buildPhase = ''
          runHook preBuild
          node_modules/.bin/turbo run prepare build \
            --filter "@domicile-desktop/manganese..." --no-daemon
          runHook postBuild
        '';
        installPhase = ''
          runHook preInstall
          cp -a ${shellModules} "$out"
          chmod -R u+w "$out"
          bash ${shellWorkspaceScripts}/shell-workspace.sh files ${pkgs.bun}/bin/bun "$PWD" "$out"
          mapfile -t manifests < <(bash ${./distro/workspace-manifests.sh} ${pkgs.bun}/bin/bun "$out")
          bash distro/stamp-version.sh ${self.rev or self.dirtyRev} \
            "''${manifests[@]/#/$out/}"
          runHook postInstall
        '';
      };

      # The program `domicile` builds a shell with, from an entry or a
      # package. A script, because the builder is TypeScript run by bun.
      domicileBuilder = pkgs.writeShellScript "domicile-builder" ''
        exec ${pkgs.bun}/bin/bun ${shellWorkspace}/tools/builder/src/main.ts \
          --domicile ${shellWorkspace} "$@"
      '';

      # What runs an installed Electron app's main process on the desktop's
      # engine, for `domicile open --electron`. A script, because
      # `electron-host` is TypeScript run by bun.
      #
      # `PATH`, after the user's own: `wl-copy` and `wl-paste`, which the
      # app's `clipboard` runs (`platform/app-runtimes/electron/src/electron/clipboard.ts`),
      # and `xdg-mime` and `xdg-settings`, which its `app` asks for link
      # handlers (`platform/app-runtimes/electron/src/electron/app.ts`).
      domicileElectronHost = pkgs.writeShellScript "electron-host" ''
        export PATH="''${PATH:+$PATH:}${pkgs.lib.makeBinPath [ pkgs.wl-clipboard pkgs.xdg-utils ]}"
        exec ${pkgs.bun}/bin/bun ${shellWorkspace}/platform/app-runtimes/electron/src/main.ts "$@"
      '';

      # Loads graphics libraries as the compositor and the engine do, with
      # this flake's glibc. The NixOS module runs it on the system's driver.
      domicileGraphicsProbe = pkgs.writeCBin "domicile-graphics-probe"
        (builtins.readFile ./distro/graphics-probe.c);

      # Domicile, laid out so that `domicile` can find the rest of itself.
      #
      #   bin/domicile
      #   bin/domicile-compositor
      #   bin/domicile-open-url       what `BROWSER` names inside a desktop
      #   bin/domicile-xdg-open       what `xdg-open` is inside a desktop
      #   bin/domicile-xdg-email      what `xdg-email` is inside a desktop
      #   bin/domicile-history        opens the History app
      #   bin/domicile-settings       opens the Settings app
      #   bin/domicile-app-host       what Domicile's apps spawn for the
      #                               desktop's state
      #   bin/domicile-recorder       what the compositor records the
      #                               screen with
      #   libexec/domicile/engine     the Chromium tree, `chrome` inside it
      #   libexec/domicile/version    the version or channel, and the commit,
      #                               `--version` prints
      #   libexec/domicile/builder    builds a shell from an entry or a package
      #   libexec/domicile/electron-host
      #                               runs an Electron app's main process
      #   libexec/domicile/perfetto   what `domicile trace` records with
      #   libexec/domicile/graphics-probe
      #                               loads a graphics driver as the
      #                               compositor and the engine would
      #   libexec/domicile/shells/    Domicile's prebuilt shells, which
      #                               `@domicile-desktop/manganese` names,
      #                               and the splash
      #   libexec/domicile/app-modules/
      #                               Domicile's own app modules, which
      #                               `domicile-<name>` runs
      #   share/man/man1/             `domicile(1)` and a `domicile-<command>(1)`
      #                               for each command
      #   share/{bash-completion,zsh,fish,nushell}/
      #                               tab completion for each shell
      #   share/applications/         launcher entries for History,
      #                               Settings, Screenshot, Screen Record,
      #                               Shutdown, Reboot and Logout
      #
      # The binaries are copied, not symlinked. `domicile` finds its siblings
      # from `current_exe`, which resolves symlinks, so a symlink would point
      # into the Rust derivation where there is no `libexec`. The engine can
      # stay a symlink because nothing resolves its path.
      domicilePackage = pkgs.runCommand "domicile"
        {
          # The login session, `distro/share/domicile-session.desktop`. NixOS's
          # `sessionPackages` requires `providedSessions`.
          passthru.providedSessions = [ "domicile" ];
          meta = {
            description = "Run a Domicile desktop from a shell you built yourself";
            license = pkgs.lib.licenses.mit;
            mainProgram = "domicile";
            platforms = [ system ];
          };
        } ''
        mkdir -p "$out/bin" "$out/libexec/domicile"
        # What `domicile --version` prints first: the channel and the commit,
        # since the flake is never a release. `distro/stage.sh` writes
        # it the same way.
        ${pkgs.bash}/bin/bash ${./distro/version-file.sh} \
          ${self} ${self.rev or self.dirtyRev} > "$out/libexec/domicile/version"
        cp ${domicileBinaries}/bin/domicile "$out/bin/domicile"
        # `man domicile` and `man domicile-<command>`, from the same
        # definitions as `domicile --help`.
        "$out/bin/domicile" help --man "$out/share/man/man1"
        # Tab completion, where each shell looks: bash-completion, zsh's
        # site-functions, fish's vendor dir and nushell's vendor autoload
        # (from `XDG_DATA_DIRS`).
        ${pkgs.bash}/bin/bash ${./distro/install-completions.sh} \
          "$out/bin/domicile" "$out/share"
        cp ${domicileBinaries}/bin/domicile-compositor "$out/bin/domicile-compositor"
        # `BROWSER` inside a desktop. Copied for the same reason as above.
        cp ${domicileBinaries}/bin/domicile-open-url "$out/bin/domicile-open-url"
        # `xdg-open` and `xdg-email` inside a desktop, first on every app's
        # PATH.
        cp ${domicileBinaries}/bin/domicile-xdg-open "$out/bin/domicile-xdg-open"
        cp ${domicileBinaries}/bin/domicile-xdg-email "$out/bin/domicile-xdg-email"
        # Opens the History app. Copied for the same reason as above.
        cp ${domicileBinaries}/bin/domicile-history "$out/bin/domicile-history"
        # Opens the Settings app. Copied for the same reason.
        cp ${domicileBinaries}/bin/domicile-settings "$out/bin/domicile-settings"
        # The host Domicile's apps spawn, which asks the desktop over
        # `DOMICILE_SOCK`. Copied for the same reason.
        cp ${domicileBinaries}/bin/domicile-app-host "$out/bin/domicile-app-host"
        # The Miracast service, which D-Bus starts. Copied for the same
        # reason.
        cp ${domicileBinaries}/bin/domicile-miracast "$out/bin/domicile-miracast"
        mkdir -p "$out/share/dbus-1/services"
        substitute ${./distro/share/com.domicile_desktop.Miracast.service} \
          "$out/share/dbus-1/services/com.domicile_desktop.Miracast.service" \
          --subst-var-by bin "$out/bin"
        mkdir -p "$out/lib/systemd/user"
        substitute ${./distro/share/domicile-miracast.service} \
          "$out/lib/systemd/user/domicile-miracast.service" \
          --subst-var-by bin "$out/bin"
        # Records the screen for the compositor, which finds it beside
        # itself. Copied for the same reason.
        cp ${domicileBinaries}/bin/domicile-recorder "$out/bin/domicile-recorder"
        # The web link handler and the file making it the default.
        mkdir -p "$out/share/applications"
        substitute ${./distro/share/domicile-open-url.desktop} \
          "$out/share/applications/domicile-open-url.desktop" \
          --subst-var-by bin "$out/bin"
        cp ${./distro/share/domicile-mimeapps.list} \
          "$out/share/applications/domicile-mimeapps.list"
        ln -s ${domicileEngine} "$out/libexec/domicile/engine"
        # What `domicile trace` records the engine with.
        ln -s ${pkgs.perfetto} "$out/libexec/domicile/perfetto"
        cp ${domicileBuilder} "$out/libexec/domicile/builder"
        cp ${domicileElectronHost} "$out/libexec/domicile/electron-host"
        cp ${domicileGraphicsProbe}/bin/domicile-graphics-probe "$out/libexec/domicile/graphics-probe"
        mkdir -p "$out/libexec/domicile/shells"
        ln -s ${shellPage "manganese"} "$out/libexec/domicile/shells/manganese"
        ln -s ${shellPage "simple"} "$out/libexec/domicile/shells/simple"
        # What a desktop shows while it builds its shell on first start.
        ln -s ${shellPage "splash"} "$out/libexec/domicile/shells/splash"
        mkdir -p "$out/libexec/domicile/app-modules"
        ln -s ${appModule "settings"} "$out/libexec/domicile/app-modules/settings"
        ln -s ${appModule "history"} "$out/libexec/domicile/app-modules/history"
        # What the launcher offers of Domicile's own.
        ${launcherFile {
          id = "history";
          icon = ./apps/history/icons/history.svg;
          preview = ./apps/history/icons/history-preview.svg;
        }}
        ${launcherFile {
          id = "settings";
          icon = ./apps/settings/icons/settings.svg;
          preview = ./apps/settings/icons/settings-preview.svg;
        }}
        ${launcherFile {
          id = "screenshot";
          icon = ./distro/share/launcher/screenshot.svg;
          preview = ./distro/share/launcher/screenshot-preview.svg;
        }}
        ${launcherFile {
          id = "screen-record";
          icon = ./distro/share/launcher/screen-record.svg;
          preview = ./distro/share/launcher/screen-record-preview.svg;
        }}
        ${launcherFile {
          id = "shutdown";
          icon = ./distro/share/launcher/shutdown.svg;
          preview = ./distro/share/launcher/shutdown-preview.svg;
        }}
        ${launcherFile {
          id = "reboot";
          icon = ./distro/share/launcher/reboot.svg;
          preview = ./distro/share/launcher/reboot-preview.svg;
        }}
        ${launcherFile {
          id = "logout";
          icon = ./distro/share/launcher/logout.svg;
          preview = ./distro/share/launcher/logout-preview.svg;
        }}
        # Tells `xdg-desktop-portal` which interfaces Domicile implements. The
        # compositor owns the D-Bus name and sets the matching
        # `XDG_CURRENT_DESKTOP` on clients.
        mkdir -p "$out/share/xdg-desktop-portal/portals"
        cp ${./distro/share/domicile.portal} \
          "$out/share/xdg-desktop-portal/portals/domicile.portal"
        # Routes portal calls (xdg-desktop-portal >= 1.17): Domicile for
        # everything but `Secret`, which goes to the keyring.
        cp ${./distro/share/domicile-portals.conf} \
          "$out/share/xdg-desktop-portal/domicile-portals.conf"
        # The user target the login session starts. It binds
        # `graphical-session.target`, which the portal requires.
        mkdir -p "$out/lib/systemd/user"
        cp ${./distro/share/domicile-session.target} \
          "$out/lib/systemd/user/domicile-session.target"
        cp ${./distro/share/domicile-session-shutdown.target} \
          "$out/lib/systemd/user/domicile-session-shutdown.target"
        mkdir -p "$out/share/wayland-sessions"
        substitute ${./distro/share/domicile-session.desktop} \
          "$out/share/wayland-sessions/domicile.desktop" \
          --subst-var-by bin "$out/bin"
      '';

      # A desktop: `domicile` wrapped with a prebuilt shell module. The wrapper
      # `exec`s, so `current_exe` is still the copied binary above.
      #
      # `domicile` takes the module file, not its directory. `shellPage`'s
      # install check guarantees `shell.js` exists.
      #
      # Adds kitty to `PATH` because `simple` binds Alt+Return to
      # `domicile.spawn(["kitty"])`. `--suffix`, so a user's own kitty wins.
      # `manganese` binds no terminal.
      desktop = { name, description }:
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
          # `--add-flags` puts the page first. That is fine here because this
          # binary has no subcommands; the home-manager module's `domicile`
          # does, so it appends the shell instead.
          makeWrapper ${domicilePackage}/bin/domicile "$out/bin/${name}" \
            --add-flags ${shellPage name}/shell.js \
            --suffix PATH : ${pkgs.lib.makeBinPath [ pkgs.kitty ]}
        '';

      # ── What a user installs ────────────────────────────────────────────
      #
      # - `.#manganese`, `.#simple`: Domicile with one of this repository's
      #   shells.
      # - `.#domicile`: Domicile alone; takes the path to a built shell.
      #
      # There is no default package because the flake cannot pick a desktop
      # for you. The default `nix run` app is `domicile`, which takes a shell.

      # Every crate in the cargo workspace, by its directory.
      rustCrates = (builtins.fromTOML (builtins.readFile ./Cargo.toml)).workspace.members;

      # What cargo reads: the workspace, and the engine's headers, which
      # `domicile-compositor`'s build script generates its side of the ABI
      # from (`domicile_engine_abi::HEADERS`).
      rustSource = pkgs.lib.fileset.toSource {
        root = ./.;
        fileset = pkgs.lib.fileset.unions
          ([
            ./Cargo.toml
            ./Cargo.lock
            ./platform/core/engine/src/components/domicile/engine/domicile_engine.h
            ./platform/core/engine/src/components/domicile/engine/domicile_engine_spike.h
          ]
          ++ map (dir: ./. + "/${dir}") rustCrates);
      };

      # The relay that passes web agents' connections to desks
      # (platform/agents/relay). It runs on a server, not a desk.
      domicileRelay = pkgs.rustPlatform.buildRustPackage {
        pname = "domicile-relay";
        version = "0.0.0";
        src = rustSource;
        cargoLock = {
          lockFile = ./Cargo.lock;
          outputHashes."smithay-0.7.0" = "sha256-QvfEf/HKPVwPa/mwZfx8BRc+6qSAIXzEYKwcYI0miBU=";
        };
        cargoBuildFlags = [ "-p" "domicile-relay" "--bin" "domicile-relay" ];
        doCheck = false;
        meta.mainProgram = "domicile-relay";
      };

      # The Rust binaries. Not an output: `domicile-compositor` is only started
      # by `domicile`, and `domicile` must be installed in `domicilePackage`'s
      # layout to find its siblings.
      domicileBinaries = pkgs.rustPlatform.buildRustPackage {
        pname = "domicile-binaries";
        version = "0.0.0";
        # Include everything cargo can reach, not only `.rs` files:
        # `include_str!` reads shaders. A narrower filter breaks with only "file
        # missing".
        src = rustSource;
        cargoLock = {
          lockFile = ./Cargo.lock;
          # The Smithay fork `[patch.crates-io]` in `Cargo.toml` names. Update
          # with its `rev`, and drop with it.
          outputHashes."smithay-0.7.0" = "sha256-QvfEf/HKPVwPa/mwZfx8BRc+6qSAIXzEYKwcYI0miBU=";
        };

        nativeBuildInputs = [
          pkgs.pkg-config
          pkgs.makeWrapper
          # libclang, for the `pipewire` crate's bindings and the engine's
          # (`domicile-compositor`'s build script).
          pkgs.rustPlatform.bindgenHook
        ];
        # libxkbcommon and libpipewire are linked. Smithay's winit and EGL code
        # probes for the rest at build time; `postFixup` makes them loadable at
        # run time.
        # GStreamer is linked by `domicile-recorder`.
        buildInputs = with pkgs; [ libxkbcommon wayland libGL libgbm pipewire gst_all_1.gstreamer ];

        # `domicile-compositor` and `domicile-recorder` must be named because
        # `default-members` omits them. Binaries are named too, so the
        # test-only `test-client` binary is not installed.
        cargoBuildFlags = [
          "-p" "domicile-compositor" "--bin" "domicile-compositor"
          "-p" "domicile-recorder" "--bin" "domicile-recorder"
          "-p" "domicile-launch" "--bin" "domicile" "--bin" "domicile-open-url" "--bin" "domicile-xdg-open" "--bin" "domicile-xdg-email" "--bin" "domicile-history" "--bin" "domicile-settings"
          "-p" "domicile-app-host" "--bin" "domicile-app-host"
          "-p" "domicile-miracast" "--bin" "domicile-miracast"
        ];

        # CI's `cargo-test` job runs the tests on every push; repeating them
        # per install only costs time.
        doCheck = false;

        # Add `dlopen`ed libraries to the rpath: libEGL for dmabuf import, the
        # Wayland and X11 client libraries winit probes, and libpam for the
        # lock screen. `/run/opengl-driver/lib` comes first so NixOS uses the
        # EGL matching its kernel driver.
        #
        # - `DOMICILE_PNP_IDS`: hwdata's EDID vendor table. Read at run time,
        #   not vendored, because it is GPL-2+.
        # - `PATH`, after the user's own: PulseAudio's `pactl` and `parec`,
        #   which the shell's mixer spawns (PipeWire systems may have none),
        #   and `curl`, which shells spawn to fetch bookmark icons
        #   (`@domicile-desktop/system-apps/curl`) and check for a captive
        #   portal (`@domicile-desktop/system-network/portal`), and `ip`, for
        #   the network panel's addresses
        #   (`@domicile-desktop/system-network/interfaces`).
        #
        # `--set-default` and `--suffix` so a user's own value wins.
        postFixup = ''
          patchelf --add-rpath "${pkgs.lib.makeLibraryPath (with pkgs; [
            libGL mesa libgbm wayland libxkbcommon
            libx11 libxcursor libxrandr libxi
            pam
          ])}" "$out/bin/domicile-compositor"
          wrapProgram "$out/bin/domicile-compositor" \
            --prefix LD_LIBRARY_PATH : "/run/opengl-driver/lib" \
            --set-default DOMICILE_PNP_IDS "${pkgs.hwdata}/share/hwdata/pnp.ids" \
            --suffix PATH : "${pkgs.lib.makeBinPath [ pkgs.pulseaudio pkgs.curl pkgs.iproute2 ]}"
          # `gst-launch-1.0` and the plugins a Miracast cast's pipeline uses
          # (`platform/media/miracast/src/stream.rs`).
          wrapProgram "$out/bin/domicile-miracast" \
            --suffix PATH : "${pkgs.lib.makeBinPath [ pkgs.gst_all_1.gstreamer ]}" \
            --set-default GST_PLUGIN_SYSTEM_PATH_1_0 "${pkgs.lib.makeSearchPathOutput "lib" "lib/gstreamer-1.0" (with pkgs.gst_all_1; [
              gstreamer gst-plugins-base gst-plugins-good gst-plugins-bad gst-plugins-ugly gst-libav pkgs.pipewire
            ])}"
          # The plugins the recorder's pipeline names: `pipewiresrc`, VA-API
          # and VP8, Opus and WebM.
          wrapProgram "$out/bin/domicile-recorder" \
            --prefix GST_PLUGIN_SYSTEM_PATH_1_0 : "${pkgs.lib.makeSearchPath "lib/gstreamer-1.0" (with pkgs; [
              gst_all_1.gstreamer.out gst_all_1.gst-plugins-base gst_all_1.gst-plugins-good gst_all_1.gst-plugins-bad pipewire
            ])}"
        '';
      };

      # `test-client`, for the VM tests that need a window which
      # prints every event it gets. Not installed by any desktop.
      testClient = domicileBinaries.overrideAttrs {
        pname = "test-client";
        cargoBuildFlags = [ "-p" "domicile-compositor" "--bin" "test-client" ];
        postFixup = "";
      };

      # The workspace's manifests and lockfile: all `bun install` reads, so
      # editing source does not refetch the modules.
      workspaceManifests = pkgs.lib.fileset.toSource {
        root = ./.;
        fileset = pkgs.lib.fileset.unions ([ ./package.json ./bun.lock ./bunfig.toml ]
          ++ map (dir: dir + "/package.json") workspaceDirs);
      };

      # The directories the root `package.json`'s `workspaces` globs name that
      # hold a package. A `*` stands for one directory, as in bun.
      workspaceDirs =
        let
          expand = dir: segments:
            if segments == [ ] then [ dir ]
            else
              let
                segment = builtins.head segments;
                rest = builtins.tail segments;
                children = builtins.attrNames (pkgs.lib.filterAttrs
                  (_: type: type == "directory") (builtins.readDir dir));
              in
              if segment == "*" then
                pkgs.lib.concatMap (child: expand (dir + "/${child}") rest) children
              else if builtins.pathExists (dir + "/${segment}") then
                expand (dir + "/${segment}") rest
              else [ ];
        in
        builtins.filter (dir: builtins.pathExists (dir + "/package.json"))
          (pkgs.lib.concatMap (glob: expand ./. (pkgs.lib.splitString "/" glob))
            (builtins.fromJSON (builtins.readFile ./package.json)).workspaces);

      # Everything `bun install` fetches, as one fixed-output derivation.
      # Install scripts are skipped so the result is reproducible.
      #
      # Update `outputHash` whenever `bun.lock` changes (renovate-fixup.sh does
      # on Renovate's pull requests). A stale hash
      # fails only on a store that has not built this path before; elsewhere
      # nix silently reuses the old modules. CI
      # (`.github/workflows/nix-build.yml`) builds on a cold store and
      # catches it.
      nodeModules = pkgs.stdenv.mkDerivation {
        pname = "domicile-node-modules";
        version = "0.0.0";
        src = workspaceManifests;
        nativeBuildInputs = [ pkgs.bun ];
        dontConfigure = true;
        buildPhase = ''
          runHook preBuild
          export HOME="$TMPDIR"
          bun install --frozen-lockfile --ignore-scripts --no-progress
          runHook postBuild
        '';
        # Copy every `node_modules`, root and per package, at its original
        # depth. Some tools (`panda`, `tsc`) live only in per-package trees,
        # and the relative symlinks inside resolve only at the same depth.
        installPhase = ''
          runHook preInstall
          rm -rf node_modules/.cache
          # Keep the output hash stable. `bun install` sometimes links an
          # extra `.bin` entry inside its internal store (about one run in
          # six). Nothing uses those directories, so drop them.
          find node_modules/.bun -mindepth 3 -maxdepth 3 \
            -type d -path '*/node_modules/.bin' -exec rm -rf {} +
          mkdir -p "$out"
          cp -a node_modules "$out/node_modules"
          find . -path ./node_modules -prune -o -type d -name node_modules -prune -print |
            while IFS= read -r tree; do
              mkdir -p "$out/$(dirname "$tree")"
              cp -a "$tree" "$out/$tree"
            done
          runHook postInstall
        '';
        dontFixup = true;
        outputHashMode = "recursive";
        outputHashAlgo = "sha256";
        outputHash = "sha256-ZYRWo1Ph69zrX56vX7QiILW4fxjxHn7XEb73zcKRYPw=";
      };

      # `distro/shell-workspace.sh` and the script it lists manifests with.
      shellWorkspaceScripts = pkgs.lib.fileset.toSource {
        root = ./distro;
        fileset = pkgs.lib.fileset.unions [
          ./distro/shell-workspace.sh
          ./distro/workspace-manifests.sh
        ];
      };

      # The production modules `shellWorkspace` ships, from
      # `distro/shell-workspace.sh modules`. A fixed-output derivation like
      # `nodeModules`, and its `outputHash` goes stale with the same changes.
      shellModules = pkgs.stdenv.mkDerivation {
        pname = "domicile-shell-modules";
        version = "0.0.0";
        src = workspaceManifests;
        nativeBuildInputs = [ pkgs.bun ];
        dontConfigure = true;
        dontBuild = true;
        installPhase = ''
          runHook preInstall
          export HOME="$TMPDIR"
          bash ${shellWorkspaceScripts}/shell-workspace.sh modules ${pkgs.bun}/bin/bun "$PWD" "$out"
          rm -rf "$out/node_modules/.cache"
          # As in `nodeModules`.
          find "$out/node_modules/.bun" -mindepth 3 -maxdepth 3 \
            -type d -path '*/node_modules/.bin' -exec rm -rf {} +
          runHook postInstall
        '';
        dontFixup = true;
        outputHashMode = "recursive";
        outputHashAlgo = "sha256";
        outputHash = "sha256-FRWJ7ZH7clLcrD9IpzynOR8HmpZ/X0h0mUCn83baUhQ=";
      };


      # Prepares a workspace build to run turbo: writable modules, patched
      # shebangs and turbo's writable directories. Shared by every derivation
      # that builds the workspace.
      sharedShellConfigure = ''
            runHook preConfigure
            cp -a "${nodeModules}/node_modules" node_modules
            mapfile -t trees < <(cd "${nodeModules}" &&
              find . -path ./node_modules -prune -o -type d -name node_modules -prune -print)
            for tree in "''${trees[@]}"; do
              cp -a "${nodeModules}/$tree" "$tree"
            done
            chmod -R u+w node_modules "''${trees[@]}"
            # The sandbox has no `/usr/bin/env`, so `#!/usr/bin/env node`
            # shims fail with `bad interpreter`. Point them at `bunAsNode`.
            patchShebangs node_modules "''${trees[@]}"
            export HOME="$TMPDIR"
            # Stops `//#build:install-modules` from running `bun install`;
            # there is no network, and the modules are already in place.
            export CI=1
            # turbo writes a cache and telemetry state; only $TMPDIR is
            # writable.
            export TURBO_CACHE_DIR="$TMPDIR/turbo"
            export TURBO_TELEMETRY_DISABLED=1
            runHook postConfigure
          '';

      # The desktops this repository ships, shared by `packages` and `apps`.
      desktops = {
        manganese = desktop {
          name = "manganese";
          description = "The Domicile desktop: tabbed windows, a launcher, and a settings surface";
        };
        simple = desktop {
          name = "simple";
          description = "The smallest Domicile desktop: floating windows on the Alt key, Alt+Enter for a terminal";
        };
      };

      # examples/shells/dioxus built: `shell.js` and the wasm it loads. Run it
      # with `domicile <out>/shell.js`. It is its own cargo workspace, so
      # Dioxus stays out of Domicile's Cargo.lock. wasm-bindgen-cli must match
      # the `wasm-bindgen` version its Cargo.toml pins.
      dioxusShellExample = pkgs.rustPlatform.buildRustPackage {
        pname = "dioxus-shell-example";
        version = "0.1.0";
        src = ./examples/shells/dioxus;
        cargoLock.lockFile = ./examples/shells/dioxus/Cargo.lock;
        nativeBuildInputs = [ pkgs.lld pkgs.wasm-bindgen-cli_0_2_127 ];
        buildPhase = ''
          runHook preBuild
          cargo build --release --offline --target wasm32-unknown-unknown
          runHook postBuild
        '';
        installPhase = ''
          runHook preInstall
          wasm-bindgen --target web --no-typescript --out-dir $out/pkg \
            target/wasm32-unknown-unknown/release/dioxus_shell.wasm
          cp shell.js $out/
          runHook postInstall
        '';
        doCheck = false;
        meta.description = "The quickstart shell in Rust with Dioxus, compiled to WebAssembly";
      };

      # Domicile running examples/shells/dioxus, for `nix run`. Inside a
      # desktop it opens nested.
      dioxusShellDesktop = pkgs.runCommand "dioxus-shell-example"
        {
          nativeBuildInputs = [ pkgs.makeWrapper ];
          meta = {
            inherit (dioxusShellExample.meta) description;
            license = pkgs.lib.licenses.mit;
            mainProgram = "dioxus-shell-example";
            platforms = [ system ];
          };
        } ''
        makeWrapper ${domicilePackage}/bin/domicile "$out/bin/dioxus-shell-example" \
          --add-flags ${dioxusShellExample}/shell.js \
          --suffix PATH : ${pkgs.lib.makeBinPath [ pkgs.kitty ]}
      '';

      # The desktops as `nix run` apps.
      domicileApps = pkgs.lib.mapAttrs
        (name: package: {
          type = "app";
          program = pkgs.lib.getExe package;
          meta.description = package.meta.description;
        })
        desktops;
    in
    {
      # Home-manager module for configuring Domicile alongside the rest of a
      # user's environment.
      #
      # Not per-system: the module reads `pkgs` from the importing
      # configuration. It gets this flake's `packages` as the default package,
      # which users can override.
      #
      # The login session and the lock screen's PAM service are machine
      # settings, so they live in `nixosModules`.
      homeManagerModules = rec {
        domicile = import ./distro/nix/home-manager.nix {
          domicilePackages = self.packages.${system};
          bun2nix = bun2nix.packages.${system}.default;
        };
        # `default` for `imports = [domicile.homeManagerModules.default]`;
        # `domicile` for configurations that import several flakes' modules.
        default = domicile;
      };

      # NixOS module for the machine-level settings.
      nixosModules = rec {
        domicile = import ./distro/nix/nixos.nix {
          domicilePackages = self.packages.${system};
        };
        default = domicile;
      };

      # No `default`: the flake cannot choose a desktop for you.
      packages.${system} = desktops // {
        # Domicile alone, for users with their own shell.
        domicile = domicilePackage;
        # The engine alone, for setting `DOMICILE_ENGINE` yourself.
        engine = domicileEngine;
        # The shell builder on its own, for `DOMICILE_BUILDER`.
        builder = domicileBuilder;
        # Domicile running examples/shells/dioxus, a shell written in Rust.
        dioxus-shell-example = dioxusShellDesktop;
        # The relay for agents on the web, for a server.
        relay = domicileRelay;
        # The fixed-output `bun install`s, so renovate-fixup.sh can read their
        # hashes after a lockfile change.
        node-modules = nodeModules;
        shell-modules = shellModules;
        # A Wayland client that prints every event it gets, for the VM tests
        # in packages' `tests/vm/`.
        test-client = testClient;
      };

      # The nixpkgs this flake builds with, so scripts take tools such as
      # `.#bun` from the same set.
      # `benchmarks`: Domicile against other desktops in identical VMs, run by
      # hand from benchmarks.yml. See tools/benchmarks/README.md.
      legacyPackages.${system} = pkgs // {
        benchmarks = import ./tools/benchmarks/desktops.nix { inherit pkgs nixpkgs system self; };
      };

      # `nix run` offers running a desktop and claiming a new npm package.
      # Checks, e2e scripts and measurements need a checkout; run them with
      # `bun run check` or their package's turbo task.

      # `nix flake check` evaluates the two modules, which nothing else does.
      #
      # `distro/tests/test-the-home-manager-module-agrees.sh` checks option names
      # against the Rust schema without nix. These checks cover types,
      # defaults and the generated config JSON.
      #
      # The home-manager check stubs the few options the module sets outside
      # its namespace, instead of adding home-manager as an input and its
      # closure to every check. `xdg.mimeApps` is left out so that setting it
      # is an evaluation error.
      checks.${system} =
        let
          # The home-manager options the modules here set, for checks that
          # evaluate a home module without home-manager.
          homeManagerStub = { lib, ... }: {
            options = {
              home.packages = lib.mkOption {
                type = lib.types.listOf lib.types.package;
                default = [ ];
              };
              xdg.configFile = lib.mkOption {
                type = lib.types.attrsOf (lib.types.submodule {
                  options.source = pkgs.lib.mkOption { type = pkgs.lib.types.path; };
                });
                default = { };
              };
              # Where a removed option names its replacement.
              assertions = lib.mkOption {
                type = lib.types.listOf lib.types.unspecified;
                default = [ ];
              };
              warnings = lib.mkOption {
                type = lib.types.listOf lib.types.str;
                default = [ ];
              };
              xdg.portal.extraPortals = lib.mkOption {
                type = lib.types.listOf lib.types.package;
                default = [ ];
              };
              xdg.portal.configPackages = lib.mkOption {
                type = lib.types.listOf lib.types.package;
                default = [ ];
              };
              xdg.desktopEntries = lib.mkOption {
                type = lib.types.attrsOf lib.types.attrs;
                default = { };
              };
            };
          };
        in
        {
        # The Rust example shell still builds.
        dioxus-shell-example = dioxusShellExample;

        home-manager-module =
          let
            stub = homeManagerStub;
            # A config using each part of the schema: a rotated monitor at a
            # fractional scale, a disabled one, a described display and a
            # keyboard.
            desk = { ... }: {
              programs.domicile = {
                enable = true;
                shell = "${desktops.simple}/shell.js";
                settings = {
                  input.keyboard = {
                    xkb_layout = "us";
                    xkb_variant = "dvp";
                    xkb_options = [ "caps:escape" ];
                  };
                  input.touchpad = {
                    natural_scroll = true;
                    click_method = "clickfinger";
                    scroll_method = "two_finger";
                    scroll_acceleration = false;
                    disable_while_typing = "libinput";
                  };
                  input.mouse = {
                    accel_profile = "flat";
                    speed = -0.25;
                    scroll_factor = 1.5;
                  };
                  output = {
                    max_scale = 2;
                    displays = [{
                      name = "nested";
                      position = [ 0 0 ];
                      size = [ 1920 1080 ];
                      scale = 1;
                    }];
                    profiles = [{
                      name = "desk";
                      displays = [
                        { display = "drm-1"; enabled = false; }
                        {
                          display = "DEL DELL U3219Q 2ZLS413";
                          mode = [ 3840 2160 ];
                          position = [ 0 0 ];
                          scale = 1.2;
                          transform = "rotate-270";
                        }
                      ];
                    }];
                  };
                };
              };
            };
            evaluated = pkgs.lib.evalModules {
              modules = [ stub self.homeManagerModules.domicile desk ];
              specialArgs = { inherit pkgs; };
            };
            written = evaluated.config.xdg.configFile."domicile/domicile.json".source;

            # The module with settings of its own on top of `desk`.
            deskWith = settings: pkgs.lib.evalModules {
              modules = [ stub self.homeManagerModules.domicile desk { programs.domicile.settings = settings; } ];
              specialArgs = { inherit pkgs; };
            };

            # A removed setting fails an assertion that says where it went.
            removedSettingSaysWhere = pkgs.lib.any
              (each: !each.assertion && pkgs.lib.hasInfix "manganese" each.message)
              (deskWith { applications.omit = [ "*" ]; }).config.assertions;

            # A config the compositor refuses fails to build, so it never
            # reaches a desk. Its log is the compositor's reason.
            refused = pkgs.testers.testBuildFailure
              (deskWith { no_such_section = { }; }).config.xdg.configFile."domicile/domicile.json".source;

            # A web app whose address holds characters an `Exec` line must
            # quote or escape.
            withApp = pkgs.lib.evalModules {
              modules = [
                stub
                self.homeManagerModules.domicile
                desk
                {
                  programs.domicile.webApps.Music = {
                    url = "https://music.example/play?list=a%20b&shuffle$1#top";
                    icon = "music";
                  };
                }
              ];
              specialArgs = { inherit pkgs; };
            };
            # The module with `distro/nix/test-ts-config`, a TS config that
            # imports a package from npm, as its config directory.
            fromDirectory = directory: pkgs.lib.evalModules {
              modules = [
                stub
                self.homeManagerModules.domicile
                {
                  programs.domicile = {
                    enable = true;
                    configDirectory = directory;
                    settings.idle.lock_after_seconds = 900;
                  };
                }
              ];
              specialArgs = { inherit pkgs; };
            };
            fromTs = (fromDirectory ./distro/nix/test-ts-config).config;
            # A directory with no `domicile.{ts,tsx,js,mjs}` fails evaluation.
            withoutModule = builtins.tryEval
              (fromDirectory ./distro/share/launcher).config.programs.domicile.shell;

            appEntry = withApp.config.xdg.desktopEntries.Music;
            # Built as home-manager builds it, so `desktop-file-validate` runs.
            appFile = pkgs.makeDesktopItem {
              name = "Music";
              desktopName = appEntry.name;
              inherit (appEntry) exec icon;
            };

            # The same module with a `domicile` that prints its arguments, to
            # test the wrapper's command lines. The real binary needs a
            # compositor, which the sandbox lacks.
            sawArgs = pkgs.lib.evalModules {
              modules = [
                stub
                self.homeManagerModules.domicile
                desk
                { programs.domicile.package = pkgs.writeShellScriptBin "domicile" ''printf '%s\n' "$@"''; }
              ];
              specialArgs = { inherit pkgs; };
            };
          in
          pkgs.runCommand "home-manager-module-evaluates" { nativeBuildInputs = [ pkgs.jq ]; } ''
            # Assert values at their keys with `jq`, independent of how
            # `pkgs.formats.json` formats the file.
            cp ${written} config.json
            expect() {
              jq -e "$1" config.json >/dev/null || {
                echo "the module did not write: $1" >&2
                echo "--- what it wrote ---" >&2
                cat config.json >&2
                exit 1
              }
            }
            expect '.input.keyboard.xkb_variant == "dvp"'
            expect '.input.keyboard.xkb_options == ["caps:escape"]'
            expect '.input.touchpad | .natural_scroll == true and .click_method == "clickfinger"'
            expect '.input.touchpad | .scroll_method == "two_finger" and .scroll_acceleration == false'
            expect '.input.touchpad | .disable_while_typing == "libinput" and .typing_pause_ms == 200 and .typing_repeat_pause_ms == 500'
            expect '.input.touchpad | .tap == true and .tap_drag == true and .drag_lock == false'
            expect '.input.touchpad | .tap_button_map == "lrm" and .typing_repeat_pause_ms == 500'
            expect '.input.mouse | .accel_profile == "flat" and .speed == -0.25 and .scroll_factor == 1.5'
            expect '.input.mouse | .natural_scroll == false and .middle_emulation == false'
            expect '.output.max_scale == 2'
            expect '.output.profiles[0].name == "desk"'
            expect '.output.profiles[0].displays[0] | .display == "drm-1" and .enabled == false'
            expect '.output.profiles[0].displays[1] | .scale == 1.2 and .transform == "rotate-270"'
            # The shell is also written to the config, so the login session,
            # which runs `domicile` without the wrapper, uses it too.
            expect '.shell == "${desktops.simple}/shell.js"'

            # No nulls: `domicile` rejects a null for most keys, and one bad
            # key rejects the whole file. The desk sets `mode` on only one
            # display, so this checks that `withoutNulls` recurses into lists.
            expect '[.. | select(. == null)] | length == 0'

            # A mode that is set reaches the file.
            expect '.output.profiles[0].displays[1].mode == [3840, 2160]'

            grep -qF 'unknown field `no_such_section`' ${refused}/testBuildFailure.log || {
              echo "a config domicile refuses did not fail to build over it:" >&2
              cat ${refused}/testBuildFailure.log >&2
              exit 1
            }

            [ ${pkgs.lib.boolToString removedSettingSaysWhere} = true ] || {
              echo "setting programs.domicile.settings.applications fails no assertion naming manganese" >&2
              exit 1
            }

            # Check the arguments the wrapped `domicile` receives. The shell
            # must go last, because a subcommand is recognized only as the
            # first argument.
            domicile=${sawArgs.config.programs.domicile.finalPackage}/bin/domicile

            saw() { # what was typed -> what reached the binary
              want="$1"; shift
              got="$("$domicile" "$@" | tr '\n' ' ')"
              [ "$got" = "$want " ] || {
                echo "domicile $* reached the binary as: $got" >&2
                echo "and it should have been: $want" >&2
                exit 1
              }
            }

            # No arguments: the configured shell.
            saw "${desktops.simple}/shell.js"
            # A subcommand passes through unchanged.
            saw "which-shell" which-shell
            # `load-shell`'s argument is not a shell to run, so nothing is
            # appended.
            saw "load-shell ./other.js" load-shell ./other.js
            # An explicit shell overrides the configured one.
            saw "./other.js" ./other.js
            # `--config`'s path is not a shell, so the configured shell is
            # still appended.
            saw "--config /tmp/x ${desktops.simple}/shell.js" --config /tmp/x

            # `open` takes an address, so nothing is appended.
            saw "open https://example.com" open https://example.com
            # Nor to `screenshot`'s file or `check-config`'s config.
            saw "screenshot shot.png" screenshot shot.png
            saw "check-config domicile.json" check-config domicile.json

            # The default-browser file ships in Domicile's `share`, which
            # `domicile` puts first in `XDG_DATA_DIRS`. The module must not
            # write one into the home.
            [ ${pkgs.lib.boolToString (evaluated.config.xdg.configFile ? "domicile-mimeapps.list")} = false ] || {
              echo "the module still writes domicile-mimeapps.list into the home" >&2
              exit 1
            }
            mimeapps=${domicilePackage}/share/applications/domicile-mimeapps.list
            for line in \
              '[Default Applications]' \
              'text/html=domicile-open-url.desktop' \
              'x-scheme-handler/http=domicile-open-url.desktop' \
              'x-scheme-handler/https=domicile-open-url.desktop'
            do
              grep -qxF "$line" "$mimeapps" || {
                echo "domicile's own domicile-mimeapps.list is missing: $line" >&2
                cat "$mimeapps" >&2
                exit 1
              }
            done

            # The module adds Domicile's portal backend and its
            # `domicile-portals.conf` to `xdg.portal` without enabling
            # portals, and offers no gtk backend.
            [ ${pkgs.lib.boolToString (pkgs.lib.elem pkgs.xdg-desktop-portal-gtk evaluated.config.xdg.portal.extraPortals)} = false ] || {
              echo "xdg.portal.extraPortals still offers xdg-desktop-portal-gtk" >&2
              exit 1
            }
            ${pkgs.lib.concatMapStrings ({ option, package }: ''
              [ ${pkgs.lib.boolToString (pkgs.lib.elem package evaluated.config.xdg.portal.${option})} = true ] || {
                echo "xdg.portal.${option} does not hold ${package.name}" >&2
                exit 1
              }
            '') [
              { option = "extraPortals"; package = evaluated.config.programs.domicile.finalPackage; }
              { option = "configPackages"; package = evaluated.config.programs.domicile.finalPackage; }
            ]}

            # A web app's entry opens its address in an app window. The
            # address is quoted, `$` escaped and `%` doubled, as the desktop
            # entry spec asks.
            [ ${pkgs.lib.escapeShellArg appEntry.exec} = ${pkgs.lib.escapeShellArg ''${domicilePackage}/bin/domicile open --app "https://music.example/play?list=a%%20b&shuffle\\$1#top"''} ] || {
              echo "the Music web app's Exec is: "${pkgs.lib.escapeShellArg appEntry.exec} >&2
              exit 1
            }
            [ ${pkgs.lib.escapeShellArg "${appEntry.name} ${appEntry.icon}"} = "Music music" ] || {
              echo "the Music web app's entry has the wrong Name or Icon" >&2
              exit 1
            }
            test -e ${appFile}/share/applications/Music.desktop

            # A TS config's exports are written over `settings`, so the
            # module's defaults do not replace them. Its `Shell` is built
            # and becomes the shell.
            cp -f ${fromTs.xdg.configFile."domicile/domicile.json".source} config.json
            expect '.idle.blank_after_seconds == 600'
            expect '.idle.lock_after_seconds == 900'
            expect '.input.keyboard.xkb_layout == "de"'
            expect '.shell == "${fromTs.programs.domicile.shell}"'
            grep -qF 'a desktop from a TS config' ${fromTs.programs.domicile.shell} || {
              echo "the TS config's Shell did not build into ${fromTs.programs.domicile.shell}" >&2
              exit 1
            }
            [ ${pkgs.lib.boolToString withoutModule.success} = false ] || {
              echo "a config directory without a config module evaluated" >&2
              exit 1
            }

            touch "$out"
          '';

        # `distro/nix/removed-settings.nix` on its own, with paths the real
        # module does not list: one at the top, one in a section, one in a
        # list's elements.
        removed-settings =
          let
            lib = pkgs.lib;
            removed = import ./distro/nix/removed-settings.nix { inherit lib; } {
              gone = "top note";
              "section.gone" = "section note";
              "items[].gone" = "item note";
            };
            evaluate = settings: (lib.evalModules {
              modules = [
                ({ config, ... }: {
                  options.assertions = lib.mkOption { type = lib.types.listOf lib.types.unspecified; };
                  options.settings = lib.mkOption {
                    type = lib.types.submodule {
                      freeformType = (pkgs.formats.json { }).type;
                      options = lib.recursiveUpdate {
                        section.kept = lib.mkOption { default = 1; };
                        items = lib.mkOption {
                          type = lib.types.listOf (lib.types.submodule {
                            options = lib.recursiveUpdate
                              { kept = lib.mkOption { default = 1; }; }
                              (removed.optionsUnder "items[]");
                          });
                          default = [ ];
                        };
                      } (removed.optionsUnder "");
                    };
                    default = { };
                  };
                  config.assertions = removed.assertions config.settings;
                })
                { inherit settings; }
              ];
            }).config;
            # The notes of the assertions that fail.
            failing = settings: map (each: each.message)
              (lib.filter (each: !each.assertion) (evaluate settings).assertions);
            expect = what: holds: lib.optionalString (!holds) "echo ${lib.escapeShellArg "removed-settings: ${what}"} >&2; exit 1\n";
            unset = evaluate { items = [ { } ]; };
          in
          pkgs.runCommandLocal "removed-settings" { } ''
            ${expect "nothing set fails nothing" (failing { items = [ { } ]; } == [ ])}
            ${expect "an unset removed setting is null" (unset.settings.gone == null && unset.settings.section.gone == null && (lib.head unset.settings.items).gone == null)}
            ${expect "a removed setting at the top fails with its note" (failing { gone = 1; } == [ "programs.domicile.settings.gone is removed. top note" ])}
            ${expect "a removed setting in a section fails with its note" (failing { section.gone = 1; } == [ "programs.domicile.settings.section.gone is removed. section note" ])}
            ${expect "a removed setting in a list's element fails with its note" (failing { items = [ { } { gone = 1; } ]; } == [ "programs.domicile.settings.items[].gone is removed. item note" ])}
            touch "$out"
          '';

        # examples/nixos, which the install docs link: its system and home
        # modules evaluate with this flake as `domicile`. Evaluation builds no
        # system.
        nixos-example =
          let
            machine = nixpkgs.lib.nixosSystem {
              inherit system;
              specialArgs.domicile = self;
              modules = [
                ./examples/nixos/configuration.nix
                {
                  # Stands in for the machine's hardware-configuration.nix.
                  boot.loader.grub.enable = false;
                  fileSystems."/" = {
                    device = "nodev";
                    fsType = "tmpfs";
                  };
                }
              ];
            };
            home = pkgs.lib.evalModules {
              modules = [
                homeManagerStub
                ({ lib, ... }: { options.home.stateVersion = lib.mkOption { type = lib.types.str; }; })
                ./examples/nixos/home.nix
              ];
              specialArgs = { inherit pkgs; domicile = self; };
            };
          in
          pkgs.runCommandLocal "nixos-example-evaluates" { } ''
            echo ${builtins.unsafeDiscardStringContext machine.config.system.build.toplevel.drvPath}
            echo ${builtins.unsafeDiscardStringContext home.config.xdg.configFile."domicile/domicile.json".source}
            touch "$out"
          '';

        # The NixOS module, evaluated with real NixOS instead of a stub, since
        # NixOS's own checks (such as `sessionPackages` requiring
        # `providedSessions`) are what is under test. Evaluation builds no
        # system.
        nixos-module =
          let
            machineWith = extra: pkgs.nixos {
              imports = [ self.nixosModules.domicile extra ];
              programs.domicile.enable = true;
              # The module does not enable a display manager itself.
              services.displayManager.enable = true;
              # The minimum a NixOS configuration needs to evaluate.
              boot.loader.grub.enable = false;
              fileSystems."/" = {
                device = "nodev";
                fsType = "tmpfs";
              };
              system.stateVersion = pkgs.lib.trivial.release;
              hardware.graphics.enable = true;
            };
            machine = machineWith { };
            # The check that Domicile loads the system's driver, with that
            # driver `graphics`.
            loadsDriver = graphics: pkgs.lib.findFirst
              (check: check.name == "domicile-loads-the-graphics-driver")
              (throw "the module adds no check that Domicile loads the graphics driver")
              (machineWith { hardware.graphics.package = graphics; }).config.system.checks;
            # A driver no glibc loads.
            unloadableDriver = pkgs.runCommand "unloadable-driver" { } ''
              mkdir -p "$out/lib/gbm"
              echo "not a library" > "$out/lib/libEGL_mesa.so.0"
              echo "not a library" > "$out/lib/gbm/dri_gbm.so"
            '';
            refusedDriver = pkgs.testers.testBuildFailure (loadsDriver unloadableDriver);
            # The sessions the display manager receives. NixOS rejects a
            # package missing the file its `providedSessions` names.
            inherit (machine.config.services.displayManager.sessionData) sessionNames;
            session = "${machine.config.services.displayManager.sessionData.desktops}/share/wayland-sessions/domicile.desktop";
          in
          pkgs.runCommand "nixos-module-evaluates" { } ''
            # One session, `domicile`; the config chooses the shell.
            [ ${pkgs.lib.escapeShellArg (toString sessionNames)} = domicile ] || {
              echo "the sessions NixOS sees are: ${toString sessionNames}" >&2
              echo "and they should have been: domicile" >&2
              exit 1
            }
            # The display manager sets `XDG_CURRENT_DESKTOP` from
            # `DesktopNames` before the compositor starts.
            for line in 'Exec=${domicilePackage}/bin/domicile' 'DesktopNames=domicile'; do
              grep -qxF "$line" ${session} || {
                echo "the domicile session is missing: $line" >&2
                cat ${session} >&2
                exit 1
              }
            done

            # The user units must be installed: the launcher starts
            # `domicile-session.target`, which binds
            # `graphical-session.target`, which the portal requires.
            [ ${pkgs.lib.boolToString (pkgs.lib.elem domicilePackage machine.config.systemd.packages)} = true ] || {
              echo "the module does not install domicile's user units" >&2
              exit 1
            }
            target=${domicilePackage}/lib/systemd/user/domicile-session.target
            for line in 'BindsTo=graphical-session.target' 'Before=graphical-session.target xdg-desktop-autostart.target'; do
              grep -qxF "$line" "$target" || {
                echo "domicile-session.target is missing: $line" >&2
                cat "$target" >&2
                exit 1
              }
            done
            # The shutdown target stops the graphical session even while the
            # portal runs.
            shutdown=${domicilePackage}/lib/systemd/user/domicile-session-shutdown.target
            grep -qxF 'Conflicts=graphical-session.target graphical-session-pre.target' "$shutdown" || {
              echo "domicile-session-shutdown.target does not conflict the session down" >&2
              cat "$shutdown" >&2
              exit 1
            }

            # D-Bus starts the Miracast service as a unit in the graphical
            # session, so it ends with the desk instead of outliving it.
            grep -qxF 'SystemdService=domicile-miracast.service' \
              ${domicilePackage}/share/dbus-1/services/com.domicile_desktop.Miracast.service || {
              echo "D-Bus starts domicile-miracast outside the graphical session" >&2
              exit 1
            }
            miracast=${domicilePackage}/lib/systemd/user/domicile-miracast.service
            for line in 'PartOf=graphical-session.target' 'Requisite=graphical-session.target' 'BusName=com.domicile_desktop.Miracast' 'ExecStart=${domicilePackage}/bin/domicile-miracast'; do
              grep -qxF "$line" "$miracast" || {
                echo "domicile-miracast.service is missing: $line" >&2
                cat "$miracast" >&2
                exit 1
              }
            done

            # Domicile must be on the system profile so the portal, which runs
            # outside the desktop, finds its default-browser file.
            [ ${pkgs.lib.boolToString (pkgs.lib.elem domicilePackage machine.config.environment.systemPackages)} = true ] || {
              echo "the module does not put domicile on the system profile" >&2
              exit 1
            }

            # The PAM service that unlocks the desk. Home-manager cannot
            # declare it, and without it a locked desk opens to nothing.
            [ ${pkgs.lib.boolToString (machine.config.security.pam.services ? domicile)} = true ] || {
              echo "the module declared no domicile PAM service" >&2
              exit 1
            }

            # The system build loads the system's driver with Domicile's
            # glibc: this nixpkgs' mesa loads, and a driver that does not load
            # fails the build saying how to fix it.
            test -e ${loadsDriver pkgs.mesa}
            grep -qF 'cannot load ${unloadableDriver}/lib/libEGL_mesa.so.0' ${refusedDriver}/testBuildFailure.log &&
              grep -qF 'inputs.domicile.inputs.nixpkgs.follows' ${refusedDriver}/testBuildFailure.log || {
              echo "a driver Domicile cannot load did not fail the build saying why:" >&2
              cat ${refusedDriver}/testBuildFailure.log >&2
              exit 1
            }

            # UPower, which `@domicile-desktop/system-battery` reads. NixOS
            # enables it only with a desktop that asks for it.
            [ ${pkgs.lib.boolToString machine.config.services.upower.enable} = true ] || {
              echo "the module does not enable UPower, so the shell has no battery" >&2
              exit 1
            }

            # The `domicile` group's sessions may raise threads to the
            # priorities the engine asks for its frame and audio threads.
            [ ${pkgs.lib.boolToString (machine.config.users.groups ? domicile)} = true ] || {
              echo "the module declares no domicile group" >&2
              exit 1
            }
            for limit in ${pkgs.lib.escapeShellArgs (map (each: "${each.domain} ${each.type} ${each.item} ${toString each.value}") machine.config.security.pam.loginLimits)}; do
              echo "$limit"
            done >limits
            for expected in '@domicile - nice -10' '@domicile - rtprio 8'; do
              grep -qxF "$expected" limits || {
                echo "the module's login limits are missing: $expected" >&2
                cat limits >&2
                exit 1
              }
            done

            # `domicile-portals.conf` routes every portal call to Domicile but
            # `Secret`, which goes to the keyring.
            found=
            for package in ${toString machine.config.xdg.portal.configPackages}; do
              conf="$package/share/xdg-desktop-portal/domicile-portals.conf"
              if [ -e "$conf" ]; then
                found="$conf"
              fi
            done
            [ -n "$found" ] || {
              echo "no configPackage holds a domicile-portals.conf" >&2
              exit 1
            }
            routes=$(grep -vE '^(#|$)' "$found")
            [ "$routes" = "$(printf '%s\n' \
              '[preferred]' \
              'default=domicile' \
              'org.freedesktop.impl.portal.Secret=gnome-keyring')" ] || {
              echo "domicile-portals.conf routes other than domicile and the keyring:" >&2
              cat "$found" >&2
              exit 1
            }
            # No gtk backend is offered.
            [ ${pkgs.lib.boolToString (pkgs.lib.elem pkgs.xdg-desktop-portal-gtk machine.config.xdg.portal.extraPortals)} = false ] || {
              echo "the module still offers xdg-desktop-portal-gtk" >&2
              exit 1
            }

            touch "$out"
          '';
      };

      apps.${system} = {
        # `nix run github:cprussin/domicile` runs `domicile`, which takes the
        # shell to run. Use `#manganese` or `#simple` for a bundled desktop.
        default = {
          type = "app";
          program = pkgs.lib.getExe domicilePackage;
          meta.description = domicilePackage.meta.description;
        };
        inherit (domicileApps) manganese simple;
        # `nix run github:cprussin/domicile/<ref>#site-preview` builds the
        # site from <ref> and serves it on http://localhost:3000 (`PORT`).
        site-preview =
          let
            script = pkgs.writeShellApplication {
              name = "site-preview";
              runtimeInputs = [ pkgs.bun bunAsNode pkgs.coreutils ];
              text = ''
                export SITE_SOURCE=${self}
              '' + builtins.readFile ./site/scripts/preview.sh;
            };
          in
          {
            type = "app";
            program = pkgs.lib.getExe script;
            meta.description = "Build domicile-desktop.com from this commit and serve it on localhost";
          };
        # `nix run github:cprussin/domicile#approve -- <pull request>` signs a
        # security gate approval of its head (test/security/README.md).
        approve =
          let
            script = pkgs.writeShellApplication {
              name = "approve";
              runtimeInputs = [ pkgs.gh pkgs.gnupg pkgs.gnused pkgs.jq pkgs.less ];
              text = builtins.readFile ./test/security/scripts/approve.sh;
            };
          in
          {
            type = "app";
            program = pkgs.lib.getExe script;
            meta.description = "Sign a security gate approval of a pull request's head with your GPG key";
          };
        # No `engine` app: running it would only start bare Chromium. Use
        # `nix build .#engine`.
      } // pkgs.lib.genAttrs [ "npm-claim" "npm-claim-cleanup" ] (name:
        let
          script = pkgs.writeShellApplication {
            inherit name;
            # npm: bun has no `dist-tag` or `unpublish`.
            runtimeInputs = [ pkgs.nodejs_24 pkgs.jq ];
            # The scripts source it beside them when run from the tree.
            text = "NPM_OTP_LIB=${./tools/npm-claim/bin/npm-otp.sh}\n" + builtins.readFile ./tools/npm-claim/bin/${name}.sh;
          };
        in
        {
          type = "app";
          program = pkgs.lib.getExe script;
          meta.description =
            {
              npm-claim = "Claim new @domicile-desktop npm packages for publish-packages.yml, asking for npm one-time codes";
              npm-claim-cleanup = "Remove claimed npm packages' placeholders once CI has published them";
            }.${name};
        });

      devShells.${system} = {
        # Default shell: tools for the pure-logic crates and TypeScript.
        default = pkgs.mkShell {
          packages = coreTools;
          RUST_BACKTRACE = "1";
          FORCE_COLOR = 1;
          # biome resolves its platform binary from here instead of downloading
          # one, so the nix-pinned version is the one turbo runs.
          BIOME_BINARY = pkgs.lib.getExe pkgs.biome;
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
            ]}:${pkgs.lib.makeLibraryPath engineRuntimeLibs}";
          shellHook = ''
            echo "domicile dev shell (full: +wayland +drm +gl)"
          '';
        };
      };
    };
}

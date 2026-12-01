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
        outputHash = "sha256-sukYvmf+fotT1P7j+5bio2o/8zkxI3xN1jiTGzyeNS8=";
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
        outputHash = "sha256-SoapLnIx4M3nzzjREHQC91zdAW9xVeVgqFt79oNLekI=";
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
        # security gate approval of its head (test/security/README.md). It
        # shows what the gate finds by running this flake's gate checks, with
        # this flake's policy, on the pull request's commits itself.
        approve =
          let
            # zod, the gate's one dependency, as bun.lock pins it: the rest of
            # the workspace's modules would make approve install them all.
            zodPin = builtins.head (builtins.filter builtins.isList (builtins.split
              "\"zod\": \\[\"zod@([^\"]+)\", \"\", \\{}, \"([^\"]+)\"]"
              (builtins.readFile ./bun.lock)));
            zod = pkgs.fetchurl {
              url = "https://registry.npmjs.org/zod/-/zod-${builtins.elemAt zodPin 0}.tgz";
              hash = builtins.elemAt zodPin 1;
            };
            findings = pkgs.stdenv.mkDerivation {
              pname = "domicile-gate-findings";
              version = "0.0.0";
              src = pkgs.lib.fileset.toSource {
                root = ./.;
                fileset = ./test/security/src;
              };
              nativeBuildInputs = [ pkgs.bun pkgs.makeWrapper ];
              dontConfigure = true;
              # The gate's checks and zod in one file.
              buildPhase = ''
                runHook preBuild
                export HOME="$TMPDIR"
                chmod -R u+w .
                mkdir -p node_modules/zod
                tar -xzf ${zod} -C node_modules/zod --strip-components=1
                bun build test/security/src/findings.ts --target bun --outfile findings.js
                runHook postBuild
              '';
              installPhase = ''
                runHook preInstall
                install -D findings.js "$out/lib/findings.js"
                makeWrapper ${pkgs.bun}/bin/bun "$out/bin/gate-findings" \
                  --add-flags "$out/lib/findings.js --checkout ${self}"
                runHook postInstall
              '';
            };
            script = pkgs.writeShellApplication {
              name = "approve";
              runtimeInputs = [ pkgs.gh pkgs.git pkgs.gnupg pkgs.gnused pkgs.jq pkgs.less ];
              text = ''
                export DOMICILE_GATE_FINDINGS=${findings}/bin/gate-findings
              '' + builtins.readFile ./test/security/scripts/approve.sh;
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

# The engine CI built, as a package: the release tarball
# `platform/core/engine/engine-pin.nix` names, as `distro/build.sh` unpacks it
# for the distribution packages, made to run from the store.
#
# `autoPatchelfHook` makes the generic-linux build start on NixOS.
# `dontStrip` because stripping a large release binary gains nothing.
# `autoPatchelfIgnoreMissingDeps` is unset so a missing library fails the
# build, not the desktop.
#
# Uses the production build of this series when one exists, else the checked
# build. See engine-pin.nix.
{ pkgs }:
let
  engineRelease = import ../../platform/core/engine/engine-pin.nix {
    checked = import ../../platform/core/engine/engine-release.nix;
    official =
      let file = ../../platform/core/engine/engine-official.nix;
      in if builtins.pathExists file then import file else null;
  };

  # GTK's settings schemas, without GTK, which the engine never loads here.
  gtkSchemas = pkgs.runCommand "gtk3-settings-schemas" {} ''
    mkdir -p "$out/share/gsettings-schemas"
    cp -r ${pkgs.glib.getSchemaDataDirPath pkgs.gtk3} "$out/share/gsettings-schemas/$name"
  '';

  # Runtime libraries for the prebuilt engine (`libdomicile_engine.so`).
  #
  # The compositor `dlopen`s the engine, so these must be on the loader path
  # of the shell the compositor runs in: the flake's `.#full` dev shell reads
  # them from `passthru.runtimeLibs`. They track Chromium
  # (`platform/core/engine/CHROMIUM_PIN`), not Domicile.
  runtimeLibs = with pkgs; [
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
in
pkgs.stdenv.mkDerivation {
  pname = "domicile-engine";
  version = builtins.substring 0 7 engineRelease.commit;

  src = pkgs.fetchurl { inherit (engineRelease) url hash; };

  nativeBuildInputs = [ pkgs.autoPatchelfHook pkgs.zstd pkgs.makeWrapper ];
  buildInputs = runtimeLibs;
  dontStrip = true;

  passthru = { inherit runtimeLibs; };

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
  # VA-API video decode and encode `dlopen` `libva.so.2` and
  # `libva-drm.so.2`; without them a cast encodes in software, measured
  # at over 200% CPU on a Haswell. The drivers come from
  # `/run/opengl-driver/lib/dri`, which libva searches by itself.
  # ANGLE `dlopen`s `libpci.so.3` for the GPU's PCI ids. Without them
  # VA-API skips every render node, as the ids do not match, and the GPU
  # blocklists and driver workarounds match nothing.
  # An Electron app's native modules, which the engine loads into its Node,
  # are built for distributions with `libstdc++.so.6` in `/usr/lib`; the
  # engine itself has its own C++ library.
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
          pkgs.libva
          pkgs.pciutils
          pkgs.stdenv.cc.cc.lib
          pkgs.vulkan-loader
        ]
      }" \
      --prefix XDG_DATA_DIRS : "${
        pkgs.lib.concatMapStringsSep ":" pkgs.glib.getSchemaDataDirPath [
          pkgs.gsettings-desktop-schemas
          gtkSchemas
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
    # Check the wrapper carries libva, which VA-API video decode and
    # encode need.
    grep -q -- -libva- "$out/chrome" || {
      echo "the engine's chrome carries no libva, so video decodes and casts encode in software" >&2
      exit 1
    }
    # Check the wrapper carries libpci, without which VA-API finds no
    # render node for the GPU.
    grep -q -- -pciutils- "$out/chrome" || {
      echo "the engine's chrome carries no libpci, so the GPU has no PCI ids and VA-API opens no render node" >&2
      exit 1
    }
    # Check an Electron app's native modules find the C++ library. Node
    # says so by refusing the library itself, which is no module.
    ELECTRON_RUN_AS_NODE=1 "$out/chrome" -e '
      try { process.dlopen({ exports: {} }, "libstdc++.so.6"); }
      catch (error) { console.log(error.message); }
    ' | grep -q "did not self-register" || {
      echo "the engine's Node finds no libstdc++, so an Electron app's native modules do not load" >&2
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
}

# The home-manager module evaluated against a stub of home-manager: types,
# defaults and the generated config JSON. Option names against the Rust schema
# are `test-the-home-manager-module-agrees.sh`'s, without nix.
{ pkgs, nixpkgs, self, system, ... }:
let
  stub = (import ./home-manager-stub.nix);
  # A config using each part of the schema: a rotated monitor at a
  # fractional scale, a disabled one, a described display and a
  # keyboard.
  desk = { ... }: {
    programs.domicile = {
      enable = true;
      shell = "${self.packages.${system}.simple}/shell.js";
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
  # The module with `ts-config`, a TS config that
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
  fromTs = (fromDirectory ./ts-config).config;
  # A directory with no `domicile.{ts,tsx,js,mjs}` fails evaluation.
  withoutModule = builtins.tryEval
    (fromDirectory ../../share/launcher).config.programs.domicile.shell;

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
  expect '.shell == "${self.packages.${system}.simple}/shell.js"'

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
  saw "${self.packages.${system}.simple}/shell.js"
  # A subcommand passes through unchanged.
  saw "which-shell" which-shell
  # `load-shell`'s argument is not a shell to run, so nothing is
  # appended.
  saw "load-shell ./other.js" load-shell ./other.js
  # An explicit shell overrides the configured one.
  saw "./other.js" ./other.js
  # `--config`'s path is not a shell, so the configured shell is
  # still appended.
  saw "--config /tmp/x ${self.packages.${system}.simple}/shell.js" --config /tmp/x
  # Nor is `--agents-full-control`.
  saw "--agents-full-control ${self.packages.${system}.simple}/shell.js" --agents-full-control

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
  mimeapps=${self.packages.${system}.domicile}/share/applications/domicile-mimeapps.list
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
  [ ${pkgs.lib.escapeShellArg appEntry.exec} = ${pkgs.lib.escapeShellArg ''${self.packages.${system}.domicile}/bin/domicile open --app "https://music.example/play?list=a%%20b&shuffle\\$1#top"''} ] || {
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
''

# Runs in the engine's FHS environment, in a directory it owns.
#
#   engine-build.sh <fork's tree> <chromium/src> <depot_tools> <target>...
#
# The environment chooses what to build for:
#
#   DOMICILE_ENGINE_SERIES   the fork's tree as a store path; names the series
#   DOMICILE_ENGINE_CPU      gn's target_cpu, x64 unless set
#   DOMICILE_ENGINE_OUT      the out directory, one for each CPU
#   DOMICILE_ENGINE_SYSROOT  for a CPU other than x64: its Debian sysroot, and
#   DOMICILE_ENGINE_SYSROOT_SHA256  the tarball's hash that unpacked it
set -euo pipefail

fork="$1" src="$2" tools="$3" targets=("${@:4}")
export PATH="$tools:$PATH" DEPOT_TOOLS_UPDATE=0 DEPOT_TOOLS_METRICS=0
cpu="${DOMICILE_ENGINE_CPU:-x64}" out="${DOMICILE_ENGINE_OUT:-out/Local}"
series="${DOMICILE_ENGINE_SERIES:?}"
chromium="$(dirname "$src")"
pin="$(grep -v '^#' "$fork/platform/core/engine/CHROMIUM_PIN" | tr -d '[:space:]')"
cd "$fork"

# Git knows a file by its inode, ctime and owner too, all new in a tree that
# `claim` copied: the reset would rewrite every file, and rebuild everything.
# A killed build's lock would stop the refresh; this one holds the tree.
rm -f "$src/.git/index.lock"
git -C "$src" update-index -q --refresh || true

# Chromium ignores its sysroots as directories (`debian_*-sysroot/`), and the
# store's one goes in below as a symlink, which git sees as an untracked file
# that fails the reset's check for left-over work.
exclude="$src/.git/info/exclude" sysroots='/build/linux/debian_*-sysroot'
mkdir -p "$(dirname "$exclude")"
grep -qxF "$sysroots" "$exclude" 2>/dev/null || printf '%s\n' "$sysroots" >>"$exclude"

# A rebuild of everything takes hours, so nothing starts one unasked. To ask,
# `touch` this; the build that uses it removes it.
allowed="$(dirname "$chromium")/allow-full-build"
refuse_unless_allowed() { # $1 how many, $2 of what, $3 the most an edit explains
  if [ "$1" -gt "$3" ]; then
    if [ ! -e "$allowed" ]; then
      echo "error: $1 $2, so this would rebuild most of Chromium; touch $allowed to let it" >&2
      exit 1
    fi
    echo "$1 $2; $allowed lets it"
    rebuilt=1
  fi
}
rebuilt=0
synced="$(cat "$chromium/.domicile-synced-pin" 2>/dev/null || true)"
dirty="$(git -C "$src" diff-files --name-only --ignore-submodules | wc -l)"

# The series this tree holds, written after it was applied: the fork's tree and
# the HEAD `git am` left. Another CPU's build of the same series needs no reset
# and apply, which rewrite and hash some 1500 files.
applied="$chromium/.domicile-applied-series"
reapplied=0
if [ "$synced" = "$pin" ] && [ "$dirty" = 0 ] &&
  [ "$(cat "$applied" 2>/dev/null)" = "$series $(git -C "$src" rev-parse HEAD)" ]; then
  echo "the tree already holds this series"
else
  rm -f "$applied"
  reapplied=1
  if [ "$synced" = "$pin" ]; then
    # Before the reset, which would give each of them a new mtime.
    refuse_unless_allowed "$dirty" "files differ from git's index" 5000
  else
    refuse_unless_allowed 1 "Chromium pin moved" 0
  fi
  # The scripts give unchanged files their old mtimes back, so a rebuild
  # compiles what the series changed and no more.
  .github/scripts/engine-reset.sh "$src"
  if [ "$synced" != "$pin" ]; then
    # The pin moved: gclient brings every dependency to it.
    (cd "$chromium" && gclient sync --revision "src@$pin" --no-history --shallow \
      --reset --delete_unversioned_trees)
    # The sysroots unpack files private to this build's user, and the next one
    # could not copy them.
    chmod -R g+rwX "$chromium"
    printf '%s\n' "$pin" >"$chromium/.domicile-synced-pin"
  fi
  .github/scripts/engine-apply.sh "$src"
  printf '%s %s\n' "$series" "$(git -C "$src" rev-parse HEAD)" >"$applied"
fi

cd "$src"
cpu_args=""
if [ "$cpu" != x64 ]; then
  # From the store, not gclient's hook, which fetches only the CPUs `.gclient`
  # names. The hash must be the one this pin's sysroots.json gives.
  want="$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))[sys.argv[2]]["Sha256Sum"])' \
    build/linux/sysroot_scripts/sysroots.json "bullseye_$cpu")"
  if [ "$want" != "${DOMICILE_ENGINE_SYSROOT_SHA256:?}" ]; then
    echo "error: this pin wants the $cpu sysroot $want, and nix/local-build.nix fetched ${DOMICILE_ENGINE_SYSROOT_SHA256}" >&2
    exit 1
  fi
  ln -sfn "${DOMICILE_ENGINE_SYSROOT:?}" "build/linux/debian_bullseye_$cpu-sysroot"
  cpu_args="target_cpu = \"$cpu\""
fi

mkdir -p "$out"
# Siso, rustc and jinja2 write files private to this build's user, and the next
# one could not copy them. On a failed build too. Modes leave mtimes alone.
trap 'chmod -R g+rwX "$src/$out"' EXIT
# Neither of CI's builds. Like the official one it has no DCHECKs, but no
# ThinLTO or PGO: their link needs more memory than a desktop has, and a
# rebuild would repeat all of it.
args="
  is_debug = false
  is_component_build = false
  is_official_build = false
  dcheck_always_on = false
  symbol_level = 0
  blink_symbol_level = 0
  use_ozone = true
  ozone_auto_platforms = false
  ozone_platform_wayland = true
  ozone_platform_headless = true
  ozone_platform_drm = true
  use_libinput = true
  concurrent_links = 2
  cc_wrapper = \"ccache\"
  $cpu_args
  import(\"//build/args/domicile_codecs.gn\")
  import(\"//build/args/domicile_trim.gn\")
  import(\"//build/args/domicile_node.gn\")
"
# `gn gen` (10s) runs for new args, and after a reset and apply, which can
# change a BUILD.gn. build.ninja would rerun gn itself then, but the dry run
# below cannot see past that step: it planned 0 steps for a build of 40818.
# Args are not compared with args.gn, which gn reformats.
given="$out/.domicile-gn-args"
if [ "$reapplied" = 1 ] || [ ! -f "$out/build.ninja" ] ||
  [ "$(cat "$given" 2>/dev/null)" != "$(printf '%s' "$args")" ]; then
  gn gen "$out" --args="$args"
  printf '%s' "$args" >"$given"
fi
# The plan, with nothing compiled. One that cannot be read stops the build.
plan="$(autoninja -n -C "$out" "${targets[@]}" 2>&1 | tr '\r' '\n')"
steps="$(grep -oE 'Build Succeeded: [0-9]+ steps' <<<"$plan" | grep -oE '[0-9]+' | tail -1)" ||
  { echo "error: cannot tell how much this would build:" >&2; tail -20 <<<"$plan" >&2; exit 1; }
echo "to build: $steps steps"
refuse_unless_allowed "$steps" "steps to build" 5000
if [ "$rebuilt" = 1 ]; then rm -f "$allowed"; fi
autoninja -C "$out" "${targets[@]}"

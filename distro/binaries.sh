#!/usr/bin/env bash
# Builds the Rust programs in `distro/programs` into <out>, for
# `distro/stage.sh`.
#
#   distro/binaries.sh <out>
#
# A binary runs only on the glibc it was built against or a newer one, so build
# on the oldest distribution the packages support. CI builds in Debian 12.
#
# Needs cargo and the headers the compositor and the recorder build against:
# libxkbcommon, Wayland, libpipewire, GStreamer, and libclang for the
# `pipewire` crate's bindings.
set -euo pipefail

[ "$#" -eq 1 ] || {
  echo "usage: binaries.sh <out>" >&2
  exit 2
}
OUT="$1"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

mapfile -t PROGRAMS < <(grep -v '^#' distro/programs)

# `domicile-compositor`, `domicile-recorder` and `domicile-scanner` are named
# because `default-members` omits them. Each binary is named so the test-only ones are
# not built.
args=(-p domicile-compositor -p domicile-launch -p domicile-app-host -p domicile-miracast -p domicile-recorder -p domicile-scanner -p domicile-transcribe -p domicile-speech-models)
for program in "${PROGRAMS[@]}"; do
  args+=(--bin "$program")
done
# Named because Cargo's configuration can move it, and the binaries are
# installed from this one.
cargo build --release --locked --target-dir target "${args[@]}"

# Cargo puts a build for another platform (`CARGO_BUILD_TARGET`) under its
# triple.
release="target/${CARGO_BUILD_TARGET:+$CARGO_BUILD_TARGET/}release"
mkdir -p "$OUT"
for program in "${PROGRAMS[@]}"; do
  install -m 755 "$release/$program" "$OUT/$program"
done

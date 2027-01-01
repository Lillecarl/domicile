# shellcheck shell=bash
# How the install check downloads a distribution's image. Sourced by
# `distro/tests/distro-packages-install.sh`.

# The registries an image is asked from, in order: Docker Hub, then Google's
# copy of it, which needs no sign-in from Docker Hub.
IMAGE_REGISTRIES="docker.io mirror.gcr.io"
# Downloads image `$1`, a full Docker Hub name such as `library/debian:trixie`,
# from the first registry that sends it, and sets `IMAGE` to what to run.
pull_image() {
  local registry
  for registry in $IMAGE_REGISTRIES; do
    IMAGE="$registry/$1"
    timeout -k 10 600 docker pull --quiet "$IMAGE" && return
    echo "docker pull failed from $registry"
  done
  return 1
}

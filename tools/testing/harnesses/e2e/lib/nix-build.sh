# Builds with nix for an e2e script, and fails the script with nix's error when
# a build fails. Sourced by the script.
#
# nix's error is printed last, beside the FAIL line, so the tail of the log
# that test-runner shows holds it.

# Sets the variable named $1 to the first out path of `nix build` run with the
# rest of the arguments. Exits 1 if the build fails. Call it directly: in a
# command substitution its `exit` ends only the subshell.
nix_build() { # variable, nix build arguments...
  local variable="$1" errors out status
  shift
  errors="$(mktemp)"
  out="$(nix build --no-link --print-out-paths "$@" 2>"$errors")"
  status=$?
  if [ "$status" -ne 0 ]; then
    echo "FAIL: nix build $* failed, exit $status:"
    cat "$errors"
    rm -f "$errors"
    exit 1
  fi
  rm -f "$errors"
  printf -v "$variable" '%s' "${out%%$'\n'*}"
}

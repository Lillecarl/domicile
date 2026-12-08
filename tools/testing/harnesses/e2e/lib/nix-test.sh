# Builds a package's nix tests: a check in `tests/nix/<name>.nix` or a NixOS
# VM test in `tests/vm/<name>.nix`. Sourced by the script that runs each.
#
# The flake is the checkout's committed and modified tracked files, as
# `nix flake check` reads it, so a new file must be `git add`ed first.

NIX_TEST_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../../.." && pwd)"
readonly NIX_TEST_ROOT

# The flake's `nixConfig` caches, as `--option`s in `NIX_TEST_CACHES`, where
# nix accepts a flake's config. A test is built from a file, not the flake, so
# nix doesn't apply them itself, and without them each VM built its
# `test-client` from source (10 min on CI) that Domicile's cache has.
nix_test_caches() {
  [ -z "${NIX_TEST_CACHES+set}" ] || return 0
  NIX_TEST_CACHES=()
  [ "$(nix config show accept-flake-config 2>/dev/null)" = true ] || return 0
  local setting
  for setting in extra-substituters extra-trusted-public-keys; do
    NIX_TEST_CACHES+=(--option "$setting" "$(nix eval --raw \
      --file "$NIX_TEST_ROOT/flake.nix" "nixConfig.$setting" \
      --apply 'builtins.concatStringsSep " "')")
  done
}

# Runs `nix <$1> <$2...> --impure`, with the nix test at the absolute path
# $3 as its installable: the attribute $4 of it, or the whole test without one.
nix_test() {
  local command="$1" flags="$2" test="$3" attribute="${4:-}"
  nix_test_caches
  # shellcheck disable=SC2086 # $flags is a list.
  nix "$command" $flags --impure "${NIX_TEST_CACHES[@]}" \
    --file "$NIX_TEST_ROOT/tools/testing/harnesses/e2e/lib/nix-test.nix" \
    --argstr root "$NIX_TEST_ROOT" \
    --argstr test "$test" \
    ${attribute:+"$attribute"}
}

# Builds the nix test at the absolute path $1, or its attribute $2, streaming
# its log.
nix_test_build() {
  nix_test build "--print-build-logs --no-link" "$1" "${2:-}"
}

# Exits with a skip when nix is missing.
need_nix() {
  command -v nix >/dev/null || {
    echo "  SKIP: no nix on PATH, so no nix test can be built"
    exit 77
  }
}

# Builds the nix test at the absolute path $1, streaming its log. Exits with a
# skip when nix is missing.
run_nix_test() {
  need_nix
  nix_test_build "$1"
}

# Runs the NixOS VM test at the absolute path $1. Exits with a skip when this
# machine cannot run a VM: it has no KVM device, `$NIX_TEST_KVM` or
# `/dev/kvm`.
#
# Builds the VM first, then runs the test, and says how long each took and
# which of the test's steps took longest, so a slow VM test shows where its
# time goes. A test substituted, or built before, says nothing of its steps.
run_vm_test() {
  local kvm="${NIX_TEST_KVM:-/dev/kvm}"
  [ -e "$kvm" ] || {
    echo "  SKIP: no $kvm, so the VM cannot run"
    exit 77
  }
  need_nix
  # What building its VM costs: a long build here is a derivation the
  # cache didn't have, or a large download. The plan is kept whole, so a
  # failed dry run prints nix's error rather than the lines `sed` keeps.
  # `awk` reads it all, where `head` would end the pipe early and fail the
  # test under `pipefail`.
  local plan
  plan="$(nix_test build "--dry-run" "$1" driver 2>&1)" || {
    echo "  FAIL: nix could not plan building its VM:"
    echo "$plan"
    return 1
  }
  sed -n 's/^\(these [0-9]* \(derivations\|paths\) will be [a-z]*\)\(.*\):$/  PASS: \1\3/p;
            s|^  /nix/store/[a-z0-9]*-\(.*\)\.drv$|  PASS:   builds \1|p' <<<"$plan" |
    awk '/PASS: these/ || n++ < 10'
  local started=$SECONDS built
  nix_test_build "$1" driver || return
  built=$((SECONDS - started))
  nix_test_build "$1" || return
  echo "  PASS: built its VM in ${built}s, and ran the test in $((SECONDS - started - built))s"
  # The driver ends each step with `(finished: <step>, in <n> seconds)`.
  # `awk`, not `head`, for the reason above: `sort` writing past a `head`
  # that quit failed a passing test with many steps.
  nix_test log "" "$1" 2>/dev/null |
    sed -n 's/.*(finished: \(.*\), in \([0-9]*\)\.[0-9]* seconds).*/\2 \1/p' |
    sort -rn | awk 'NR <= 5' |
    while read -r seconds step; do
      echo "  PASS: took ${seconds}s: $step"
    done
}

#!/usr/bin/env bash
# Record and check whether this exact tree has passed engine.yml.
#
#   engine-proof.sh key            the tree's key
#   engine-proof.sh has <key>      0 proved, 1 not, anything else an error
#   engine-proof.sh record <key>   tag HEAD as proved
#   engine-proof.sh version-only   0 when HEAD only bumps the engine's version
#   engine-proof.sh gate           key= and proved= to $GITHUB_OUTPUT
#
# The key hashes the whole tree, since the checks also build the compositor
# and shells. It skips `engine-release.nix`, which the run writes back, and
# markdown.
#
# The gate also skips a commit whose only change to engine.yml's paths is the
# engine's package.json `version`, as a "Version packages" merge makes: no
# build or check reads it, and engine.yml would not run for the rest of it.
# It needs HEAD's parent (a pull request's merge commit, or main's squash).
set -u

usage() { echo "usage: $(basename "$0") <key|has|record|version-only|gate> [key]" >&2; exit 2; }
tag() { printf 'engine-proof-%s\n' "$1"; }

case "${1:-}" in
  key)
    # Of HEAD, or of the revision given.
    git ls-tree -r --full-tree "${2:-HEAD}" |
      awk -F'\t' '$2 != "platform/core/engine/engine-release.nix" && $2 !~ /\.md$/' |
      sha256sum | cut -c1-16
    ;;
  has)
    [ -n "${2:-}" ] || usage
    git ls-remote --exit-code --tags origin "refs/tags/$(tag "$2")" >/dev/null
    case $? in
      0) exit 0 ;;
      2) exit 1 ;;
      *) echo "could not ask origin whether $(tag "$2") exists" >&2; exit 3 ;;
    esac
    ;;
  record)
    [ -n "${2:-}" ] || usage
    # A tag that already exists also counts as success.
    if out="$(git push -q origin "HEAD:refs/tags/$(tag "$2")" 2>&1)"; then
      exit 0
    fi
    printf '%s\n' "$out" >&2
    # The job's token cannot push a ref to a commit that edits a workflow.
    # The tree is proved again on main.
    case "$out" in
      *'without `workflows` permission'*)
        echo "::warning::$(tag "$2") not recorded: this commit edits a workflow, which GitHub will not let the job's token tag"
        exit 0
        ;;
    esac
    "$0" has "$2"
    ;;
  version-only)
    # 0 when HEAD^..HEAD changes nothing engine.yml runs on but the
    # engine's package.json `version`.
    paths=(platform/core/engine .github/workflows/engine.yml
           ':(glob).github/scripts/engine-*.sh' tools/testing/runner/src/report.sh
           ':(exclude,glob)**/*.md'
           ':(exclude)platform/core/engine/engine-release.nix'
           ':(exclude)platform/core/engine/engine-official.nix'
           ':(exclude)platform/core/engine/CHROMIUM_VERSION'
           ':(exclude)platform/core/engine/tests'
           ':(exclude)platform/core/engine/build/update-engine-release.sh')
    files="$(git diff --name-only HEAD^ HEAD -- "${paths[@]}")" || exit 3
    [ "$files" = platform/core/engine/package.json ] || exit 1
    # Parsed, not diffed: a diff line can hide a change (a tab, a duplicate
    # key, a `-diff` attribute).
    old="$(git show "HEAD^:$files" | jq -S 'del(.version)')" || exit 3
    new="$(git show "HEAD:$files" | jq -S 'del(.version)')" || exit 3
    [ "$old" = "$new" ] || exit 1
    exit 0
    ;;
  gate)
    : "${GITHUB_OUTPUT:?}"
    key="$("$0" key)"
    echo "key=$key" >>"$GITHUB_OUTPUT"
    # Also require engine-release.nix to name this series, since the key
    # ignores that file and its write-back may not have landed.
    proved=false
    if [ "${GITHUB_EVENT_NAME:-}" != workflow_dispatch ]; then
      "$0" version-only
      case $? in
        # On a push, only when HEAD^ was proved too: else an engine commit
        # still waiting on main, which this run replaces, would never run. A
        # pull request's run replaces none of main's.
        0) echo "only the engine's version changed"
           if [ "${GITHUB_EVENT_NAME:-}" = pull_request ]; then
             proved_by=0
           else
             "$0" has "$("$0" key HEAD^)"; proved_by=$?
           fi ;;
        1) "$0" has "$key"; proved_by=$? ;;
        *) exit 3 ;;
      esac
      case $proved_by in
        0) "${DOMICILE_PINNED_ENGINE_CHECK:-tools/testing/ci-workflows/tests/test-the-pinned-engine-is-this-series.sh}" \
             >/dev/null 2>&1 && proved=true ;;
        1) ;;
        *) exit 3 ;;
      esac
    fi
    echo "proved=$proved" >>"$GITHUB_OUTPUT"
    echo "tree $key proved: $proved"
    ;;
  *) usage ;;
esac

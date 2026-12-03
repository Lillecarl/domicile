#!/usr/bin/env bash
# The dry run whose packages a release of the same commit reuses.
#
#   release-dry-run.sh marker <commit>   the artifact a passed dry run uploads
#   release-dry-run.sh find <commit>     the newest such run's id, or nothing:
#                                        only a publish-packages.yml dry run
#                                        dispatched on main here counts
#
# A dry run uploads its marker only after every step passed, so a run that
# has one built, installed and checked the packages this release would build.
set -u

usage() { echo "usage: $(basename "$0") <marker|find> <commit>" >&2; exit 2; }
[ -n "${2:-}" ] || usage
marker="release-dry-run-$2"

case "$1" in
  marker) echo "$marker" ;;
  find)
    : "${GITHUB_REPOSITORY:?}"
    # Newest first. Any run can upload an artifact of this name: a pull
    # request's, a fork's, the security gate's. Only a dry run of this
    # workflow, dispatched on main in this repository, built what a release
    # may reuse.
    # By SHA: `main` alone would name a tag main before the branch.
    main="$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq '.object.sha')" || exit 1
    [[ "$main" =~ ^[0-9a-f]{40}$ ]] || exit 1
    runs="$(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?name=$marker" \
      --jq '.artifacts[] | select(.expired | not) | .workflow_run.id')" || exit 1
    for run in $runs; do
      [[ "$run" =~ ^[0-9]+$ ]] || continue
      sha="$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$run" --jq "
        select(.path == \".github/workflows/publish-packages.yml\"
          and .event == \"workflow_dispatch\"
          and .conclusion == \"success\"
          and .head_branch == \"main\"
          and .repository.full_name == \"$GITHUB_REPOSITORY\"
          and .head_repository.full_name == \"$GITHUB_REPOSITORY\") | .head_sha")" || exit 1
      [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || continue
      # A tag named main is reported as head_branch main too: the commit the
      # run's workflow came from must be on the branch. Not the release's
      # commit: a dry run of stable or a patch branch runs from main.
      on_main="$(gh api "repos/$GITHUB_REPOSITORY/compare/$sha...$main" --jq '.status')" || exit 1
      case "$on_main" in
        identical | ahead)
          echo "$run"
          break
          ;;
      esac
    done
    ;;
  *) usage ;;
esac

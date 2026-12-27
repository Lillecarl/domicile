#!/usr/bin/env bash
# Tests `version-packages.sh`, which applies the pending changesets in two
# halves: `make` runs the tools, and `apply` makes the same changes where the
# publishing key is, refusing any that versioning doesn't make. A real
# versioning's own changes: test-changesets-bump-domicile.sh.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
command -v git >/dev/null 2>&1 || { echo "  SKIP: no git"; exit 77; }

WORK="$(mktemp -d)"
trap 'rm -rf "${WORK:?}"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t

FAILED=0
expect() { # name wanted got
  if [ "$3" = "$2" ]; then
    printf '  ok    %s\n' "$1"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}

repo="$WORK/repo"
mkdir -p "$repo/.github/scripts" "$repo/.changeset" "$repo/a" "$repo/b" "$WORK/make" "$WORK/apply"
cp "$ROOT/.github/scripts/version-packages.sh" "$repo/.github/scripts/"
echo "a change" >"$repo/.changeset/a-change.md"
echo "how to" >"$repo/.changeset/README.md"
manifest() { # name, version, script
  printf '{\n  "name": "%s",\n  "scripts": { "build": "%s" },\n  "version": "%s"\n}\n' "$1" "$3" "$2"
}
manifest a 1.0.0 make >"$repo/a/package.json"
manifest b 1.0.0 make >"$repo/b/package.json"
echo "# b" >"$repo/b/CHANGELOG.md"
printf '{\n  "a": {\n    "version": "1.0.0",\n  },\n  "dep": ["dep@1.0.0", "sha512-x"],\n}\n' >"$repo/bun.lock"
git -C "$repo" init -q
git -C "$repo" add -A
git -C "$repo" commit -qm main

# `bun run version-packages`, in `make` alone; where `apply` runs, it says so.
cat >"$WORK/make/bun" <<'FAKE'
#!/usr/bin/env bash
[ "$*" = "run version-packages" ] || exit 1
rm .changeset/a-change.md
sed -i 's/"version": "1.0.0"/"version": "1.0.1"/' a/package.json b/package.json bun.lock
echo "# a" >a/CHANGELOG.md
echo "a change" >>b/CHANGELOG.md
[ -z "${FAKE_ALSO:-}" ] || "$FAKE_ALSO" # one of the functions below
FAKE
printf '#!/bin/sh\ntouch %s/tool-ran\n' "$WORK" >"$WORK/apply/bun"
chmod +x "$WORK/make/bun" "$WORK/apply/bun"

in_repo() { # tools, args
  (cd "$repo" && PATH="$WORK/$1:$PATH" .github/scripts/version-packages.sh "${@:2}" >"$WORK/said" 2>&1)
  echo $?
}
# What `make` hands over, with `also`, an exported function, run beside it, and
# the checkout put back.
made() { # also
  rm -rf "$WORK/handed"
  FAKE_ALSO="$1" in_repo make make "$WORK/handed" >/dev/null
  made_tree="$(git -C "$repo" write-tree)"
  git -C "$repo" reset -q --hard
  rm -f "$WORK/tool-ran"
}

made ""
expect "a versioning is applied" 0 "$(in_repo apply apply "$WORK/handed")"
expect "leaving the index for the action to commit from" "" "$(git -C "$repo" diff --cached --name-only)"
git -C "$repo" add -A
expect "as the tools left it" "$made_tree" "$(git -C "$repo" write-tree)"
git -C "$repo" reset -q --hard

mv "$WORK/handed" "$WORK/version"
expect "from the runner's temp directory, when given no other" 0 "$(RUNNER_TEMP="$WORK" in_repo apply apply)"
git -C "$repo" reset -q --hard
git -C "$repo" clean -qfd

export WORK
script_changed() { sed -i 's/: "make"/: "curl"/' a/package.json; }
dependency_changed() { sed -i 's/sha512-x/sha512-y/' bun.lock; }
this_script_changed() { echo "touch $WORK/tool-ran" >>.github/scripts/version-packages.sh; }
workflow_added() { mkdir -p .github/workflows && echo "on: push" >.github/workflows/new.yml; }
file_added() { echo '{}' >new.json; }
root_package_changed() { echo '{}' >package.json; }
changeset_added() { echo new >.changeset/new.md; }
changesets_readme_removed() { rm .changeset/README.md; }
changelog_removed() { rm b/CHANGELOG.md; }
mode_changed() { chmod +x a/package.json; }
changelog_made_a_link() { ln -sf /etc/passwd b/CHANGELOG.md; }
name_like_a_changelog() { echo x >a/NOT-CHANGELOG.md; }
for also in script_changed dependency_changed this_script_changed workflow_added \
  file_added root_package_changed changeset_added changesets_readme_removed \
  changelog_removed mode_changed changelog_made_a_link name_like_a_changelog; do
  export -f "${also?}"
  made "$also"
  expect "refused: $also" "1 1 " \
    "$(in_repo apply apply "$WORK/handed") $(grep -c '^::error::' "$WORK/said") $(git -C "$repo" status --porcelain)"
done

mkdir -p "$WORK/handed"
: >"$WORK/handed/changes.patch"
expect "no change at all is refused" 1 "$(in_repo apply apply "$WORK/handed")"
expect "and applying ran no tool" no "$([ -e "$WORK/tool-ran" ] && echo yes || echo no)"

exit "$FAILED"

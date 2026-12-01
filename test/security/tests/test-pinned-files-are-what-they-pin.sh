#!/usr/bin/env bash
# Checks the tree test's `files` pins on a scratch repository: a pin that
# matches its file passes, and one with the wrong hash, no file or no reason
# fails, saying which.
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t

FAILED=0
expect() {
  if [ "$3" = "$2" ]; then
    printf '  ok    %s\n' "$1"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}

git init -q "$WORK/repo"
cd "$WORK/repo"
mkdir -p pkg/fixtures
printf '\0\1\2' > pkg/fixtures/blob.bin
ln -s fixtures/blob.bin pkg/link
blob="$(sha256sum pkg/fixtures/blob.bin | cut -d' ' -f1)"
link="$(printf 'fixtures/blob.bin' | sha256sum | cut -d' ' -f1)"
pins() { # files-json
  jq -n --argjson files "$1" '{name: "pkg", policy: {files: $files}}' > pkg/package.json
  git add -A && git commit -q -m pins
  bun "$ROOT/src/tree-capabilities.ts" 2>&1
}

expect "a file and a symlink pinned as they are pass" "0" \
  "$(pins "$(jq -n --arg b "$blob" --arg l "$link" \
    '{"fixtures/blob.bin": {sha256: $b, why: "A fixture."}, link: {sha256: $l, why: "A link."}}')" > /dev/null; echo $?)"
out="$(pins "$(jq -n --arg b "$link" '{"fixtures/blob.bin": {sha256: $b, why: " "}, "gone.bin": {sha256: $b, why: "Gone."}}')")"
expect "the wrong hash, no reason and no file each fail" "yes yes yes" \
  "$(grep -q "fixtures/blob.bin in pkg's files: its sha256 is not the file's" <<< "$out" && echo yes || echo no) $(grep -q "fixtures/blob.bin in pkg's files: say why" <<< "$out" && echo yes || echo no) $(grep -q "gone.bin in pkg's files: there is no such file" <<< "$out" && echo yes || echo no)"

exit "$FAILED"

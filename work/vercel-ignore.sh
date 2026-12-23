#!/usr/bin/env bash
# Vercel's Ignored Build Step: exit 0 skips the deployment, 1 builds it.
# The work site releases from main, and builds only when a commit changes
# work/ itself (a few times a week): its data comes live from GitHub, so pool
# and checklist updates need no build. Dependency bumps wait for the next one.
echo "VERCEL_GIT_COMMIT_REF=${VERCEL_GIT_COMMIT_REF:-}"
if [ "${VERCEL_GIT_COMMIT_REF:-}" != main ]; then
  echo "not main: skipping"
  exit 0
fi
if ! git rev-parse -q --verify HEAD^ >/dev/null ||
  ! git diff --quiet HEAD^ HEAD -- .; then
  echo "main changed the work site: building"
  exit 1
fi
echo "main left the work site alone: skipping"
exit 0

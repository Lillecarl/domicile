#!/usr/bin/env bash
# Vercel's Ignored Build Step: exit 0 skips the deployment, 1 builds it.
# Every build costs, so it builds only:
#
# - `site`, production (domicile-desktop.com). Checks the branch too, in case
#   Vercel leaves `VERCEL_ENV` out of this step.
# - `main` when its commit changes the site or what it builds from, for
#   work.domicile-desktop.com (src/work/hosts.ts).
echo "VERCEL_ENV=${VERCEL_ENV:-} VERCEL_GIT_COMMIT_REF=${VERCEL_GIT_COMMIT_REF:-}"
if [ "${VERCEL_ENV:-}" = production ] || [ "${VERCEL_GIT_COMMIT_REF:-}" = site ]; then
  echo "production: building"
  exit 1
fi
if [ "${VERCEL_GIT_COMMIT_REF:-}" = main ]; then
  if ! git rev-parse -q --verify HEAD^ >/dev/null ||
    ! git diff --quiet HEAD^ HEAD -- . ../platform/sdk ../package.json ../bun.lock; then
    echo "main changed the site: building"
    exit 1
  fi
  echo "main left the site alone: skipping"
  exit 0
fi
echo "not production: skipping"
exit 0

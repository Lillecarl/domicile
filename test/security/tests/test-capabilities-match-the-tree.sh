#!/usr/bin/env bash
# Checks that each package's package.json policy gives it exactly the
# capabilities its shipped code uses and lists exactly the network addresses it
# names, each with a kind and a reason. Code that reaches for something new
# adds it there, which the security gate holds for approval.
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec bun "$ROOT/src/tree-capabilities.ts"

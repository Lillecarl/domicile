# Reads a workflow's `paths:` filter and decides, as GitHub does, whether a
# changed path starts the workflow. Sourced by the tests that assert what each
# filter covers.
#
# GitHub filter rules: the last matching pattern wins, `!` negates, `*` stops
# at `/` and `**` does not. No assertion should depend on whether `a/**/b`
# matches `a/b`, which GitHub leaves ambiguous.

# Prints one event's `paths:` patterns from a workflow's top-level `on:` block,
# one per line.
#
# Parses by indentation: a plain `grep` for `- ` would also collect
# `branches:` entries and paths named in comments. Events are indented two
# spaces, `paths:` four, entries six.
paths_for() { # workflow, event
  awk -v want="$2" '
    /^on:/ { in_on = 1; next }
    in_on && /^[^[:space:]]/ { in_on = 0 }
    !in_on { next }
    /^[[:space:]]*#/ { next }
    /^[[:space:]]*$/ { next }
    # A two-space key is an event; it ends any paths list.
    /^  [^[:space:]]/ { event = $0; sub(/^  /, "", event); sub(/:.*/, "", event); in_paths = 0; next }
    # A four-space key is `paths:` or a sibling key.
    /^    [^[:space:]-]/ { key = $0; sub(/^    /, "", key); sub(/:.*/, "", key)
                           in_paths = (key == "paths" && event == want); next }
    in_paths && /^      - / {
      value = $0
      sub(/^      - /, "", value)
      sub(/[[:space:]]*$/, "", value)
      # Quotes let a pattern start with `!` in YAML; they are not part of it.
      gsub(/^"|"$/, "", value)
      gsub(/^'"'"'|'"'"'$/, "", value)
      print value
    }
  ' "$1"
}

# Converts one GitHub filter pattern to an extended regular expression.
#
# Every `**` form is replaced with an `@` placeholder before `*` is rewritten,
# so `[^/]*` cannot land inside a globstar. Paths and regexes never contain `@`.
glob_to_regex() {
  printf '%s' "$1" | sed \
    -e 's/[.^$+(){}|]/\\&/g' \
    -e 's/\[/\\[/g' \
    -e 's/\]/\\]/g' \
    -e 's|\*\*/|@GLOBSTARSLASH@|g' \
    -e 's|/\*\*|@SLASHGLOBSTAR@|g' \
    -e 's|\*\*|@GLOBSTAR@|g' \
    -e 's|\*|[^/]*|g' \
    -e 's|?|[^/]|g' \
    -e 's|@GLOBSTARSLASH@|(.*/)?|g' \
    -e 's|@SLASHGLOBSTAR@|/.*|g' \
    -e 's|@GLOBSTAR@|.*|g'
}

# Whether a path triggers a workflow with these patterns.
#
# Follows GitHub's rule: the last matching pattern wins, and a path matching
# nothing is excluded.
included() { # path, pattern...
  local path="$1"; shift
  local verdict=1 pattern negated regex
  for pattern in "$@"; do
    negated=0
    case "$pattern" in
      (!*) negated=1; pattern="${pattern#!}" ;;
    esac
    regex="$(glob_to_regex "$pattern")"
    if printf '%s\n' "$path" | grep -qE "^${regex}$"; then
      verdict=$((negated))
    fi
  done
  return "$verdict"
}

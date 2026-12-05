# shellcheck shell=bash
# Logs in to the services the repository's own scripts use, and asks for
# their one-time codes, the same way in every script. Source it.
#
# - gh_login: runs `gh auth login` unless gh is logged in to github.com.
# - npm_login: runs `npm login` unless npm is logged in.
# - npm_write <npm args>: runs an npm command that needs a one-time code.
#   Asks for a code the first time, then uses it for every call while npm
#   takes it, and asks for a fresh one only when npm turns it down (a code
#   lives about 30 s), retrying the call. A fresh code that is the one just
#   turned down is asked for again. When a call fails and npm is no longer
#   logged in, logs in again once and retries.
#
# Codes are read from stdin, after a prompt on stderr. npm gets no terminal
# from npm_write, so it fails rather than asking for a code itself.

# auth_code <service> [<refused code>]: asks for a one-time code for
# <service>, into AUTH_CODE. Fails when stdin ends first.
AUTH_CODE=
auth_code() {
  while true; do
    printf '%s one-time code: ' "$1" >&2
    read -r AUTH_CODE || {
      echo "no one-time code given" >&2
      return 1
    }
    if [ -z "$AUTH_CODE" ]; then
      continue
    fi
    if [ "$AUTH_CODE" != "${2:-}" ]; then
      return 0
    fi
    echo "that is the code $1 just turned down; wait for the next one" >&2
  done
}

gh_login() {
  if gh auth status --active --hostname github.com >/dev/null 2>&1; then
    return 0
  fi
  # gh won't log in over a token in the environment, and uses it over a login.
  if [ -n "${GH_TOKEN:-}${GITHUB_TOKEN:-}" ]; then
    echo "GitHub refuses the token in GH_TOKEN or GITHUB_TOKEN: unset it to log in, or replace it" >&2
    return 1
  fi
  echo "gh is not logged in to github.com; logging in" >&2
  gh auth login --hostname github.com --git-protocol https --web
}

# `npm login` needs the terminal, so it keeps stdin.
npm_login() {
  if npm whoami >/dev/null 2>&1; then
    return 0
  fi
  echo "npm is not logged in; logging in" >&2
  npm login
}

NPM_OTP=
NPM_OTP_REFUSED=
npm_write() {
  local out err relogged=
  out="$(mktemp)"
  err="$(mktemp)"
  while true; do
    if [ -z "$NPM_OTP" ]; then
      auth_code npm "$NPM_OTP_REFUSED" || {
        rm -f "$out" "$err"
        return 1
      }
      NPM_OTP="$AUTH_CODE"
    fi
    # Each attempt's output apart, so a failed one's (npm prints a --json
    # error on stdout) never reaches the caller's.
    if NPM_CONFIG_OTP="$NPM_OTP" npm "$@" </dev/null >"$out" 2>"$err"; then
      cat "$err" >&2
      cat "$out"
      rm -f "$out" "$err"
      return 0
    fi
    cat "$out" "$err" >&2
    if grep -qE 'EOTP|one-time password' "$err"; then
      echo "npm turned the code down; it has probably expired" >&2
      NPM_OTP_REFUSED="$NPM_OTP"
      NPM_OTP=
    # An ended login can read as E401, ENEEDAUTH or E404, so ask npm.
    elif [ -z "$relogged" ] && ! npm whoami >/dev/null 2>&1; then
      echo "npm's login has ended; logging in again" >&2
      relogged=yes
      # Its prompts on stderr, as the caller may be capturing stdout.
      npm login >&2 || {
        rm -f "$out" "$err"
        return 1
      }
    else
      rm -f "$out" "$err"
      return 1
    fi
  done
}

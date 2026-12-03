# shellcheck shell=bash
# Sourced by `npm-claim.sh`, `npm-claim-cleanup.sh` and `npm-trust-env.sh`.
#
# npm_write <npm args>: run an npm command that needs a one-time code. Every
# npm tool here writes through this, so they all ask the same way: for a code
# on stdin the first time, then that code for every call while npm takes it,
# and a fresh one only once npm turns it down (it lives about 30 s), retrying
# the call. A fresh code that is the one just turned down is asked for again.
# npm gets no terminal, so it fails rather than asking for a code itself.
NPM_OTP=
NPM_OTP_REFUSED=
npm_otp_next() {
  while true; do
    printf 'npm one-time code: ' >&2
    read -r NPM_OTP || return 1
    if [ -z "$NPM_OTP" ]; then
      continue
    fi
    if [ "$NPM_OTP" != "$NPM_OTP_REFUSED" ]; then
      return 0
    fi
    echo "that is the code npm just turned down; wait for the next one" >&2
  done
}
npm_write() {
  local err
  err="$(mktemp)"
  while true; do
    if [ -z "$NPM_OTP" ]; then
      npm_otp_next || { echo "no one-time code given" >&2; rm -f "$err"; return 1; }
    fi
    if NPM_CONFIG_OTP="$NPM_OTP" npm "$@" </dev/null 2>"$err"; then
      cat "$err" >&2
      rm -f "$err"
      return 0
    fi
    cat "$err" >&2
    if ! grep -qE 'EOTP|one-time password' "$err"; then
      rm -f "$err"
      return 1
    fi
    echo "npm turned the code down; it has probably expired" >&2
    NPM_OTP_REFUSED="$NPM_OTP"
    NPM_OTP=
  done
}

# npm_login: log in to npm unless already logged in. `npm login` needs the
# terminal, so it keeps stdin.
npm_login() {
  npm whoami >/dev/null 2>&1 || npm login
}

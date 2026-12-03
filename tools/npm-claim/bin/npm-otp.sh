# shellcheck shell=bash
# Sourced by `npm-claim.sh`, `npm-claim-cleanup.sh` and `npm-trust-env.sh`.
#
# npm_write <npm args>: run an npm command that needs a one-time code. Asks
# for one on stdin the first time, keeps it while npm takes it, and asks again
# whenever npm turns it down (it lives about 30 s), then retries. npm gets no
# terminal, so it fails rather than asking for a code itself.
#
# With NPM_OTP_COMMAND set, runs it for each code instead of asking, such as
# `op item get npm --otp` or `oathtool --totp -b "$(pass show npm/totp)"`.
# After a code is turned down it waits, up to a minute, for a new one.
NPM_OTP=
NPM_OTP_REFUSED=
npm_otp_next() {
  if [ -z "${NPM_OTP_COMMAND:-}" ]; then
    printf 'npm one-time code: ' >&2
    read -r NPM_OTP
    return
  fi
  local tries=0
  while true; do
    NPM_OTP="$(bash -c "$NPM_OTP_COMMAND")" || return 1
    [ -n "$NPM_OTP" ] && [ "$NPM_OTP" != "$NPM_OTP_REFUSED" ] && return 0
    tries=$((tries + 1))
    [ "$tries" -le 30 ] || return 1
    sleep "${NPM_OTP_WAIT:-2}"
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

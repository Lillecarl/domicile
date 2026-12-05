# @domicile-desktop/auth

`lib/auth.sh` logs the repository's own scripts in to GitHub and npm, and asks
for npm's one-time codes, so every script does it the same way. `approve`,
`npm-claim`, `npm-claim-cleanup` and `npm-trust-env` source it.

```sh
source "${DOMICILE_AUTH_LIB:-$(dirname "$0")/<path to>/tools/auth/lib/auth.sh}"
gh_login                      # gh auth login, unless gh is logged in
npm_login                     # npm login, unless npm is logged in
npm_write publish "$dir"      # npm, with a one-time code
```

- `npm_write` asks for a code the first time, uses it while npm takes it, and
  asks for a fresh one when npm turns it down, retrying the call. When a call
  fails and npm is no longer logged in, it logs in again once and retries.
  Only the call that worked writes to stdout.
- A nix app sets `DOMICILE_AUTH_LIB` to the library's store path.

## Test

```sh
bun run turbo test:shell --filter=@domicile-desktop/auth
```

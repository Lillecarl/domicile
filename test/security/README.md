# @domicile-desktop/test-security

The security gate. It fails a pull request whose changes need a person's
approval until that person signs an approval of its head.

```sh
bun run turbo test --filter=@domicile-desktop/test-security
```

## How it runs

- `.github/workflows/security-gate.yml` runs `src/main.ts` from main's checkout
  on `pull_request_target`, and again on each new comment.
- It reads the pull request as data: `git diff` against main and its comments.
  It never installs, builds or runs anything from the pull request.
- The `domicile-gate` GitHub App posts the `security-gate` commit status. Main's
  ruleset requires it from that app, with no bypass. The app's key is in the
  `gate` environment, which only main may use.

## Findings

| Rule | Flags |
|---|---|
| `sensitive-path` | A change to `.github/` (CI, its scripts and secrets' users) or to `test/security/` (the gate). |

## Approving

```sh
nix run github:cprussin/domicile#approve -- <pull request>
```

- Signs `domicile-gate approve`, the repository, the pull request and its head
  with your GPG key, and posts the signature as a comment.
- A push voids it: the signature names the head.
- `approvers.txt` lists the primary key fingerprints that may approve. Their
  public keys are downloaded on each run, so an extended or new subkey needs no
  change here.

## Setup

- A GitHub App `domicile-gate`, installed on this repository, with only
  "Commit statuses: write". Its client ID is the `GATE_APP_CLIENT_ID` variable
  and its private key the `GATE_APP_PRIVATE_KEY` secret, both in the `gate`
  environment.
- The `gate` environment's deployment branches: `main` only.
- A ruleset on main: require the `security-gate` status from `domicile-gate`,
  with an empty bypass list.

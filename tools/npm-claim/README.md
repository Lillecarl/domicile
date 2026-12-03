# @domicile-desktop/npm-claim

Claims new `@domicile-desktop/*` npm packages so `publish-packages.yml` can
publish them, then removes their placeholders once it has. Run by hand by an
owner of the scope; CI never runs them.

```sh
nix run github:cprussin/domicile#npm-claim -- @domicile-desktop/<name>...
nix run github:cprussin/domicile#npm-claim-cleanup -- @domicile-desktop/<name>...
```

- `bin/npm-claim.sh` publishes a placeholder `0.0.0-0` under the `placeholder`
  dist-tag and names `publish-packages.yml`, in the `publish` environment, its
  trusted publisher.
- `bin/npm-claim-cleanup.sh`, once CI has published an alpha, points `latest`
  at it unless a release holds `latest`, and unpublishes the placeholders.
- Both run `npm login` if needed, ask for an npm one-time code, keep it while
  npm takes it, and ask for a fresh one when npm turns it down
  (`bin/npm-otp.sh`).

## Test

```sh
bun run turbo test:shell --filter=@domicile-desktop/npm-claim
```

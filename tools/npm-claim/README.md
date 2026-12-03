# @domicile-desktop/npm-claim

Claims new `@domicile-desktop/*` npm packages so `publish-packages.yml` can
publish them, then removes their placeholders once it has. Run by hand by an
owner of the scope; CI never runs them.

```sh
nix run github:cprussin/domicile#npm-claim -- @domicile-desktop/<name>...
nix run github:cprussin/domicile#npm-claim-cleanup -- @domicile-desktop/<name>...
nix run github:cprussin/domicile#npm-trust-env [-- @domicile-desktop/<name>...]
```

- `bin/npm-claim.sh` publishes a placeholder `0.0.0-0` under the `placeholder`
  dist-tag and names `publish-packages.yml`, in the `publish` environment, its
  trusted publisher.
- `bin/npm-claim-cleanup.sh`, once CI has published an alpha, points `latest`
  at it unless a release holds `latest`, and unpublishes the placeholders.
- `bin/npm-trust-env.sh` makes `publish-packages.yml` in the `publish`
  environment the only trusted publisher of each package, every published one
  by default, revoking any other. It skips a package already set.
- Each logs in and asks for npm one-time codes through
  [`tools/auth`](/tools/auth/README.md).

## Test

```sh
bun run turbo test:shell --filter=@domicile-desktop/npm-claim
```

# @domicile-desktop/test-ci-workflows

Tests of the CI: the workflows under `.github/workflows` and the scripts under
`.github/scripts` they call.

## Test

```sh
bun run turbo test:shell --filter=@domicile-desktop/test-ci-workflows
```

- Each `tests/*.sh` is one check, run by
  [`test-runner`](../test-runner/README.md).
- None needs a Chromium tree, `crux` or the network.

# @domicile-desktop/test-runner

Runs a package's shell checks and reports each as passed, failed or skipped.

```sh
test-runner [--jobs N] tests/*.sh
```

- Checks run one at a time by default, since they may share fixed paths such
  as sockets.
- `--jobs N` runs up to N at once. A check with a `# test-runner: alone` line
  runs by itself after the rest; mark one that changes files other checks read.
- Verdicts print in the order the checks were given.
- The run ends with how long each check took, slowest first, then the tally.
  Checks run together under `--jobs` share one line.

A package hooks its checks into turbo with a `test:shell` script, which the
root `test` task runs:

```json
"scripts": { "test:shell": "test-runner tests/*.sh" }
```

## Verdicts

A check exits:

- `0` to pass. Its `PASS:` lines are printed under its `ok`.
- `77` when it cannot run here. It must print `SKIP: <reason>`; a skip with no
  reason fails.
- Anything else to fail. Its log's tail goes in the summary and the whole log
  is kept under `$DOMICILE_CHECK_LOG_DIR/domicile-check-logs/`.

A run that checked nothing fails.

| Variable | Effect |
|---|---|
| `DOMICILE_CHECK_STRICT=1` | A skip fails. CI sets it. |
| `DOMICILE_CHECK_ALLOW_SKIP` | Checks, space separated, that may still skip under `STRICT`. |
| `DOMICILE_CHECK_LOG_DIR` | Where failing logs are kept. Defaults to `$TMPDIR`. |

## Layout

| Path | What it is |
|---|---|
| `bin/test-runner.sh` | Runs its arguments, one at a time or `--jobs N` at once. |
| `src/report.sh` | The verdicts and tally, sourced by runners that order their own checks (the engine's `run-checks.sh`). |
| `src/skips.ts` | Scans every check's `exit 77` for a `SKIP:` line, covering skips a run never reaches. |

## Test

```sh
bun run turbo test --filter @domicile-desktop/test-runner
```

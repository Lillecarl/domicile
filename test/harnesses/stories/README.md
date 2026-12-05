# @domicile-desktop/test-harness-stories

What the Storybook harnesses (`test-harness-motion`, `test-harness-popovers`) share:

- `./storybook-config`: `storybookConfig(extra)`, a package's whole `.storybook/main.ts`. sdk-component-library's uses it too.
- `./harness`: `launched` (a Chromium, or a skip when there is none), `served` (the built Storybook on a free port), `storyUrl`, `named` and `said`. A harness stopped by SIGINT, SIGTERM or SIGHUP, as turbo stops its other tasks once one fails, dies of the signal rather than failing as though its page had closed; `test-harness-popovers`' `tests/test-a-stopped-harness-is-not-a-failure.sh` checks it.

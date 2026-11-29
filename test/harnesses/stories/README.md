# @domicile-desktop/test-harness-stories

What the Storybook harnesses (`test-harness-motion`, `test-harness-popovers`) share:

- `./storybook-config`: `storybookConfig(extra)`, a package's whole `.storybook/main.ts`. sdk-component-library's uses it too.
- `./harness`: `launched` (a Chromium, or a skip when there is none), `served` (the built Storybook on a free port), `storyUrl`, `named` and `said`.

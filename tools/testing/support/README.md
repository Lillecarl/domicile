# @domicile-desktop/test-support

Shared bun test setup for packages whose tests need a DOM, and the lock
screen's recorded system requests.

## Exports

- **`@domicile-desktop/test-support/preload`**: the setup module. It:
  - registers happy-dom's globals (`document`, `window`);
  - adds jest-dom matchers (`toBeInTheDocument`, …) to bun's `expect`;
  - runs Testing Library's `cleanup` after each test;
  - prints DOM nodes as markup in failed matchers (`src/node-inspection.ts`);
  - registers `<app>` as a known element (`src/app-element.ts`);
  - registers `<search>`, which happy-dom lacks (`src/search-element.ts`);
  - imports an SVG as a `data:` URL, as Vite inlines one
    (`src/svg-data-url.ts`);
  - leaves frames at their `src` without fetching, since only the engine serves
    `domicile://` pages.
- **`matchers.d.ts`** (the root `types` entry): types for the jest-dom matchers
  on `bun:test`'s `expect`.
- **`@domicile-desktop/test-support/lock-screen-readouts`**: the lock screen's
  recorded system requests (`platform/core/protocol/wire/`) and a host that
  records what a library sends.
- **`@domicile-desktop/test-support/popup-layout`**: fakes the layout base-ui's
  positioner reads, so a test can check where a popup lands.
- **`@domicile-desktop/test-support/rest-on`**: `restOn(trigger, restMs?)`
  rests the pointer on a trigger until its tooltip opens, on fake timers, so
  the test waits on no clock. `restMs` is Base UI's 600 ms unless the tooltip
  sets its own delay.

## Usage

In the consuming package's `bunfig.toml`:

```toml
[test]
preload = ["@domicile-desktop/test-support/preload"]
```

In its `tsconfig.json`:

```json
{ "compilerOptions": { "types": ["bun", "@domicile-desktop/test-support"] } }
```

## Test

```sh
bun run --filter @domicile-desktop/test-support test:unit
bun run --filter @domicile-desktop/test-support test:types
```

Consumers' test suites also exercise the preload.

## Checks

- `tests/test-no-test-waits-on-a-longer-timeout.sh`: no test gives a Testing
  Library query or `waitFor` its own `timeout`; a delay runs on fake timers.

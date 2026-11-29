# @domicile-desktop/manganese-portal-dialogs

Every dialog applications ask for through xdg-desktop-portal, in one React component a shell mounts once.

## Use

```tsx
import { PortalDialogs } from "@domicile-desktop/manganese-portal-dialogs";
import { useDomicile } from "@domicile-desktop/sdk-react/domicile-provider";

const Dialogs = () => <PortalDialogs domicile={useDomicile()} />;
```

- It shows one dialog at a time, oldest first, with a screenshot, color pick
  or screen cast stacked over it, and refuses kinds it has no dialog for.
- `dialogs` swaps in the shell's own component for any kind, typed by
  `PortalDialogProps<K>` from `@domicile-desktop/manganese-portal-dialog/portal-dialog-props`.
  See [Choosing dialogs](/docs/PORTALS.md#choosing-dialogs).
- It draws an indicator for each session that captures or controls input, and
  a toolbar for the shell's own screen recording.
- Each dialog comes from its portal's `@domicile-desktop/manganese-portal-dialog-<name>`
  package, on the shared pieces in
  [`@domicile-desktop/manganese-portal-dialog`](../manganese-portal-dialog/README.md).
- It loads a prebuilt stylesheet for every dialog, so a shell needs no Panda
  step. A shell that runs Panda includes
  `packages/manganese-portal-dialog*/src` beside the component library's.

See [PORTALS.md](/docs/PORTALS.md) for the props and each interface.

## Scripts

```sh
bun run start:dev        # Storybook on port 4003
bun run build:storybook  # build Storybook into storybook-static/
bun run turbo test --filter @domicile-desktop/manganese-portal-dialogs
```

# @domicile-desktop/example-shell-effects

A shell that builds the r/unixporn reference effects from
[MOTION.md](../../../docs/architecture/MOTION.md#reference-effects) with the
SDK's shader effects alone. The guide is
[SHELL-SHADER-EFFECTS.md](../../../docs/SHELL-SHADER-EFFECTS.md).

| Effect | File | Built with |
|---|---|---|
| Smoke | `src/smoke.ts` | fragment effect, a noise image, `outset: "screen"` |
| Cloth | `src/cloth.ts`, `src/cloth-simulation.ts` | grid mesh, points set each frame with `update` |
| Swarm | `src/swarm.ts` | instanced mesh, one fleck per instance |
| Liquid glass | `src/liquid-glass.ts` | `backdrop-filter` fragment effect with an outset |
| Cube | `src/cube.ts` | CSS 3D transforms, a `cube-face` effect for the shading |

`src/index.ts` is the shell: four workspaces on a cube, a liquid glass bar
that picks the close effect, and the close effect on every window that goes.

- Meta+1 to Meta+4 turn the cube to a workspace.
- Meta+Shift+Q closes the focused window.
- Meta+Return opens `kitty`. The bar's box runs any command.
- `domicile send-shell` runs the same commands, for scripts and agents:
  `workspace 2`, `close-effect cloth`, `kill`.

It draws no lock screen, so it cannot be unlocked once the desktop locks, as it
does before the machine sleeps. Add one before you use it as your desktop:
[Locking](../../../docs/SHELL-IDLE-AND-LOCK.md#locking).

## Run

Inside a desktop, from a checkout:

```sh
domicile load-shell ./examples/shells/effects/src/index.ts
```

- Domicile builds it against its own SDK.
- The effects need a GPU. Without one, windows close with none.
- It runs only inside a full checkout, as a workspace package. To use it
  elsewhere, copy `src/` into a shell of your own and depend on
  `@domicile-desktop/sdk` and `@cprussin/option-result`.

## Test

```sh
bun run test:unit    # the effects' uniforms and limits, the cloth, the cube
bun run test:types
```

`tools/builder`'s tests build the shell. The SkSL compiles only
in the engine.

## Why it is a workspace package

The rest of `examples/` is outside the bun workspace, so nothing there runs
`bun test` or `tsc`. The effects are worth testing, so this is a private
workspace package.

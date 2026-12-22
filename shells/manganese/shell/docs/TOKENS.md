# Tokens

<!-- Generated from Panda's output by `bun shells/manganese/shell/tests/tokens-doc.ts`. Do not edit. -->

Every token manganese's `theme` option can override, by path, with its
value in each condition. `{path}` is another token. `Value` is the dark
theme's, and every condition's where its column is empty. See
[Theming](/docs/guidelines/STYLING.md#theming) for the option and which
tokens are a stable contract.

## animations

| Token | Value |
|---|---|
| `animations.bounce` | `bounce 1s infinite` |
| `animations.ping` | `ping 1s cubic-bezier(0, 0, 0.2, 1) infinite` |
| `animations.pulse` | `pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite` |
| `animations.spin` | `spin 1s linear infinite` |

## aspectRatios

| Token | Value |
|---|---|
| `aspectRatios.golden` | `1.618 / 1` |
| `aspectRatios.landscape` | `4 / 3` |
| `aspectRatios.portrait` | `3 / 4` |
| `aspectRatios.square` | `1 / 1` |
| `aspectRatios.ultrawide` | `18 / 5` |
| `aspectRatios.video` | `16 / 9` |
| `aspectRatios.wide` | `16 / 9` |

## blurs

| Token | Value |
|---|---|
| `blurs.2xl` | `40px` |
| `blurs.3xl` | `64px` |
| `blurs.lg` | `16px` |
| `blurs.md` | `12px` |
| `blurs.sm` | `8px` |
| `blurs.xl` | `24px` |
| `blurs.xs` | `4px` |

## borders

| Token | Value |
|---|---|
| `borders.none` | `none` |

## borderWidths

| Token | Value |
|---|---|
| `borderWidths.fauxBold` | `0.05em` |
| `borderWidths.fauxMedium` | `0.025em` |

## breakpoints

Media queries take these when the CSS is built, so an override changes nothing.

| Token | Value |
|---|---|
| `breakpoints.2xl` | `96rem` |
| `breakpoints.lg` | `64rem` |
| `breakpoints.md` | `48rem` |
| `breakpoints.sm` | `40rem` |
| `breakpoints.xl` | `80rem` |

## colors

- `colors.amber.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.blue.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.colorPalette.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.cyan.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.emerald.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.fuchsia.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.gray.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.green.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.indigo.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.lime.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.mauve.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.mist.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.neutral.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.olive.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.orange.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.pink.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.purple.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.red.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.rose.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.sky.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.slate.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.stone.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.taupe.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.teal.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.violet.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.yellow.{50,100,200,300,400,500,600,700,800,900,950}`
- `colors.zinc.{50,100,200,300,400,500,600,700,800,900,950}`

| Token | Value | Light | High contrast | Light, high contrast |
|---|---|---|---|---|
| `colors.accent` | `{colors.cyan.500}` | `{colors.cyan.700}` |  |  |
| `colors.accentTint` | `color-mix(in oklab, {colors.accent} 16%, transparent)` |  |  |  |
| `colors.agent` | `{colors.violet.600}` |  |  |  |
| `colors.agentPaused` | `{colors.amber.700}` |  |  |  |
| `colors.agentPointerPaused` | `{colors.neutral.500}` |  |  |  |
| `colors.backdrop` | `rgb(from black r g b / 70%)` |  |  |  |
| `colors.background` | `{colors.neutral.900}` | `{colors.neutral.50}` |  |  |
| `colors.black` | `#000` |  |  |  |
| `colors.border` | `color-mix(in oklab, {colors.foreground} 18%, {colors.background})` |  | `color-mix(in oklab, {colors.foreground} 45%, {colors.background})` |  |
| `colors.borderStrong` | `color-mix(in oklab, {colors.foreground} 25%, {colors.background})` |  | `color-mix(in oklab, {colors.foreground} 60%, {colors.background})` |  |
| `colors.card` | `color-mix(in oklab, {colors.foreground} 6%, {colors.background})` |  |  |  |
| `colors.chrome` | `color-mix(in oklab, {colors.foreground} 14%, {colors.background})` | `{colors.white}` |  |  |
| `colors.colorPalette` |  |  |  |  |
| `colors.current` | `currentcolor` |  |  |  |
| `colors.danger` | `{colors.red.500}` | `{colors.red.600}` |  |  |
| `colors.dangerSoft` | `color-mix(in oklab, {colors.danger} 70%, {colors.background})` |  |  |  |
| `colors.divider` | `color-mix(in oklab, currentcolor 12%, transparent)` |  |  |  |
| `colors.dropTint` | `color-mix(in oklab, {colors.accent} 30%, transparent)` |  |  |  |
| `colors.fill` | `color-mix(in oklab, currentcolor 8%, transparent)` |  |  |  |
| `colors.fillHover` | `color-mix(in oklab, currentcolor 14%, transparent)` |  |  |  |
| `colors.fillOverPhoto` | `color-mix(in oklab, white 16%, transparent)` |  |  |  |
| `colors.fillOverPhotoOn` | `color-mix(in oklab, white 24%, transparent)` |  |  |  |
| `colors.fillSelected` | `color-mix(in oklab, currentcolor 10%, transparent)` |  |  |  |
| `colors.fillSubtle` | `color-mix(in oklab, currentcolor 5%, transparent)` |  |  |  |
| `colors.foreground` | `{colors.neutral.200}` | `{colors.neutral.900}` | `{colors.neutral.50}` | `{colors.neutral.950}` |
| `colors.glass` | `color-mix(in oklab, {colors.card} 62%, transparent)` | `color-mix(in oklab, {colors.white} 86%, transparent)` |  |  |
| `colors.glassEdge` | `color-mix(in oklab, {colors.foreground} 16%, transparent)` |  |  |  |
| `colors.glassSheen` | `color-mix(in oklab, {colors.foreground} 40%, transparent)` |  |  |  |
| `colors.muted` | `color-mix(in oklab, {colors.foreground} 65%, {colors.background})` |  | `color-mix(in oklab, {colors.foreground} 80%, {colors.background})` |  |
| `colors.onAgent` | `white` |  |  |  |
| `colors.onDanger` | `white` |  |  |  |
| `colors.onPhoto` | `white` |  |  |  |
| `colors.onPhotoInverse` | `black` |  |  |  |
| `colors.overviewTileHover` | `color-mix(in oklab, {colors.onPhoto} 40%, transparent)` |  |  |  |
| `colors.page` | `{colors.background}` | `color-mix(in oklab, {colors.foreground} 5%, {colors.background})` |  |  |
| `colors.panelOverPhoto` | `rgb(from black r g b / 75%)` |  |  |  |
| `colors.private` | `{colors.violet.400}` | `{colors.violet.700}` |  |  |
| `colors.raised` | `{colors.card}` | `{colors.background}` |  |  |
| `colors.skeleton` | `color-mix(in oklab, {colors.foreground} 25%, {colors.background})` |  |  |  |
| `colors.success` | `{colors.green.500}` | `{colors.green.700}` |  |  |
| `colors.syntaxType` | `color-mix(in oklab, {colors.warning} 60%, {colors.danger})` |  |  |  |
| `colors.syntaxVariable` | `color-mix(in oklab, {colors.accent} 55%, {colors.foreground})` |  |  |  |
| `colors.tabEdgeNested` | `color-mix(in oklab, {colors.foreground} 40%, {colors.background})` |  |  |  |
| `colors.tabHiddenTitle` | `{colors.muted}` |  |  |  |
| `colors.tabHover` | `color-mix(in oklab, {colors.tabOpen} 60%, {colors.tabRail})` |  |  |  |
| `colors.tabLeaf` | `color-mix(in oklab, {colors.accent} 45%, {colors.chrome})` |  |  |  |
| `colors.tabOpen` | `{colors.chrome}` |  |  |  |
| `colors.tabRail` | `color-mix(in oklab, {colors.card} 45%, {colors.background})` | `color-mix(in oklab, {colors.foreground} 10%, {colors.background})` |  |  |
| `colors.tabWell` | `{colors.tabOpen}` | `color-mix(in oklab, {colors.foreground} 14%, {colors.background})` |  |  |
| `colors.textFaint` | `color-mix(in oklab, currentcolor 65%, transparent)` |  |  |  |
| `colors.textSoft` | `color-mix(in oklab, currentcolor 75%, transparent)` |  |  |  |
| `colors.transparent` | `oklch(0 0 0 / 0)` |  |  |  |
| `colors.warning` | `{colors.amber.500}` | `{colors.amber.700}` |  |  |
| `colors.white` | `#fff` |  |  |  |

## durations

| Token | Value |
|---|---|
| `durations.crossfade` | `2s` |
| `durations.fast` | `150ms` |
| `durations.faster` | `100ms` |
| `durations.fastest` | `50ms` |
| `durations.levelToast` | `2s` |
| `durations.normal` | `200ms` |
| `durations.notice` | `1.5s` |
| `durations.ping` | `2s` |
| `durations.pulse` | `1.5s` |
| `durations.slow` | `300ms` |
| `durations.slower` | `400ms` |
| `durations.slowest` | `500ms` |
| `durations.spin` | `1s` |
| `durations.springs.bouncy` | `710ms` |
| `durations.springs.smooth` | `513ms` |
| `durations.springs.snappy` | `355ms` |
| `durations.wipe` | `1.6s` |

## easings

| Token | Value |
|---|---|
| `easings.default` | `cubic-bezier(0.4, 0, 0.2, 1)` |
| `easings.emphasized` | `cubic-bezier(0.2, 0, 0, 1)` |
| `easings.in` | `cubic-bezier(0.4, 0, 1, 1)` |
| `easings.in-out` | `cubic-bezier(0.4, 0, 0.2, 1)` |
| `easings.linear` | `linear` |
| `easings.out` | `cubic-bezier(0, 0, 0.2, 1)` |
| `easings.outBack` | `cubic-bezier(0.34, 1.8, 0.64, 1)` |
| `easings.outQuart` | `cubic-bezier(0.25, 1, 0.5, 1)` |
| `easings.springs.bouncy` | `linear(0, 0.0184, 0.0684, 0.1426, 0.2338, 0.3358, 0.443, 0.5506, 0.6548, 0.7523, 0.841, 0.9194, 0.9864, 1.0417, 1.0856, 1.1184, 1.1411, 1.1547, 1.1603, 1.1592, 1.1526, 1.1417, 1.1278, 1.1119, 1.0948, 1.0775, 1.0605, 1.0445, 1.0298, 1.0167, 1.0053, 0.9959, 0.9882, 0.9824, 0.9783, 0.9757, 0.9744, 0.9743, 0.9751, 0.9766, 0.9787, 0.9812, 0.9839, 0.9867, 0.9894, 0.9921, 0.9945, 0.9967, 0.9986, 1.0002, 1.0015, 1.0026, 1.0033, 1.0038, 1.0041, 1.0041, 1.0041, 1.0038, 1.0035, 1.0031, 1.0027, 1.0023, 1.0018, 1.0014, 1)` |
| `easings.springs.smooth` | `linear(0, 0.0095, 0.0344, 0.0706, 0.1144, 0.1633, 0.215, 0.2679, 0.3208, 0.3727, 0.4229, 0.4709, 0.5164, 0.5593, 0.5994, 0.6366, 0.6711, 0.7029, 0.732, 0.7587, 0.7831, 0.8053, 0.8254, 0.8436, 0.8601, 0.875, 0.8884, 0.9005, 0.9113, 0.921, 0.9297, 0.9375, 0.9445, 0.9507, 0.9563, 0.9612, 0.9656, 0.9696, 0.973, 0.9761, 0.9789, 0.9813, 0.9835, 0.9854, 0.9871, 0.9887, 0.99, 0.9912, 0.9922, 0.9931, 0.994, 0.9947, 0.9953, 0.9959, 0.9964, 0.9968, 0.9972, 0.9975, 0.9978, 0.9981, 0.9983, 0.9985, 0.9987, 0.9989, 1)` |
| `easings.springs.snappy` | `linear(0, 0.0095, 0.0344, 0.0706, 0.1145, 0.1633, 0.215, 0.268, 0.3208, 0.3727, 0.4229, 0.471, 0.5165, 0.5594, 0.5994, 0.6367, 0.6712, 0.7029, 0.7321, 0.7588, 0.7832, 0.8053, 0.8255, 0.8437, 0.8602, 0.875, 0.8884, 0.9005, 0.9113, 0.9211, 0.9298, 0.9376, 0.9445, 0.9507, 0.9563, 0.9612, 0.9656, 0.9696, 0.9731, 0.9762, 0.9789, 0.9814, 0.9835, 0.9854, 0.9872, 0.9887, 0.99, 0.9912, 0.9922, 0.9931, 0.994, 0.9947, 0.9953, 0.9959, 0.9964, 0.9968, 0.9972, 0.9975, 0.9978, 0.9981, 0.9983, 0.9985, 0.9987, 0.9989, 1)` |

## fonts

| Token | Value |
|---|---|
| `fonts.body` | `var(--desktop-font, Inter), Inter, ui-sans-serif, system-ui, sans-serif` |
| `fonts.mono` | `ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Monaco, Consolas, monospace` |
| `fonts.sans` | `ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji"` |
| `fonts.serif` | `ui-serif, Georgia, Cambria, "Times New Roman", Times, serif` |

## fontSizes

| Token | Value |
|---|---|
| `fontSizes.2xl` | `1.5rem` |
| `fontSizes.2xs` | `0.5rem` |
| `fontSizes.3xl` | `1.875rem` |
| `fontSizes.4xl` | `2.25rem` |
| `fontSizes.5xl` | `3rem` |
| `fontSizes.6xl` | `3.75rem` |
| `fontSizes.7xl` | `4.5rem` |
| `fontSizes.8xl` | `6rem` |
| `fontSizes.9xl` | `8rem` |
| `fontSizes.badge` | `0.5625rem` |
| `fontSizes.lg` | `1.125rem` |
| `fontSizes.md` | `1rem` |
| `fontSizes.overline` | `0.6875rem` |
| `fontSizes.sm` | `0.875rem` |
| `fontSizes.ui` | `0.8125rem` |
| `fontSizes.xl` | `1.25rem` |
| `fontSizes.xs` | `0.75rem` |

## fontWeights

| Token | Value |
|---|---|
| `fontWeights.black` | `900` |
| `fontWeights.bold` | `700` |
| `fontWeights.extrabold` | `800` |
| `fontWeights.extralight` | `200` |
| `fontWeights.light` | `300` |
| `fontWeights.medium` | `500` |
| `fontWeights.normal` | `400` |
| `fontWeights.semibold` | `600` |
| `fontWeights.thin` | `100` |

## gradients

| Token | Value |
|---|---|
| `gradients.scrimOverPhoto` | `linear-gradient(to bottom, rgb(from black r g b / 85%), rgb(from black r g b / 55%) 65%, transparent)` |

## letterSpacings

| Token | Value |
|---|---|
| `letterSpacings.normal` | `0em` |
| `letterSpacings.tight` | `-0.025em` |
| `letterSpacings.tighter` | `-0.05em` |
| `letterSpacings.wide` | `0.025em` |
| `letterSpacings.wider` | `0.05em` |
| `letterSpacings.widest` | `0.1em` |

## lineHeights

| Token | Value |
|---|---|
| `lineHeights.loose` | `2` |
| `lineHeights.none` | `1` |
| `lineHeights.normal` | `1.5` |
| `lineHeights.relaxed` | `1.625` |
| `lineHeights.snug` | `1.375` |
| `lineHeights.tight` | `1.25` |

## opacity

| Token | Value |
|---|---|
| `opacity.disabled` | `0.6` |
| `opacity.dragging` | `0.4` |
| `opacity.inactive` | `0.35` |
| `opacity.pulseMin` | `0.3` |

## radii

| Token | Value |
|---|---|
| `radii.2xl` | `1rem` |
| `radii.3xl` | `1.5rem` |
| `radii.4xl` | `2rem` |
| `radii.full` | `9999px` |
| `radii.lg` | `0.5rem` |
| `radii.md` | `0.375rem` |
| `radii.sm` | `0.25rem` |
| `radii.tabBottom` | `0` |
| `radii.tabTop` | `{radii.md}` |
| `radii.xl` | `0.75rem` |
| `radii.xs` | `0.125rem` |

## shadows

| Token | Value | Light |
|---|---|---|
| `shadows.2xl` | `0 25px 50px -12px rgb(0 0 0 / 0.25)` |  |
| `shadows.2xs` | `0 1px rgb(0 0 0 / 0.05)` |  |
| `shadows.focusGlow` | `0 0 0 1px color-mix(in oklab, {colors.accent} 70%, transparent), 0 0 {spacing.9} color-mix(in oklab, {colors.accent} 45%, transparent), {shadows.lifted}` | `0 0 0 {spacing.0.75} {colors.accent}, 0 0 0 {spacing.1.25} color-mix(in oklab, {colors.accent} 35%, {colors.background}), 0 0 {spacing.6} {spacing.1.5} color-mix(in oklab, {colors.accent} 50%, transparent), {shadows.lifted}` |
| `shadows.inner` | `inset 0 2px 4px 0 rgb(0 0 0 / 0.05)` |  |
| `shadows.inset-2xs` | `inset 0 1px rgb(0 0 0 / 0.05)` |  |
| `shadows.inset-sm` | `inset 0 2px 4px rgb(0 0 0 / 0.05)` |  |
| `shadows.inset-xs` | `inset 0 1px 1px rgb(0 0 0 / 0.05)` |  |
| `shadows.lg` | `0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)` |  |
| `shadows.lifted` | `0 6px 24px rgb(from black r g b / 50%)` | `0 6px 24px rgb(from black r g b / 15%)` |
| `shadows.md` | `0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)` |  |
| `shadows.modal` | `0 20px 48px rgb(from black r g b / 60%)` |  |
| `shadows.sm` | `0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)` |  |
| `shadows.textOverPhoto` | `0 1px 2px rgb(from black r g b / 80%)` |  |
| `shadows.xl` | `0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)` |  |
| `shadows.xs` | `0 1px 2px 0 rgb(0 0 0 / 0.05)` |  |

## sizes

- `sizes.0` to `sizes.1000` in quarter steps (4001 tokens), each step `0.25rem`: `sizes.0.5` is `0.125rem`.

| Token | Value |
|---|---|
| `sizes.2xl` | `42rem` |
| `sizes.3xl` | `48rem` |
| `sizes.4xl` | `56rem` |
| `sizes.5xl` | `64rem` |
| `sizes.6xl` | `72rem` |
| `sizes.7xl` | `80rem` |
| `sizes.8xl` | `90rem` |
| `sizes.breakpoint-2xl` | `96rem` |
| `sizes.breakpoint-lg` | `64rem` |
| `sizes.breakpoint-md` | `48rem` |
| `sizes.breakpoint-sm` | `40rem` |
| `sizes.breakpoint-xl` | `80rem` |
| `sizes.fit` | `fit-content` |
| `sizes.full` | `100%` |
| `sizes.lg` | `32rem` |
| `sizes.max` | `max-content` |
| `sizes.md` | `28rem` |
| `sizes.min` | `min-content` |
| `sizes.prose` | `60ch` |
| `sizes.sm` | `24rem` |
| `sizes.xl` | `36rem` |
| `sizes.xs` | `20rem` |

## spacing

- `spacing.0` to `spacing.1000` in quarter steps (4001 tokens), each step `0.25rem`: `spacing.0.5` is `0.125rem`.
- `spacing.-0.25` to `spacing.-1000`, and `spacing.-` before any other name, negate the token of the same name, and share its custom property: override the positive token.

| Token | Value |
|---|---|
| `spacing.tabGap` | `{spacing.1}` |
| `spacing.tabInset` | `0px` |

## zIndex

| Token | Value |
|---|---|
| `zIndex.lock` | `2147483647` |
| `zIndex.modal` | `2147483646` |
| `zIndex.modalBackdrop` | `2147483645` |
| `zIndex.toast` | `199` |

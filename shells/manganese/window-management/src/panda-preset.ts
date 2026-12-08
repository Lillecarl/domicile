import { definePreset } from "@pandacss/dev";

// A float swapping depth with one it overlaps: it moves apart, swaps depth at
// the furthest point, and moves back. See `shuffledBy` and `restacking.ts`.
//
// The move and the depth are two animations. The compositor thread can run the
// move only if `z-index` is not in it.
//
// Each is defined once and registered under two names; see `nextShuffle`.
const RESTACKING = {
  "0%": { transform: "translate(0, 0)" },
  "50%": { transform: "translate(var(--restack-x), var(--restack-y))" },
  "100%": { transform: "translate(0, 0)" },
};

// The new depth is set at 51% so it lands right after the furthest point.
// Interpolated from 50% to 100%, it would change too late, after the windows
// overlap again.
// main-thread animation: steps the depth once at 51%; nothing eases.
const RESTACKING_DEPTH = {
  "0%, 50%": { zIndex: "var(--restack-from)" },
  "51%, 100%": { zIndex: "var(--restack-to)" },
};

// The scratchpad is a drop-down: a window shown from it slides down from above
// the screen's top edge, `--lift` away (see `slidAcross`). It is clear of the
// edge only in the last stretch, so it fades in there and does not show on a
// screen above. Stowing slides it back up the same way.
const SCRATCHPAD_DROP = {
  "0%": {
    opacity: "0",
    transform: "translateY(calc(-1 * var(--lift)))",
  },
  "15%": { opacity: "1" },
  "100%": { opacity: "1", transform: "translateY(0)" },
};
const SCRATCHPAD_STOW = {
  "0%": { opacity: "1", transform: "translateY(0)" },
  "85%": { opacity: "1" },
  "100%": {
    opacity: "0",
    transform: "translateY(calc(-1 * var(--lift)))",
  },
};

/**
 * Where a window travels to, scaled to `scale` unless its travel sizes it.
 * See `traveled`.
 */
const traveledTo = (scale: string): string =>
  `translate(var(--travel-x, 0px), var(--travel-y, 0px)) scale(var(--travel-scale, ${scale}))`;

const TRAVELED_TO_085 = traveledTo("0.85");
const TRAVELED_TO_06 = traveledTo("0.6");

// A workspace switch slides every window on the workspace by one screen width
// (`--workspace-width`; see `slidAcross`). The arriving workspace starts where
// the leaving one ends, so they never overlap and nothing needs to fade.
//
// A switch turned back is a switch the other way (see `rewoundAfter`).
const ARRIVING_FROM_END = {
  "0%": { transform: "translateX(var(--workspace-width))" },
  "100%": { transform: "translateX(0)" },
};
const ARRIVING_FROM_START = {
  "0%": { transform: "translateX(calc(-1 * var(--workspace-width)))" },
  "100%": { transform: "translateX(0)" },
};
const LEAVING_TO_END = {
  "0%": { transform: "translateX(0)" },
  "100%": { transform: "translateX(var(--workspace-width))" },
};
const LEAVING_TO_START = {
  "0%": { transform: "translateX(0)" },
  "100%": { transform: "translateX(calc(-1 * var(--workspace-width)))" },
};

/**
 * `slide` with the `slide-blur` effect over it: sharp at either end and
 * blurred most at a fifth of the way, where a spring moves fastest. Only
 * `filter` has a keyframe there, so the slide still eases in one go.
 */
const blurred = (slide: Record<"0%" | "100%", { transform: string }>) => ({
  "0%": {
    ...slide["0%"],
    filter: "domicile-shader(slide-blur, 0, var(--device-pixel-ratio))",
  },
  "20%": {
    filter: "domicile-shader(slide-blur, 12, var(--device-pixel-ratio))",
  },
  "100%": {
    ...slide["100%"],
    filter: "domicile-shader(slide-blur, 0, var(--device-pixel-ratio))",
  },
});

// The scratchpad backdrop fades in with a window's drop, and out with its
// stow.
const BACKDROP_FADE = {
  "0%": { opacity: "0" },
  "100%": { opacity: "1" },
};
const BACKDROP_FADE_OUT = {
  "0%": { opacity: "1" },
  "100%": { opacity: "0" },
};

/**
 * Keyframes and tokens for windows: opening, closing, restacking, workspace
 * switches, the scratchpad and the tab face.
 */
export const windowManagementPreset = definePreset({
  // A shader effect the shell lists on `<html>` as one that may draw: its
  // switch is on, motion is not reduced, and the GPU compiled and kept it.
  // See `WINDOW_EFFECTS` and the shell's `useShaderEffects`.
  conditions: {
    extend: {
      depthOfField: "[data-shader-effects~=depth-of-field] &",
      slideBlur: "[data-shader-effects~=slide-blur] &",
    },
  },
  name: "@domicile-desktop/manganese-window-management",
  theme: {
    extend: {
      keyframes: {
        backdropHiding: BACKDROP_FADE_OUT,
        backdropShowing: BACKDROP_FADE,
        // A drop indicator's box fades out where it was as the line between
        // two tabs fades in; see `DropIndicator`.
        dropBoxFading: {
          "0%": { opacity: "1" },
          "100%": { opacity: "0" },
        },
        dropLineShowing: BACKDROP_FADE,
        // The overview's picker and its rings fade in as it opens. See
        // `overview/`.
        overviewShowing: BACKDROP_FADE,
        // A video in picture-in-picture grows out of its place in its page,
        // and shrinks back into it (see `PictureInPictureFloats`).
        pictureInPictureGrowing: {
          "0%": {
            transform:
              "translate(var(--pip-x), var(--pip-y)) scale(var(--pip-scale))",
          },
          "100%": { transform: "none" },
        },
        // Once its video left: it fades where it is, in its page's place
        // when it shrank back there.
        pictureInPictureLeaving: {
          "0%": {
            opacity: "1",
            transform:
              "translate(var(--pip-x, 0px), var(--pip-y, 0px)) scale(var(--pip-scale, 1))",
          },
          "100%": {
            opacity: "0",
            transform:
              "translate(var(--pip-x, 0px), var(--pip-y, 0px)) scale(var(--pip-scale, 1))",
          },
        },
        pictureInPictureReturning: {
          "0%": { transform: "none" },
          "100%": {
            transform:
              "translate(var(--pip-x), var(--pip-y)) scale(var(--pip-scale))",
          },
        },
        // Its shadow fades in and out with it, on a layer of its own.
        pictureInPictureShadowIn: {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
        pictureInPictureShadowOut: {
          "0%": { opacity: "1" },
          "100%": { opacity: "0" },
        },
        // The ring and shadow around a tab's contents (see `TabEdge`). They
        // scale with the contents, and fade in as the contents start to
        // close or out as they finish growing, so the shadow never comes or
        // goes in one frame.
        tabEdgeClosing: {
          "0%": { opacity: "0", transform: "scale(1)" },
          "30%": { opacity: "1" },
          "100%": { opacity: "0", transform: "scale(0.95)" },
        },
        tabEdgeOpening: {
          "0%": { opacity: "0", transform: "scale(0.15)" },
          "70%": { opacity: "1" },
          "100%": { opacity: "0", transform: "scale(1)" },
        },
        windowArrivingFromEnd: ARRIVING_FROM_END,
        windowArrivingFromEndBlurred: blurred(ARRIVING_FROM_END),
        windowArrivingFromStart: ARRIVING_FROM_START,
        windowArrivingFromStartBlurred: blurred(ARRIVING_FROM_START),
        // A closing window, or a closing tab's contents: a fade and a slight
        // shrink about the frame's middle. The fade does the work.
        windowClosing: {
          "0%": { opacity: "1", transform: "scale(1)" },
          "100%": { opacity: "0", transform: "scale(0.95)" },
        },
        // A closing tab collapses along its strip: `--collapse-x` in a tabbed
        // container, `--collapse-y` in a stack; see `collapsedAlong`. Only
        // the bar plays it; the contents play `windowClosing` over the tab
        // they uncover (see `movingStyles`).
        windowClosingTab: {
          "0%": { opacity: "1", transform: "scale(1, 1)" },
          "100%": {
            opacity: "0",
            transform: "scale(var(--collapse-x, 1), var(--collapse-y, 1))",
          },
        },
        // A tab switch: the revealed tab fades in over the hidden one; see
        // `tab-switch.ts`.
        //
        // Both hold a fixed depth throughout (see `placement.ts`). Otherwise
        // the hidden tab would keep the shown tab's depth until the fade ends
        // (`settlingStyles`) and could draw over the tab being revealed.
        // main-thread animation: holds a fixed depth for the motion; the value
        // never changes, so nothing repaints.
        windowConcealing: {
          "0%": { zIndex: "-1" },
          "100%": { zIndex: "-1" },
        },
        windowDropping: SCRATCHPAD_DROP,
        // Holds a window at the tiled depth. The tab a close uncovers, and the
        // tab a switch reveals, keep it while the other tab fades over or
        // under them, whatever `settlingStyles` does with their depth, so no
        // other hidden tab shows through.
        // main-thread animation: holds a fixed depth for the motion; the value
        // never changes, so nothing repaints.
        windowHeldTiled: {
          "0%": { zIndex: "0" },
          "100%": { zIndex: "0" },
        },
        windowLeavingToEnd: LEAVING_TO_END,
        windowLeavingToEndBlurred: blurred(LEAVING_TO_END),
        windowLeavingToStart: LEAVING_TO_START,
        windowLeavingToStartBlurred: blurred(LEAVING_TO_START),
        // A window opening fades and scales up to its laid-out box.
        //
        // Uses a transform, not the box size: an `<app>`'s box sets its
        // client's configured size, so resizing it would make the client
        // redraw every frame.
        //
        // The bar and contents are separate elements, so each gets an inline
        // `transform-origin` at the frame's center; see `scaledAbout`. A
        // dialog grows out of the window it is for, from that window's middle
        // (`--travel-*`, see `traveled`).
        windowOpening: {
          "0%": { opacity: "0", transform: TRAVELED_TO_085 },
          "100%": { opacity: "1", transform: "none" },
        },
        // A new tab's contents grow out of its tab (see
        // `contentsScaledAbout`).
        windowOpeningFromTab: {
          "0%": { opacity: "0", transform: "scale(0.15)" },
          "100%": { opacity: "1", transform: "scale(1)" },
        },
        // The reverse of `windowClosingTab`: a new tab opens out along its
        // strip. Only the bar plays it; the contents grow out of it with
        // `windowOpeningFromTab` over the tab they hide (see `movingStyles`).
        windowOpeningTab: {
          "0%": {
            opacity: "0",
            transform: "scale(var(--collapse-x, 1), var(--collapse-y, 1))",
          },
          "100%": { opacity: "1", transform: "scale(1, 1)" },
        },
        windowRestacking: RESTACKING,
        windowRestackingAgain: RESTACKING,
        windowRestackingDepth: RESTACKING_DEPTH,
        windowRestackingDepthAgain: RESTACKING_DEPTH,
        // A tab switch: the revealed tab slides a short way in from its tab's
        // side of the hidden one, `--tab-slide-x` and `--tab-slide-y` (see
        // `tabSlidFrom`), as it fades in over it.
        windowRevealing: {
          "0%": {
            opacity: "0",
            transform:
              "translate(calc(var(--tab-slide-x, 0) * {spacing.6}), calc(var(--tab-slide-y, 0) * {spacing.6}))",
          },
          "100%": { opacity: "1", transform: "none" },
        },
        // A window sent to a workspace no screen shows. It flies into the
        // workspace's chip in the bar (`--travel-*`, see `traveled`), or
        // without one shrinks in place, further than `windowClosing`, so it
        // does not look closed.
        windowSending: {
          "0%": { opacity: "1", transform: "none" },
          "100%": { opacity: "0", transform: TRAVELED_TO_06 },
        },
        windowStowing: SCRATCHPAD_STOW,
      },
      // Each default draws manganese's own. The tab face's shape and colors
      // (`tab*`) are themed together; see "Tab face tokens" in
      // `docs/WINDOW-MANAGEMENT.md`.
      semanticTokens: {
        colors: {
          // An agent's arrow and name over a window the user took from it.
          agentPointerPaused: { value: "{colors.neutral.500}" },
          // The open tab and the browser toolbar under it, one surface. White
          // in light mode, so it stands clear of the darker `tabRail`.
          chrome: {
            value: {
              _light: "{colors.white}",
              base: "color-mix(in oklab, {colors.foreground} 14%, {colors.background})",
            },
          },
          // The box a dragged window would drop into.
          dropTint: {
            value: "color-mix(in oklab, {colors.accent} 30%, transparent)",
          },
          // The overview's ring round a workspace under the pointer.
          overviewTileHover: {
            value: "color-mix(in oklab, {colors.onPhoto} 40%, transparent)",
          },
          // The edges of a strip, its open tab and its well inside another
          // group's well, which is as light as the open tab, so `borderStrong`
          // would fade into it.
          tabEdgeNested: {
            value:
              "color-mix(in oklab, {colors.foreground} 40%, {colors.background})",
          },
          // A hidden tab's title. The open tab's is `foreground`.
          tabHiddenTitle: { value: "{colors.muted}" },
          // A hidden tab under the pointer, lifted toward `tabOpen`.
          tabHover: {
            value:
              "color-mix(in oklab, {colors.tabOpen} 60%, {colors.tabRail})",
          },
          // The keyboard's own bar inside a selected group: `chrome` washed
          // in the accent.
          tabLeaf: {
            value: "color-mix(in oklab, {colors.accent} 45%, {colors.chrome})",
          },
          // The open tab, what a hidden tab lifts toward under the pointer,
          // and the ring round a profile dot on a tab's icon.
          tabOpen: { value: "{colors.chrome}" },
          // A tab strip behind its tabs.
          tabRail: {
            value: {
              _light:
                "color-mix(in oklab, {colors.foreground} 10%, {colors.background})",
              base: "color-mix(in oklab, {colors.card} 45%, {colors.background})",
            },
          },
          // A nested group's well, hung from its strip's open tab. In light
          // mode a gray darker than the open tab's white: the mix `chrome` is
          // in dark mode.
          tabWell: {
            value: {
              _light:
                "color-mix(in oklab, {colors.foreground} 14%, {colors.background})",
              base: "{colors.tabOpen}",
            },
          },
        },
        radii: {
          // The open tab's bottom corners, a hidden tab's hover lift's, and
          // the top corners of the ring round its contents. Square, so the
          // open tab meets its window.
          tabBottom: { value: "0" },
          // The open tab's top corners, and a hidden tab's hover lift's.
          tabTop: { value: "{radii.md}" },
        },
        shadows: {
          // The focused window's ring and glow. Dark: a 1px ring, like a
          // window's edge, and a wide glow. Light: a translucent glow barely
          // shows on a light wallpaper, so a solid ring with a pale outer
          // band, which reads on light and dark parts of the photo alike.
          focusGlow: {
            value: {
              _light:
                "0 0 0 {spacing.0.75} {colors.accent}, 0 0 0 {spacing.1.25} color-mix(in oklab, {colors.accent} 35%, {colors.background}), 0 0 {spacing.6} {spacing.1.5} color-mix(in oklab, {colors.accent} 50%, transparent), {shadows.lifted}",
              base: "0 0 0 1px color-mix(in oklab, {colors.accent} 70%, transparent), 0 0 {spacing.9} color-mix(in oklab, {colors.accent} 45%, transparent), {shadows.lifted}",
            },
          },
        },
        spacing: {
          // Before each tab and before the new-tab button.
          tabGap: { value: "{spacing.1}" },
          // Between the tabs and the strip's bottom line. At zero the open
          // tab covers the line to join its window; above it the open tab
          // stands clear with an edge all round. A length even at zero: it
          // goes into `calc()`, where a bare `0` is not one.
          tabInset: { value: "0px" },
        },
      },
    },
  },
});

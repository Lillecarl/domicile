import { describe, expect, it } from "bun:test";

import { windowManagementPreset } from "./panda-preset";

const keyframes = windowManagementPreset.theme?.extend?.keyframes;
if (keyframes === undefined) {
  throw new Error("shell: the window management preset defines no keyframes");
}

const semanticTokens = windowManagementPreset.theme?.extend?.semanticTokens;
if (semanticTokens === undefined) {
  throw new Error(
    "shell: the window management preset defines no semantic tokens",
  );
}

describe("window keyframes", () => {
  // Chromium runs an animation on the compositor thread only when every
  // property it animates can run there. `z-index` cannot, so mixing it in
  // would tie a window's motion to the page's main thread.
  it("never move or fade a window and change its depth in one animation", () => {
    const mixed = Object.entries(keyframes)
      .filter(([name]) => name.startsWith("window"))
      .filter(([, frames]) => {
        const properties = Object.values(frames).flatMap((frame) =>
          Object.keys(frame),
        );
        return (
          properties.includes("zIndex") &&
          (properties.includes("transform") || properties.includes("opacity"))
        );
      })
      .map(([name]) => name);

    expect(mixed).toStrictEqual([]);
  });

  // A stow is a drop the other way, played forwards so it starts on the
  // spring from rest rather than in its tail.
  it.each([
    ["windowStowing", "windowDropping"],
    ["backdropHiding", "backdropShowing"],
  ] as const)("plays %s on the frames of %s mirrored", (mirrored, frames) => {
    expect(keyframes[mirrored]).toStrictEqual(
      Object.fromEntries(
        Object.entries(keyframes[frames] ?? {})
          .map(([offset, frame]) => [
            `${100 - Number.parseFloat(offset)}%`,
            frame,
          ])
          .toReversed(),
      ),
    );
  });

  // With the slide blur on, each slide blurs most as it moves fastest,
  // early on its spring, and lands sharp.
  it.each([
    ["windowArrivingFromEndBlurred", "windowArrivingFromEnd"],
    ["windowArrivingFromStartBlurred", "windowArrivingFromStart"],
    ["windowLeavingToEndBlurred", "windowLeavingToEnd"],
    ["windowLeavingToStartBlurred", "windowLeavingToStart"],
  ] as const)("blurs %s along the frames of %s", (blurred, slide) => {
    expect(keyframes[blurred]).toStrictEqual({
      "0%": {
        ...keyframes[slide]?.["0%"],
        filter: "domicile-shader(slide-blur, 0, var(--device-pixel-ratio))",
      },
      "20%": {
        filter: "domicile-shader(slide-blur, 12, var(--device-pixel-ratio))",
      },
      "100%": {
        ...keyframes[slide]?.["100%"],
        filter: "domicile-shader(slide-blur, 0, var(--device-pixel-ratio))",
      },
    });
  });

  // A short fade and a slight shrink: closing is quiet.
  it("fades a closing window out as it shrinks a little", () => {
    expect(keyframes.windowClosing).toStrictEqual({
      "0%": { opacity: "1", transform: "scale(1)" },
      "100%": { opacity: "0", transform: "scale(0.95)" },
    });
  });

  // `--tab-slide-x` and `--tab-slide-y` are the side, set by `tabSlidFrom`.
  it("slides a revealed tab in from its side as it fades in", () => {
    expect(keyframes.windowRevealing).toStrictEqual({
      "0%": {
        opacity: "0",
        transform:
          "translate(calc(var(--tab-slide-x, 0) * {spacing.6}), calc(var(--tab-slide-y, 0) * {spacing.6}))",
      },
      "100%": { opacity: "1", transform: "none" },
    });
  });

  // `--travel-x`, `--travel-y` and `--travel-scale` are set by `traveled`.
  it("opens a window from the window that opened it", () => {
    expect(keyframes.windowOpening).toStrictEqual({
      "0%": {
        opacity: "0",
        transform:
          "translate(var(--travel-x, 0px), var(--travel-y, 0px)) scale(var(--travel-scale, 0.85))",
      },
      "100%": { opacity: "1", transform: "none" },
    });
  });

  it("sends a window off into its workspace's chip", () => {
    expect(keyframes.windowSending).toStrictEqual({
      "0%": { opacity: "1", transform: "none" },
      "100%": {
        opacity: "0",
        transform:
          "translate(var(--travel-x, 0px), var(--travel-y, 0px)) scale(var(--travel-scale, 0.6))",
      },
    });
  });
});

describe("the tab face", () => {
  // A theme may reshape the tab. Unset, each token draws manganese's own tab.
  it("draws manganese's own tab by default", () => {
    expect({
      tabBottom: semanticTokens.radii?.tabBottom,
      tabGap: semanticTokens.spacing?.tabGap,
      tabHiddenTitle: semanticTokens.colors?.tabHiddenTitle,
      tabInset: semanticTokens.spacing?.tabInset,
      tabOpen: semanticTokens.colors?.tabOpen,
      tabTop: semanticTokens.radii?.tabTop,
    }).toStrictEqual({
      tabBottom: { value: "0" },
      tabGap: { value: "{spacing.1}" },
      tabHiddenTitle: { value: "{colors.muted}" },
      // With a unit: the inset is used in `calc()`, where a bare `0` is not
      // a length.
      tabInset: { value: "0px" },
      tabOpen: { value: "{colors.chrome}" },
      tabTop: { value: "{radii.md}" },
    });
  });
});

describe("the window chrome's colors and shadows", () => {
  // A theme may restyle each. Unset, each draws manganese's own.
  it("draws manganese's own by default", () => {
    expect({
      agentPointerPaused: semanticTokens.colors?.agentPointerPaused,
      dropTint: semanticTokens.colors?.dropTint,
      focusGlow: semanticTokens.shadows?.focusGlow,
      overviewTileHover: semanticTokens.colors?.overviewTileHover,
      tabEdgeNested: semanticTokens.colors?.tabEdgeNested,
      tabHover: semanticTokens.colors?.tabHover,
      tabLeaf: semanticTokens.colors?.tabLeaf,
      tabWell: semanticTokens.colors?.tabWell,
    }).toStrictEqual({
      agentPointerPaused: { value: "{colors.neutral.500}" },
      dropTint: {
        value: "color-mix(in oklab, {colors.accent} 30%, transparent)",
      },
      focusGlow: {
        value: {
          _light:
            "0 0 0 {spacing.0.75} {colors.accent}, 0 0 0 {spacing.1.25} color-mix(in oklab, {colors.accent} 35%, {colors.background}), 0 0 {spacing.6} {spacing.1.5} color-mix(in oklab, {colors.accent} 50%, transparent), {shadows.lifted}",
          base: "0 0 0 1px color-mix(in oklab, {colors.accent} 70%, transparent), 0 0 {spacing.9} color-mix(in oklab, {colors.accent} 45%, transparent), {shadows.lifted}",
        },
      },
      overviewTileHover: {
        value: "color-mix(in oklab, {colors.onPhoto} 40%, transparent)",
      },
      tabEdgeNested: {
        value:
          "color-mix(in oklab, {colors.foreground} 40%, {colors.background})",
      },
      tabHover: {
        value: "color-mix(in oklab, {colors.tabOpen} 60%, {colors.tabRail})",
      },
      tabLeaf: {
        value: "color-mix(in oklab, {colors.accent} 45%, {colors.chrome})",
      },
      tabWell: {
        value: {
          _light:
            "color-mix(in oklab, {colors.foreground} 14%, {colors.background})",
          base: "{colors.tabOpen}",
        },
      },
    });
  });
});

import type { ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { css, cva } from "../../styled-system/css";
import { IconLive } from "./IconLive";

/** Phosphor weights an animated icon is drawn in. */
export type Weight = "bold" | "fill" | "regular";

/**
 * The slash across an icon that is off, as Phosphor draws its `*Slash`
 * icons: a line in the weight's stroke, and a wider gap cut around it.
 */
const SLASH = {
  bold: { gap: 52, stroke: 24 },
  fill: { gap: 40, stroke: 16 },
  regular: { gap: 40, stroke: 16 },
} satisfies Record<Weight, unknown>;

/** Where Phosphor's slash runs, top start to bottom end. */
const SLASH_LINE = { x1: 48, x2: 208, y1: 40, y2: 216 };

type Props = {
  children: ReactNode;
  /** Names the icon; without one it is decorative. */
  label?: string | undefined;
  size: number;
  /** A slash that draws across the icon while `shown`. */
  slash?: { shown: boolean; weight: Weight } | undefined;
  /** Where it sits, inside an outer drawing. */
  x?: number | undefined;
  y?: number | undefined;
};

/**
 * The `<svg>` an animated icon draws its parts in, on Phosphor's 256-unit
 * grid, with an optional slash. Its parts draw still, without the groups
 * their hover motions play in, until the control it is in is first pointed
 * at: the overview lays out every window's title bar, which nobody points at
 * there, and those groups were much of what it laid out.
 */
export const IconFrame = ({ children, label, size, slash, x, y }: Props) => {
  const maskId = useId();
  const live = useLiveOnPointing();
  return (
    <IconLive value={live.live}>
      <svg
        aria-hidden={label === undefined ? true : undefined}
        aria-label={label}
        className={frameStyles}
        data-slashed={slash?.shown === true ? "" : undefined}
        fill="currentColor"
        height={size}
        // A part drawn anew between a press and its release loses the click.
        pointerEvents="none"
        ref={live.ref}
        role={label === undefined ? undefined : "img"}
        viewBox="0 0 256 256"
        width={size}
        x={x}
        y={y}
      >
        {slash === undefined ? (
          children
        ) : (
          <>
            <defs>
              <mask
                height="320"
                id={maskId}
                maskUnits="userSpaceOnUse"
                width="320"
                x="-32"
                y="-32"
              >
                <rect fill="white" height="320" width="320" x="-32" y="-32" />
                <line
                  {...SLASH_LINE}
                  className={slashStyles({ shown: slash.shown })}
                  pathLength={100}
                  stroke="black"
                  strokeLinecap="round"
                  strokeWidth={SLASH[slash.weight].gap}
                />
              </mask>
            </defs>
            <g mask={`url(#${maskId})`}>{children}</g>
            <line
              {...SLASH_LINE}
              className={slashStyles({ shown: slash.shown })}
              pathLength={100}
              stroke="currentColor"
              strokeLinecap="round"
              strokeWidth={SLASH[slash.weight].stroke}
            />
          </>
        )}
      </svg>
    </IconLive>
  );
};

/**
 * Whether the control the icon is in has been pointed at yet, from the first
 * pointer entering it. An icon in no control never plays a hover motion.
 */
const useLiveOnPointing = () => {
  const ref = useRef<SVGSVGElement>(null);
  const [live, setLive] = useState(false);
  useEffect(() => {
    const control = ref.current?.closest("button, a, [role=button]");
    if (live || control === null || control === undefined) {
      return;
    }
    const wake = () => {
      setLive(true);
    };
    control.addEventListener("pointerenter", wake, { once: true });
    return () => {
      control.removeEventListener("pointerenter", wake);
    };
  }, [live]);
  return { live, ref };
};

// Parts move a little past the grid's edge.
const frameStyles = css({ flexShrink: 0, overflow: "visible" });

// The dash is the line's `pathLength` long, with a gap twice that after it.
// An offset past its length, room for the round caps included, hides it;
// easing the offset to 0 draws it from the top start.
const slashStyles = cva({
  base: { strokeDasharray: "100 200" },
  variants: {
    shown: {
      false: {
        strokeDashoffset: 130,
        // main-thread animation: draws an icon's stroke; an SVG stroke's dash
        // has no compositor path.
        transition: "stroke-dashoffset {durations.normal} {easings.in}",
      },
      true: {
        strokeDashoffset: 0,
        // main-thread animation: draws an icon's stroke; an SVG stroke's dash
        // has no compositor path.
        transition: "stroke-dashoffset {durations.slow} {easings.out}",
      },
    },
  },
});

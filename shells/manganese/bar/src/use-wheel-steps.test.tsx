import { describe, expect, it } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";

import { useWheelSteps } from "./use-wheel-steps";

const Wheel = ({ onStep }: { onStep: (direction: -1 | 1) => void }) => {
  const turn = useWheelSteps(onStep);
  return (
    <button
      onWheel={({ deltaY }) => {
        turn(deltaY);
      }}
      type="button"
    />
  );
};

/** The steps that `deltas` make, scrolled in order. */
const stepsOf = (deltas: readonly { deltaX?: number; deltaY: number }[]) => {
  const steps: number[] = [];
  render(
    <Wheel
      onStep={(direction) => {
        steps.push(direction);
      }}
    />,
  );
  for (const delta of deltas) {
    fireEvent.wheel(screen.getByRole("button"), delta);
  }
  return steps;
};

describe(useWheelSteps, () => {
  it("steps once a notch, up or down", () => {
    expect(
      stepsOf([{ deltaY: -120 }, { deltaY: -53 }, { deltaY: 120 }]),
    ).toStrictEqual([1, 1, -1]);
  });

  it("adds up a touchpad's small scrolls", () => {
    expect(stepsOf(Array(30).fill({ deltaY: 4 }))).toStrictEqual([-1, -1]);
  });

  it("starts over when the scroll turns around", () => {
    expect(stepsOf([{ deltaY: 40 }, { deltaY: -40 }])).toStrictEqual([]);
  });

  it("does nothing for a sideways scroll", () => {
    expect(stepsOf([{ deltaX: 200, deltaY: 0 }])).toStrictEqual([]);
  });
});

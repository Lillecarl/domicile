import { expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Tour } from "./Tour";

const CHAPTERS = ["What is this?", "Lighter", "Try it"];

const tour = (current: number, tip = false) => {
  const went: number[] = [];
  let tipDone = false;
  render(
    <Tour
      chapters={CHAPTERS}
      current={current}
      onGo={(index) => went.push(index)}
      onTipDone={() => {
        tipDone = true;
      }}
      tip={tip}
    />,
  );
  return { tipDone: () => tipDone, went };
};

test("Next goes to the next chapter", async () => {
  const { went } = tour(0);

  await userEvent.click(screen.getByRole("button", { name: "Next →" }));

  expect(went).toEqual([1]);
});

test("Back goes back, and there's no going back from the first", async () => {
  const { went } = tour(1);

  await userEvent.click(screen.getByRole("button", { name: "Back" }));

  expect(went).toEqual([0]);
});

test("the first chapter has nothing to go back to", () => {
  tour(0);

  expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
});

test("the last chapter starts over", async () => {
  const { went } = tour(2);

  await userEvent.click(screen.getByRole("button", { name: "Start over ↺" }));

  expect(went).toEqual([0]);
});

test("each dot goes to its chapter, and the current one says so", async () => {
  const { went } = tour(1);

  expect(screen.getByRole("button", { name: "Lighter" })).toHaveAttribute(
    "aria-current",
    "step",
  );
  await userEvent.click(screen.getByRole("button", { name: "Try it" }));
  expect(went).toEqual([2]);
});

test("the tip says what the numbers are, until got it", async () => {
  const { tipDone } = tour(0, true);

  expect(screen.getByText(/Pick a workspace/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Got it" }));
  expect(tipDone()).toBe(true);
});

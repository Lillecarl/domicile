import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import type { ToggleOption } from "./ToggleGroup";
import { ToggleGroup as ToggleGroupComponent } from "./ToggleGroup";

const TOOLS: readonly ToggleOption<string>[] = [
  { label: "Pen", value: "pen" },
  { label: "Arrow", value: "arrow" },
  { label: "Box", value: "box" },
];

const COLORS: readonly ToggleOption<string>[] = [
  { label: "Red", swatch: "#ef4444", value: "red" },
  { label: "Yellow", swatch: "#facc15", value: "yellow" },
  { label: "Green", swatch: "#22c55e", value: "green" },
];

/** Keeps the pick, as a caller does. */
const Picking = ({
  label,
  options,
}: {
  label: string;
  options: readonly ToggleOption<string>[];
}) => {
  const [value, setValue] = useState(options[0]?.value);
  return (
    <ToggleGroupComponent
      label={label}
      onValueChange={setValue}
      options={options}
      value={value}
    />
  );
};

const meta = {
  args: { label: "Tool", options: TOOLS },
  argTypes: {
    label: { control: "text", table: { category: "Contents" } },
    options: { control: false, table: { category: "Contents" } },
  },
  component: Picking,
  parameters: {
    docs: {
      description: {
        component:
          "A row of buttons of which at most one is pressed, such as a drawing tool or a color.",
      },
    },
  },
  tags: ["autodocs"],
  title: "Forms & Inputs/ToggleGroup",
} satisfies Meta<typeof Picking>;
export default meta;

export const ToggleGroup: StoryObj<typeof Picking> = {};

export const Swatches: StoryObj<typeof Picking> = {
  args: { label: "Color", options: COLORS },
};

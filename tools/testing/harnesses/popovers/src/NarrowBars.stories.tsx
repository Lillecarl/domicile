import type { Meta, StoryObj } from "@storybook/react-vite";

import { NarrowBarScene } from "./scenes/narrow-bar";

type Args = { asking: boolean; width: number };

const meta = {
  args: { asking: false, width: 230 },
  argTypes: {
    asking: {
      control: "boolean",
      description: "Whether the page asks for the camera",
      table: { category: "Page" },
    },
    width: {
      control: { max: 1024, min: 120, type: "range" },
      description: "The window's width in pixels",
      table: { category: "Window" },
    },
  },
  parameters: {
    docs: {
      description: {
        component: "A browser window's address bar, in a window this wide.",
      },
    },
  },
  title: "Address bar",
} satisfies Meta<Args>;
export default meta;

/** The harness draws it at each width in `narrow-bars.ts`. */
export const Narrow: StoryObj<Args> = {
  render: ({ asking, width }) => (
    <NarrowBarScene asking={asking} width={width} />
  ),
};

import type { Meta, StoryObj } from "@storybook/react-vite";

import { RowGroup as RowGroupComponent } from "./RowGroup";

const meta = {
  args: {
    children: "Rows go here.",
    note: "A change takes effect the next time the desktop starts.",
    title: "Open at startup",
  },
  argTypes: {
    children: {
      control: "text",
      table: { category: "Contents" },
    },
    end: {
      control: false,
      table: { category: "Contents" },
    },
    note: {
      control: "text",
      table: { category: "Contents" },
    },
    title: {
      control: "text",
      table: { category: "Contents" },
    },
  },
  component: RowGroupComponent,
  parameters: {
    docs: {
      description: {
        component:
          "A raised surface for a group of rows on a `page` ground, with its heading above it and an optional note below. An app's settings and lists are drawn in these.",
      },
    },
  },
  tags: ["autodocs"],
  title: "Layout/RowGroup",
} satisfies Meta<typeof RowGroupComponent>;
export default meta;

export const RowGroup: StoryObj<typeof RowGroupComponent> = {};

export const WithoutTitle: StoryObj<typeof RowGroupComponent> = {
  args: {
    note: undefined,
    title: undefined,
  },
};

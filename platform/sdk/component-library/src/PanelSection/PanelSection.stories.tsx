import type { Meta, StoryObj } from "@storybook/react-vite";
import { css } from "../../styled-system/css";
import { List, ListRow } from "../ListRow/ListRow";

import { PanelSection as PanelSectionComponent } from "./PanelSection";

const meta = {
  args: {
    children: (
      <List>
        <ListRow label="Domicile" onPress={() => undefined} />
        <ListRow label="Messages" onPress={() => undefined} />
      </List>
    ),
    label: "Inboxes",
    quiet: false,
  },
  argTypes: {
    action: { control: false, table: { category: "Contents" } },
    children: { control: false, table: { category: "Contents" } },
    label: { control: "text", table: { category: "Contents" } },
    quiet: { control: "boolean", table: { category: "Appearance" } },
  },
  component: PanelSectionComponent,
  decorators: [
    (Story) => (
      <div className={frameStyles}>
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          "A group in a panel, under a small label. Sections sit a step apart, so the labels do the grouping.",
      },
    },
  },
  tags: ["autodocs"],
  title: "Panels/PanelSection",
} satisfies Meta<typeof PanelSectionComponent>;
export default meta;

export const PanelSection: StoryObj<typeof PanelSectionComponent> = {};

export const Quiet: StoryObj<typeof PanelSectionComponent> = {
  args: { label: "Hidden", quiet: true },
};

const frameStyles = css({ inlineSize: 88 });

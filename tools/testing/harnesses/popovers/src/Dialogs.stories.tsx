import type { Meta, StoryObj } from "@storybook/react-vite";

import { DIALOGS } from "./dialogs";

type Args = { dialog: string };

const meta = {
  args: { dialog: "growing-dialog" },
  argTypes: {
    dialog: {
      control: "select",
      description: "The dialog to open",
      options: DIALOGS.map(({ id }) => id),
      table: { category: "Dialog" },
    },
  },
  parameters: {
    docs: {
      description: {
        component: "Each dialog whose contents change height, open.",
      },
    },
  },
  title: "Dialog",
} satisfies Meta<Args>;
export default meta;

/** The harness presses each one's choices. */
export const Resizing: StoryObj<Args> = {
  render: ({ dialog }) => {
    const { Scene } = dialogWithId(dialog);
    return <Scene />;
  },
};

const dialogWithId = (id: string) => {
  const dialog = DIALOGS.find((found) => found.id === id);
  if (dialog === undefined) {
    throw new Error(`test-harness-popovers: no dialog ${id}`);
  } else {
    return dialog;
  }
};

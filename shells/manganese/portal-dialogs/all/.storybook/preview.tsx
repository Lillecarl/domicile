import { withThemeByDataAttribute } from "@storybook/addon-themes";
import type { Preview } from "@storybook/react-vite";

import "./storybook.css";

const preview = {
  // As the component library's: `data-theme="light"` on the root is light, no
  // attribute is dark.
  decorators: [
    withThemeByDataAttribute({
      attributeName: "data-theme",
      defaultTheme: "dark",
      themes: { dark: "", light: "light" },
    }),
  ],
  parameters: {
    controls: { disableSaveFromUI: true },
    layout: "centered",
  },
} satisfies Preview;
export default preview;

import { websitePandaConfig } from "@domicile-desktop/site-kit/panda-website-config";
import { defineConfig } from "@pandacss/dev";

export default defineConfig(
  websitePandaConfig({
    globalCss: {
      // Until `ThemeSwitch` sets the theme, a blank page in the system's color,
      // so a light page doesn't flash dark first.
      "html:has([data-theme-unread])": {
        "& body": { visibility: "hidden" },
        backgroundColor: "Canvas",
        colorScheme: "light dark",
      },
    },
  }),
);
